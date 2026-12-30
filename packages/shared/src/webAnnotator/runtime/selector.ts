import type { WebElementAnchor } from '../../domain/webAnnotation';

const MAX_SELECTOR_DEPTH = 8;
const MAX_TEXT_EXCERPT = 240;
const MAX_HTML_SNIPPET = 500;
const KEY_SNIPPET_ATTRS = ['id', 'class', 'name', 'type', 'href', 'aria-label', 'data-testid', 'role'];

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}

function escapeCssIdent(ident: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(ident);
  }
  return ident.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}

function isUniqueSelector(rootDoc: Document, selector: string): boolean {
  try {
    return rootDoc.querySelectorAll(selector).length === 1;
  } catch {
    return false;
  }
}

function isSemanticClass(cls: string): boolean {
  if (!cls || cls.length > 40) return false;
  if (/^[0-9]/.test(cls)) return false;
  if (cls.includes(':') || cls.includes('[') || cls.includes(']') || cls.includes('/')) return false;
  return true;
}

function computeNthOfType(el: Element): number {
  let index = 1;
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.tagName === el.tagName) {
      index += 1;
    }
    sibling = sibling.previousElementSibling;
  }
  return index;
}

function hasSameTagSibling(el: Element): boolean {
  const parent = el.parentElement;
  if (!parent) return false;
  let count = 0;
  for (const child of Array.from(parent.children)) {
    if (child.tagName === el.tagName) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

/**
 * Generates a compact, stable CSS selector bottom-up, stopping early once unique (max depth 8).
 */
export function buildStableCssSelector(el: Element, rootDoc: Document): string {
  const id = el.getAttribute?.('id')?.trim() ?? (el as HTMLElement).id?.trim() ?? '';
  if (id) {
    const idSel = `#${escapeCssIdent(id)}`;
    if (isUniqueSelector(rootDoc, idSel)) return idSel;
  }

  for (const attr of ['data-testid', 'data-test-id', 'aria-label']) {
    const val = el.getAttribute?.(attr)?.trim();
    if (val && val.length <= 80) {
      const attrSel = `${el.tagName.toLowerCase()}[${attr}="${escapeAttrValue(val)}"]`;
      if (isUniqueSelector(rootDoc, attrSel)) return attrSel;
    }
  }

  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && depth < MAX_SELECTOR_DEPTH) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') {
      parts.unshift(tag);
      break;
    }

    const curId = current.getAttribute?.('id')?.trim() ?? '';
    if (curId) {
      const idSel = `#${escapeCssIdent(curId)}`;
      if (isUniqueSelector(rootDoc, idSel)) {
        parts.unshift(idSel);
        break;
      }
    }

    let segment = tag;
    const rawClass = current.getAttribute?.('class') ?? '';
    const classes = rawClass.split(/\s+/).filter(isSemanticClass).slice(0, 2);
    if (classes.length > 0) {
      segment += classes.map((c) => `.${escapeCssIdent(c)}`).join('');
    }
    if (hasSameTagSibling(current)) {
      segment += `:nth-of-type(${computeNthOfType(current)})`;
    }

    parts.unshift(segment);
    const candidate = parts.join(' > ');
    if (isUniqueSelector(rootDoc, candidate)) {
      return candidate;
    }

    current = current.parentElement;
    depth += 1;
  }

  return parts.join(' > ') || el.tagName.toLowerCase();
}

function normalizeWhitespace(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

function buildCompactHtmlSnippet(el: Element, textExcerpt: string): string {
  const tag = el.tagName.toLowerCase();
  const attrParts: string[] = [];
  for (const attr of KEY_SNIPPET_ATTRS) {
    const val = el.getAttribute?.(attr)?.trim();
    if (!val) continue;
    const clipped = val.length > 80 ? `${val.slice(0, 77)}...` : val;
    attrParts.push(`${attr}="${clipped.replace(/"/g, '&quot;')}"`);
  }
  const openTag = attrParts.length > 0 ? `<${tag} ${attrParts.join(' ')}>` : `<${tag}>`;
  if (tag === 'img' || tag === 'input' || tag === 'br' || tag === 'hr') {
    return truncateText(openTag, MAX_HTML_SNIPPET);
  }
  const inner = textExcerpt ? truncateText(textExcerpt, 160) : '';
  return truncateText(`${openTag}${inner}</${tag}>`, MAX_HTML_SNIPPET);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

export function extractElementAnchor(opts: {
  readonly element: Element;
  readonly elementKey: string;
  readonly clickClientX: number;
  readonly clickClientY: number;
  readonly rootDoc: Document;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}): WebElementAnchor {
  const { element, elementKey, clickClientX, clickClientY, rootDoc } = opts;
  const r = element.getBoundingClientRect();
  const width = Math.max(0, r.width);
  const height = Math.max(0, r.height);
  const rawText = (element as HTMLElement).innerText ?? element.textContent ?? '';
  const textExcerpt = truncateText(normalizeWhitespace(rawText), MAX_TEXT_EXCERPT);
  const role = element.getAttribute?.('role')?.trim() || undefined;
  const rx = width > 0 ? clamp01((clickClientX - r.left) / width) : 0.5;
  const ry = height > 0 ? clamp01((clickClientY - r.top) / height) : 0.5;

  return {
    elementKey,
    selector: buildStableCssSelector(element, rootDoc),
    tagName: element.tagName.toLowerCase(),
    ...(role ? { role: role.slice(0, 64) } : {}),
    textExcerpt,
    htmlSnippet: buildCompactHtmlSnippet(element, textExcerpt),
    rect: { x: r.left, y: r.top, width, height },
    viewport: {
      width: Math.max(1, Math.round(opts.viewportWidth)),
      height: Math.max(1, Math.round(opts.viewportHeight)),
    },
    pinAnchorRatio: { rx, ry },
  };
}

export {
  collectTargetStack,
  findHitIframeContainer,
  pickTargetElement,
  type CollectTargetStackOptions,
} from './hitTest';

export interface InteractiveElementDescription {
  readonly label: string;
  readonly tagName: string;
  readonly selector: string;
}

export function describeInteractiveElement(
  el: Element,
  rootDoc: Document,
): InteractiveElementDescription {
  const tagName = el.tagName.toLowerCase();
  const selector = buildStableCssSelector(el, rootDoc).slice(0, 256);

  const ariaLabel = el.getAttribute?.('aria-label')?.trim();
  if (ariaLabel) {
    return { label: truncateText(normalizeWhitespace(ariaLabel), 80), tagName, selector };
  }

  const id = el.getAttribute?.('id')?.trim();
  if (id && (tagName === 'input' || tagName === 'select' || tagName === 'textarea')) {
    try {
      const associated = rootDoc.querySelector(`label[for="${escapeCssIdent(id)}"]`);
      const labelText = associated?.textContent?.trim();
      if (labelText) {
        return { label: truncateText(normalizeWhitespace(labelText), 80), tagName, selector };
      }
    } catch {
      // ignore selector escape error
    }
  }

  const placeholder = el.getAttribute?.('placeholder')?.trim();
  const title = el.getAttribute?.('title')?.trim();
  const rawText = (el as HTMLElement).innerText ?? el.textContent ?? '';
  const text = normalizeWhitespace(rawText);

  const candidate =
    (tagName === 'input' || tagName === 'textarea' ? placeholder || title : text || title || placeholder) ||
    tagName;
  return {
    label: truncateText(normalizeWhitespace(candidate), 80),
    tagName,
    selector,
  };
}
