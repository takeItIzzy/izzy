import type { AnnotatorPageEvent, PagePickStackCandidate, PagePickStackInfo } from '../protocol';
import { collectTargetStack } from './hitTest';
import type { OverlayViewHandle } from './overlayView';
import { isConnectedElement } from './pinTracker';
import { extractElementAnchor } from './selector';

export const MAX_PICK_STACK_SIZE = 12;

export interface BuildPickCandidateStackOptions {
  readonly win?: Window;
  readonly ignoredHosts?: readonly (Element | null | undefined)[];
  readonly preferDeepIndexZero?: boolean;
}

export interface PickCandidateStackResult {
  readonly stack: Element[];
  readonly initialIndex: number;
}

function formatCandidateLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.getAttribute?.('id')?.trim();
  if (id) {
    return `${tag}#${id.slice(0, 24)}`;
  }
  const rawClass = typeof el.getAttribute === 'function' ? el.getAttribute('class') : null;
  if (rawClass) {
    const firstClass = rawClass
      .split(/\s+/)
      .map((part) => part.trim())
      .find((part) => part.length > 0);
    if (firstClass) {
      return `${tag}.${firstClass.slice(0, 24)}`;
    }
  }
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (text) {
    const clipped = text.length > 18 ? `${text.slice(0, 17)}…` : text;
    return `${tag} · ${clipped}`;
  }
  return tag;
}

export function buildPickCandidateStack(
  doc: Document,
  x: number,
  y: number,
  overlayHost: Element | null,
  opts?: BuildPickCandidateStackOptions,
): PickCandidateStackResult {
  const stackOpts = { win: opts?.win, ignoredHosts: opts?.ignoredHosts };
  const normalStack = collectTargetStack(doc, x, y, overlayHost, { ...stackOpts, deep: false });
  const deepStack = collectTargetStack(doc, x, y, overlayHost, { ...stackOpts, deep: true });

  const seen = new Set<Element>();
  const merged: Element[] = [];
  for (const el of deepStack) {
    if (!seen.has(el)) {
      seen.add(el);
      merged.push(el);
    }
  }
  for (const el of normalStack) {
    if (!seen.has(el)) {
      seen.add(el);
      merged.push(el);
    }
  }
  if (merged.length === 0) return { stack: [], initialIndex: 0 };

  const normalTop = normalStack[0] ?? merged[0]!;
  let capped = merged;
  if (merged.length > MAX_PICK_STACK_SIZE) {
    const normalIdx = merged.indexOf(normalTop);
    capped = merged.slice(0, MAX_PICK_STACK_SIZE);
    if (normalIdx >= MAX_PICK_STACK_SIZE) {
      capped[MAX_PICK_STACK_SIZE - 1] = normalTop;
    }
  }
  if (opts?.preferDeepIndexZero) return { stack: capped, initialIndex: 0 };

  const resolvedIdx = capped.indexOf(normalTop);
  return { stack: capped, initialIndex: resolvedIdx >= 0 ? resolvedIdx : 0 };
}

export function serializePickStack(
  stack: readonly Element[],
  activeIndex: number,
): PagePickStackInfo {
  const clamped = stack.length === 0 ? 0 : Math.min(stack.length - 1, Math.max(0, activeIndex));
  const items: PagePickStackCandidate[] = stack.map((el, index) => ({
    index,
    tagName: el.tagName.toLowerCase(),
    label: formatCandidateLabel(el),
  }));
  return { index: clamped, total: stack.length, items };
}

export function createPickSelectionManager(deps: {
  readonly doc: Document;
  readonly win: Window;
  readonly overlay: OverlayViewHandle;
  readonly pinTracker: { readonly registerElementKey: (el: Element) => string };
  readonly emit: (event: AnnotatorPageEvent) => void;
  readonly getIgnoredHosts?: () => readonly (Element | null | undefined)[];
  readonly onLockedKeyChange: (key: string) => void;
  readonly onClearHover: () => void;
}) {
  let lockedStack: Element[] = [];
  let lockedStackIndex = 0;
  let lockedClickPoint: { x: number; y: number } | null = null;

  const emitPicked = (target: Element, x: number, y: number, isLayerStep: boolean): void => {
    const elementKey = deps.pinTracker.registerElementKey(target);
    deps.onLockedKeyChange(elementKey);
    const anchor = extractElementAnchor({
      element: target,
      elementKey,
      clickClientX: x,
      clickClientY: y,
      rootDoc: deps.doc,
      viewportWidth: deps.win.innerWidth,
      viewportHeight: deps.win.innerHeight,
    });
    deps.onClearHover();
    deps.overlay.setHoverRect(null);
    deps.overlay.setLockedRect(anchor.rect);
    deps.emit({
      type: 'element_picked',
      anchor,
      url: deps.win.location?.href ?? '',
      title: deps.doc.title ?? '',
      ...(lockedStack.length > 0
        ? { pickStack: serializePickStack(lockedStack, lockedStackIndex) }
        : {}),
      ...(isLayerStep ? { isLayerStep: true } : {}),
    });
  };

  return {
    clear() {
      lockedStack = [];
      lockedStackIndex = 0;
      lockedClickPoint = null;
    },
    pickAt(
      x: number,
      y: number,
      preferDeepIndexZero: boolean,
      explicitTarget?: Element | null,
    ): void {
      const candidate = buildPickCandidateStack(deps.doc, x, y, deps.overlay.host, {
        win: deps.win,
        ignoredHosts: deps.getIgnoredHosts?.(),
        preferDeepIndexZero,
      });
      const target = explicitTarget ?? candidate.stack[candidate.initialIndex] ?? null;
      let resolvedIndex = candidate.initialIndex;
      if (explicitTarget) {
        const idx = candidate.stack.indexOf(explicitTarget);
        if (idx >= 0) {
          resolvedIndex = idx;
        } else {
          candidate.stack.unshift(explicitTarget);
          resolvedIndex = 0;
        }
      }
      if (!target) return;
      lockedStack = candidate.stack;
      lockedStackIndex = resolvedIndex;
      lockedClickPoint = { x, y };
      emitPicked(target, x, y, false);
    },
    stepLayer(delta: 1 | -1): void {
      if (lockedStack.length === 0 || !lockedClickPoint) return;
      const clamped = Math.min(lockedStack.length - 1, Math.max(0, lockedStackIndex + delta));
      const target = lockedStack[clamped];
      if (!isConnectedElement(target)) return;
      lockedStackIndex = clamped;
      emitPicked(target, lockedClickPoint.x, lockedClickPoint.y, true);
    },
    selectLayer(rawIndex: number): void {
      if (lockedStack.length === 0 || !lockedClickPoint) return;
      const clamped = Math.min(lockedStack.length - 1, Math.max(0, Math.round(rawIndex)));
      const target = lockedStack[clamped];
      if (!isConnectedElement(target)) return;
      lockedStackIndex = clamped;
      emitPicked(target, lockedClickPoint.x, lockedClickPoint.y, true);
    },
  };
}
