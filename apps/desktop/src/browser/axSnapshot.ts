import crypto from 'node:crypto';
import type { BrowserSnapshotNode, BrowserSnapshotResult } from '@izzy/shared';

export interface RawAxValue {
  readonly type?: string;
  readonly value?: unknown;
}

export interface RawAxProperty {
  readonly name?: string;
  readonly value?: RawAxValue;
}

export interface RawAxNode {
  readonly nodeId: string;
  readonly ignored?: boolean;
  readonly role?: RawAxValue;
  readonly name?: RawAxValue;
  readonly value?: RawAxValue;
  readonly description?: RawAxValue;
  readonly backendDOMNodeId?: number;
  readonly properties?: readonly RawAxProperty[];
  readonly childIds?: readonly string[];
}

export interface BuildAxSnapshotOptions {
  readonly url: string;
  readonly title: string;
  readonly interactiveOnly: boolean;
  readonly maxNodes: number;
}

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
]);

const STRUCTURAL_ROLES = new Set([
  'RootWebArea',
  'document',
  'main',
  'navigation',
  'header',
  'banner',
  'footer',
  'contentinfo',
  'region',
  'dialog',
  'alertdialog',
  'alert',
  'form',
  'heading',
  'list',
  'listitem',
  'table',
  'row',
  'cell',
  'columnheader',
  'rowheader',
  'img',
  'StaticText',
  'status',
  'article',
  'section',
  'tablist',
  'tabpanel',
  'menu',
  'toolbar',
]);

const SKIP_ROLES = new Set(['none', 'presentation', 'InlineTextBox', 'LineBreak']);

function strVal(v: RawAxValue | undefined): string {
  if (!v || v.value === undefined || v.value === null) return '';
  return String(v.value).replace(/\s+/g, ' ').trim();
}

function propMap(props: readonly RawAxProperty[] | undefined): Map<string, unknown> {
  const map = new Map<string, unknown>();
  if (!props) return map;
  for (const p of props) {
    if (p.name && p.value) {
      map.set(p.name, p.value.value);
    }
  }
  return map;
}

function truncateText(text: string, maxLen = 160): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

function formatLine(node: BrowserSnapshotNode): string {
  const indent = '  '.repeat(Math.min(node.depth, 10));
  const parts: string[] = [`[${node.ref}]`, node.role];
  if (node.name) parts.push(JSON.stringify(node.name));
  if (node.value !== undefined) parts.push(`value=${JSON.stringify(node.value)}`);
  const flags: string[] = [];
  if (node.focused) flags.push('focused');
  if (node.disabled) flags.push('disabled');
  if (node.checked === true) flags.push('checked');
  if (node.checked === 'mixed') flags.push('checked=mixed');
  if (node.selected) flags.push('selected');
  if (node.expanded === true) flags.push('expanded');
  if (node.expanded === false) flags.push('collapsed');
  if (node.level !== undefined) flags.push(`level=${node.level}`);
  if (flags.length > 0) parts.push(`(${flags.join(', ')})`);
  return `${indent}${parts.join(' ')}`;
}

/**
 * Converts a CDP Accessibility.getFullAXTree response into a bounded, ref-indexed snapshot
 * suitable for LLM inspection and subsequent browser_act targeting.
 */
export function buildAccessibilitySnapshot(
  rawNodes: readonly RawAxNode[],
  opts: BuildAxSnapshotOptions,
): {
  readonly result: BrowserSnapshotResult;
  readonly refToBackendNodeId: Map<string, number>;
} {
  const byId = new Map<string, RawAxNode>();
  const childIdSet = new Set<string>();
  for (const node of rawNodes) {
    byId.set(node.nodeId, node);
    for (const childId of node.childIds ?? []) {
      childIdSet.add(childId);
    }
  }

  const roots = rawNodes.filter((n) => !childIdSet.has(n.nodeId));
  const nodes: BrowserSnapshotNode[] = [];
  const lines: string[] = [];
  const refToBackendNodeId = new Map<string, number>();
  let truncated = false;

  const visit = (node: RawAxNode, depth: number, inheritedInteractiveAncestorText: string): void => {
    if (truncated) return;
    const role = strVal(node.role) || 'unknown';
    const name = truncateText(strVal(node.name));
    const value = node.value ? truncateText(strVal(node.value), 200) : undefined;
    const description = node.description ? truncateText(strVal(node.description), 160) : undefined;
    const isInteractive = INTERACTIVE_ROLES.has(role);
    const props = propMap(node.properties);

    const isRedundantStatic =
      role === 'StaticText' &&
      Boolean(inheritedInteractiveAncestorText) &&
      name === inheritedInteractiveAncestorText;

    const shouldSkip =
      Boolean(node.ignored) || SKIP_ROLES.has(role) || isRedundantStatic;

    let include = false;
    if (!shouldSkip) {
      if (opts.interactiveOnly) {
        include = isInteractive;
      } else if (isInteractive) {
        include = true;
      } else if (STRUCTURAL_ROLES.has(role)) {
        include =
          role === 'RootWebArea' ||
          role === 'heading' ||
          role === 'alert' ||
          role === 'dialog' ||
          role === 'alertdialog' ||
          Boolean(name) ||
          Boolean(value);
      }
    }

    let nextDepth = depth;
    if (include) {
      if (nodes.length >= opts.maxNodes) {
        truncated = true;
        return;
      }
      const ref = `e${nodes.length + 1}`;
      const checkedRaw = props.get('checked');
      const checked =
        checkedRaw === 'true' || checkedRaw === true
          ? true
          : checkedRaw === 'false' || checkedRaw === false
            ? false
            : checkedRaw === 'mixed'
              ? 'mixed'
              : undefined;
      const levelRaw = props.get('level');
      const level =
        typeof levelRaw === 'number' && Number.isInteger(levelRaw) && levelRaw > 0
          ? levelRaw
          : undefined;

      const snapNode: BrowserSnapshotNode = {
        ref,
        role,
        name,
        ...(value !== undefined && value !== '' ? { value } : {}),
        ...(description ? { description } : {}),
        ...(props.get('focused') === true ? { focused: true } : {}),
        ...(props.get('disabled') === true ? { disabled: true } : {}),
        ...(checked !== undefined ? { checked } : {}),
        ...(props.get('selected') === true ? { selected: true } : {}),
        ...(typeof props.get('expanded') === 'boolean'
          ? { expanded: props.get('expanded') as boolean }
          : {}),
        ...(level !== undefined ? { level } : {}),
        depth,
      };
      nodes.push(snapNode);
      lines.push(formatLine(snapNode));
      if (typeof node.backendDOMNodeId === 'number' && node.backendDOMNodeId > 0) {
        refToBackendNodeId.set(ref, node.backendDOMNodeId);
      }
      nextDepth = depth + 1;
    }

    const nextAncestorText = isInteractive && name ? name : inheritedInteractiveAncestorText;
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId);
      if (child) {
        visit(child, nextDepth, nextAncestorText);
        if (truncated) return;
      }
    }
  };

  for (const root of roots) {
    visit(root, 0, '');
    if (truncated) break;
  }

  return {
    result: {
      url: opts.url,
      title: opts.title,
      snapshotId: `snp_${crypto.randomBytes(4).toString('hex')}`,
      nodeCount: nodes.length,
      truncated,
      treeText: lines.join('\n'),
      nodes,
    },
    refToBackendNodeId,
  };
}
