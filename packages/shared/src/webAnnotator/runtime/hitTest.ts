export interface CollectTargetStackOptions {
  readonly deep?: boolean;
  readonly win?: Window;
  readonly ignoredHosts?: readonly (Element | null | undefined)[];
}

const SVG_GEOMETRY_TAGS = new Set([
  'PATH',
  'CIRCLE',
  'ELLIPSE',
  'RECT',
  'LINE',
  'POLYLINE',
  'POLYGON',
  'G',
  'USE',
  'TSPAN',
  'TEXTPATH',
  'DEFS',
  'SYMBOL',
  'CLIPPATH',
  'MASK',
]);

const MAX_DEEP_DFS_NODES = 2000;

function isInsideNode(node: Element, container: Element | null): boolean {
  if (!container) return false;
  if (node === container) return true;
  let cur: Element | null = node.parentElement;
  while (cur) {
    if (cur === container) return true;
    cur = cur.parentElement;
  }
  return false;
}

function isIgnoredNode(
  node: Element,
  overlayHost: Element | null,
  ignoredHosts?: readonly (Element | null | undefined)[],
): boolean {
  if (isInsideNode(node, overlayHost)) return true;
  if (!ignoredHosts || ignoredHosts.length === 0) return false;
  for (const host of ignoredHosts) {
    if (host && isInsideNode(node, host)) return true;
  }
  return false;
}

function getComputedStyleSafe(el: Element, win: Window | undefined): CSSStyleDeclaration | null {
  if (!win || typeof win.getComputedStyle !== 'function') return null;
  try {
    return win.getComputedStyle(el);
  } catch {
    return null;
  }
}

function isEffectivelyHidden(el: Element, win: Window | undefined): boolean {
  const cs = getComputedStyleSafe(el, win);
  if (!cs) return false;
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') {
    return true;
  }
  const opacity = Number.parseFloat(cs.opacity);
  return Number.isFinite(opacity) && opacity <= 0.001;
}

function normalizeSvgPrimitive(el: Element): Element {
  if (!SVG_GEOMETRY_TAGS.has(el.tagName.toUpperCase())) return el;
  let cur: Element | null = el.parentElement;
  while (cur) {
    if (cur.tagName.toUpperCase() === 'SVG') return cur;
    cur = cur.parentElement;
  }
  return el;
}

function domDepth(el: Element): number {
  let depth = 0;
  let cur: Element | null = el.parentElement;
  while (cur) {
    depth += 1;
    cur = cur.parentElement;
  }
  return depth;
}

function rectContainsPoint(rect: DOMRect, x: number, y: number): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    x >= rect.left &&
    x <= rect.right &&
    y >= rect.top &&
    y <= rect.bottom
  );
}

function collectDeepGeometricHits(
  doc: Document,
  x: number,
  y: number,
  overlayHost: Element | null,
  win: Window | undefined,
  ignoredHosts?: readonly (Element | null | undefined)[],
): Element[] {
  const root = doc.body ?? doc.documentElement;
  if (!root || !root.children) return [];

  const results: Element[] = [];
  let visited = 0;

  const visit = (parent: Element): void => {
    if (visited >= MAX_DEEP_DFS_NODES) return;
    const children = parent.children ? Array.from(parent.children) : [];
    for (const node of children) {
      if (visited >= MAX_DEEP_DFS_NODES) return;
      visited += 1;
      if (isIgnoredNode(node, overlayHost, ignoredHosts)) continue;
      if (node.getAttribute?.('aria-hidden') === 'true') continue;
      if (isEffectivelyHidden(node, win)) continue;

      const tag = node.tagName.toUpperCase();
      const rect = node.getBoundingClientRect();
      const cs = getComputedStyleSafe(node, win);
      const clips =
        cs !== null &&
        ((cs.overflowX !== '' && cs.overflowX !== 'visible') ||
          (cs.overflowY !== '' && cs.overflowY !== 'visible'));
      if (clips && !rectContainsPoint(rect, x, y)) continue;

      if (tag === 'IFRAME') {
        if (rectContainsPoint(rect, x, y)) results.push(node);
        continue;
      }

      if (tag !== 'HTML' && tag !== 'BODY' && rectContainsPoint(rect, x, y)) {
        results.push(normalizeSvgPrimitive(node));
      }

      if (tag !== 'SVG') {
        visit(node);
      }
    }
  };

  visit(root);
  return results;
}

/**
 * Resolves a visible nested `<iframe>` container under `(x, y)` even when pointer-events are
 * disabled on iframes during annotate mode, while letting covering overlays/headers win.
 */
export function findHitIframeContainer(
  doc: Document,
  x: number,
  y: number,
  elements: readonly Element[],
  overlayHost: Element | null,
  ignoredHosts?: readonly (Element | null | undefined)[],
): Element | null {
  if (typeof doc.getElementsByTagName !== 'function') return null;
  const iframes = doc.getElementsByTagName('iframe');
  if (iframes.length === 0) return null;

  const topEl = elements.find((el) => !isIgnoredNode(el, overlayHost, ignoredHosts));
  if (!topEl) return null;

  for (let i = iframes.length - 1; i >= 0; i -= 1) {
    const frame = iframes[i]!;
    if (isIgnoredNode(frame, overlayHost, ignoredHosts)) continue;
    const r = frame.getBoundingClientRect();
    if (!rectContainsPoint(r, x, y)) continue;
    if (topEl !== frame && !isInsideNode(frame, topEl)) continue;
    if (frame.parentElement && !elements.includes(frame.parentElement)) continue;
    return frame;
  }

  return null;
}

/**
 * Collects the ordered candidate stack at `(x, y)`.
 * - Default mode: paint order from `elementsFromPoint` (skips overlay host, hidden/zero-size
 *   elements, normalizes SVG primitives to `<svg>`, stops at `<iframe>`).
 * - Deep mode (`deep: true`, e.g. holding Cmd/Ctrl): merges visible non-`aria-hidden` geometric
 *   hits (including `pointer-events: none` content and layers beneath transparent overlays),
 *   sorted smallest-area first, then deeper DOM depth, then paint order.
 */
export function collectTargetStack(
  doc: Document,
  x: number,
  y: number,
  overlayHost: Element | null,
  opts?: CollectTargetStackOptions,
): Element[] {
  const win = opts?.win;
  const ignoredHosts = opts?.ignoredHosts;
  const rawPoints = typeof doc.elementsFromPoint === 'function' ? doc.elementsFromPoint(x, y) : [];
  const filteredPoints =
    ignoredHosts && ignoredHosts.length > 0
      ? rawPoints.filter((el) => !isIgnoredNode(el, null, ignoredHosts))
      : rawPoints;
  const hitIframe = findHitIframeContainer(doc, x, y, filteredPoints, overlayHost, ignoredHosts);
  if (hitIframe) return [hitIframe];

  let rootFallback: Element | null = null;
  const seen = new Set<Element>();
  const baseStack: Element[] = [];

  for (const el of filteredPoints) {
    if (isIgnoredNode(el, overlayHost, ignoredHosts)) continue;
    const rawTag = el.tagName.toUpperCase();
    if (rawTag === 'HTML' || rawTag === 'BODY') {
      if (!rootFallback) rootFallback = el;
      continue;
    }
    if (rawTag === 'IFRAME') {
      if (!seen.has(el)) {
        seen.add(el);
        baseStack.push(el);
      }
      break;
    }
    const target = normalizeSvgPrimitive(el);
    if (seen.has(target)) continue;
    const r = target.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (isEffectivelyHidden(target, win)) continue;
    seen.add(target);
    baseStack.push(target);
  }

  if (!opts?.deep) {
    return baseStack.length > 0 ? baseStack : rootFallback ? [rootFallback] : [];
  }

  const paintOrder = new Map<Element, number>();
  baseStack.forEach((el, idx) => paintOrder.set(el, idx));

  const merged = [...baseStack];
  for (const el of collectDeepGeometricHits(doc, x, y, overlayHost, win, ignoredHosts)) {
    if (!seen.has(el)) {
      seen.add(el);
      merged.push(el);
    }
  }

  const scored = merged.map((el) => {
    const r = el.getBoundingClientRect();
    return {
      el,
      area: r.width * r.height,
      depth: domDepth(el),
      paintOrder: paintOrder.get(el) ?? Number.POSITIVE_INFINITY,
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(a.area - b.area) >= 1) return a.area - b.area;
    if (b.depth !== a.depth) return b.depth - a.depth;
    return a.paintOrder - b.paintOrder;
  });

  if (scored.length === 0) return rootFallback ? [rootFallback] : [];
  return scored.map((entry) => entry.el);
}

/**
 * Selects the topmost visible annotatable element from `elementsFromPoint`, skipping overlay
 * hosts, hidden/zero-size nodes, normalizing SVG primitives to `<svg>`, and stopping at `<iframe>`.
 */
export function pickTargetElement(
  elements: readonly Element[],
  overlayHost: Element | null,
  opts?: {
    readonly win?: Window;
    readonly ignoredHosts?: readonly (Element | null | undefined)[];
  },
): Element | null {
  const win = opts?.win;
  const ignoredHosts = opts?.ignoredHosts;
  let rootFallback: Element | null = null;
  for (const el of elements) {
    if (isIgnoredNode(el, overlayHost, ignoredHosts)) continue;
    const rawTag = el.tagName.toUpperCase();
    if (rawTag === 'IFRAME') return el;
    if (rawTag === 'HTML' || rawTag === 'BODY') {
      if (!rootFallback) rootFallback = el;
      continue;
    }
    const target = normalizeSvgPrimitive(el);
    const r = target.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (isEffectivelyHidden(target, win)) continue;
    return target;
  }
  return rootFallback;
}
