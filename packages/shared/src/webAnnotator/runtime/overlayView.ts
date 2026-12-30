import type { WebElementRect } from '../../domain/webAnnotation';
import type { PagePinDescriptor, PageThemeColors } from '../protocol';

export const OVERLAY_HOST_ATTR = 'data-izzy-web-annotator-host';

const DEFAULT_THEME: PageThemeColors = {
  accent: '#7287fd',
  accentForeground: '#ffffff',
  accentSoft: 'rgba(114, 135, 253, 0.14)',
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function buildCursorCss(accent: string): string {
  const safeAccent = HEX_COLOR_RE.test(accent) ? accent : DEFAULT_THEME.accent;
  const cursorSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
      `<path d="M3 12A9 9 0 1 1 12 21H4.5Q3 21 3 19.5Z" ` +
      `fill="${safeAccent}" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<path d="M8.5 12h7M12 8.5v7" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>` +
      `</svg>`,
  );
  return (
    `* , *::before, *::after { cursor: url("data:image/svg+xml,${cursorSvg}") 3 21, crosshair !important; }\n` +
    `iframe { pointer-events: none !important; }`
  );
}

const OVERLAY_CSS = `
:host {
  all: initial;
}
.izzy-wa-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483647;
  overflow: visible;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  --wa-accent: ${DEFAULT_THEME.accent};
  --wa-accent-fg: ${DEFAULT_THEME.accentForeground};
  --wa-accent-soft: ${DEFAULT_THEME.accentSoft};
}
.izzy-wa-box {
  position: fixed;
  top: 0;
  left: 0;
  box-sizing: border-box;
  border-radius: 6px;
  pointer-events: none;
  opacity: 0;
  will-change: transform;
  transform: translate3d(-9999px, -9999px, 0);
}
.izzy-wa-hover {
  border: 2px solid var(--wa-accent);
  background: transparent;
}
.izzy-wa-locked {
  border: 2px solid var(--wa-accent);
  background: transparent;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--wa-accent) 26%, transparent);
}
.izzy-wa-pins {
  position: fixed;
  inset: 0;
  pointer-events: none;
}
.izzy-wa-pin {
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 12px 12px 12px 4px;
  border: 1.5px solid var(--wa-accent-fg);
  background: var(--wa-accent);
  color: var(--wa-accent-fg);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 4px 12px rgba(17, 17, 27, 0.24);
  pointer-events: auto;
  cursor: pointer;
  user-select: none;
  will-change: transform;
  transform: translate3d(-9999px, -9999px, 0);
}
.izzy-wa-pin:hover {
  filter: brightness(1.06);
}
.izzy-wa-pin-external {
  background: var(--wa-accent);
  border-color: #ffffff;
}
@keyframes izzy-wa-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--wa-accent) 60%, transparent); }
  70% { box-shadow: 0 0 0 10px transparent; }
  100% { box-shadow: 0 0 0 0 transparent; }
}
.izzy-wa-pulse {
  animation: izzy-wa-pulse 0.75s ease-out 2;
}
.izzy-wa-hidden {
  display: none !important;
}
`;

export interface PinRenderItem {
  readonly descriptor: PagePinDescriptor;
  readonly rect: WebElementRect | null;
}

export interface OverlayPinCallbacks {
  readonly onPinHoverEnter: (elementKey: string, rect: WebElementRect) => void;
  readonly onPinHoverLeave: (elementKey: string) => void;
  readonly onPinClick: (elementKey: string, rect: WebElementRect) => void;
}

export interface OverlayViewHandle {
  readonly host: Element;
  setTheme(colors: PageThemeColors): void;
  setCursorActive(active: boolean): void;
  setHoverRect(rect: WebElementRect | null): void;
  setLockedRect(rect: WebElementRect | null): void;
  pulseRect(rect: WebElementRect | null): void;
  renderPins(items: readonly PinRenderItem[]): void;
  setCaptureMode(active: boolean, targetRect: WebElementRect | null): void;
  isOwnPinTarget(node: unknown): boolean;
  destroy(): void;
}

function applyBoxStyle(el: HTMLElement, rect: WebElementRect | null): void {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    el.style.opacity = '0';
    el.style.transform = 'translate3d(-9999px, -9999px, 0)';
    return;
  }
  el.style.opacity = '1';
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
  el.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
}

function attachSheetOrStyle(target: ShadowRoot | Document, cssText: string, dataAttr: string): () => void {
  try {
    if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in target) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(cssText);
      const current = target.adoptedStyleSheets ?? [];
      target.adoptedStyleSheets = [...current, sheet];
      return () => {
        target.adoptedStyleSheets = (target.adoptedStyleSheets ?? []).filter((s) => s !== sheet);
      };
    }
  } catch {
    // Fallback to <style> tag when constructed stylesheets are unsupported or blocked.
  }

  const doc = target instanceof Document ? target : target.ownerDocument;
  const styleEl = doc.createElement('style');
  styleEl.setAttribute(dataAttr, 'true');
  styleEl.textContent = cssText;
  if (target instanceof Document) {
    (target.head ?? target.documentElement).appendChild(styleEl);
  } else {
    target.appendChild(styleEl);
  }
  return () => {
    styleEl.remove();
  };
}

export function createOverlayView(
  doc: Document,
  win: Window,
  callbacks: OverlayPinCallbacks,
): OverlayViewHandle {
  const host = doc.createElement('div');
  host.setAttribute(OVERLAY_HOST_ATTR, 'true');
  const shadow = host.attachShadow({ mode: 'closed' });
  const detachOverlayCss = attachSheetOrStyle(shadow, OVERLAY_CSS, 'data-izzy-wa-style');

  const root = doc.createElement('div');
  root.className = 'izzy-wa-root';

  const hoverBox = doc.createElement('div');
  hoverBox.className = 'izzy-wa-box izzy-wa-hover';

  const lockedBox = doc.createElement('div');
  lockedBox.className = 'izzy-wa-box izzy-wa-locked';

  const pinsLayer = doc.createElement('div');
  pinsLayer.className = 'izzy-wa-pins';

  root.appendChild(hoverBox);
  root.appendChild(lockedBox);
  root.appendChild(pinsLayer);
  shadow.appendChild(root);
  (doc.documentElement ?? doc.body).appendChild(host);

  const pinNodes = new Map<string, HTMLElement>();
  let detachCursorCss: (() => void) | null = null;
  let currentAccent = DEFAULT_THEME.accent;
  let lastLockedRect: WebElementRect | null = null;
  let lastHoverRect: WebElementRect | null = null;

  const ensurePinNode = (elementKey: string): HTMLElement => {
    const existing = pinNodes.get(elementKey);
    if (existing) return existing;
    const node = doc.createElement('div');
    node.className = 'izzy-wa-pin';
    node.setAttribute('role', 'button');
    node.setAttribute('data-izzy-wa-pin', elementKey);
    node.addEventListener('pointerenter', () => {
      const r = node.getBoundingClientRect();
      callbacks.onPinHoverEnter(elementKey, { x: r.left, y: r.top, width: r.width, height: r.height });
    });
    node.addEventListener('pointerleave', () => {
      callbacks.onPinHoverLeave(elementKey);
    });
    node.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const r = node.getBoundingClientRect();
      callbacks.onPinClick(elementKey, { x: r.left, y: r.top, width: r.width, height: r.height });
    });
    pinsLayer.appendChild(node);
    pinNodes.set(elementKey, node);
    return node;
  };

  return {
    host,
    setTheme(colors) {
      currentAccent = HEX_COLOR_RE.test(colors.accent) ? colors.accent : DEFAULT_THEME.accent;
      root.style.setProperty('--wa-accent', colors.accent);
      root.style.setProperty('--wa-accent-fg', colors.accentForeground);
      root.style.setProperty('--wa-accent-soft', colors.accentSoft);
      if (detachCursorCss) {
        detachCursorCss();
        detachCursorCss = attachSheetOrStyle(doc, buildCursorCss(currentAccent), 'data-izzy-wa-cursor');
      }
    },
    setCursorActive(active) {
      if (active && !detachCursorCss) {
        detachCursorCss = attachSheetOrStyle(doc, buildCursorCss(currentAccent), 'data-izzy-wa-cursor');
      } else if (!active && detachCursorCss) {
        detachCursorCss();
        detachCursorCss = null;
      }
    },
    setHoverRect(rect) {
      lastHoverRect = rect;
      applyBoxStyle(hoverBox, rect);
    },
    setLockedRect(rect) {
      lastLockedRect = rect;
      applyBoxStyle(lockedBox, rect);
    },
    pulseRect(rect) {
      lastLockedRect = rect;
      applyBoxStyle(lockedBox, rect);
      lockedBox.classList.remove('izzy-wa-pulse');
      if (!rect) return;
      void lockedBox.offsetWidth;
      lockedBox.classList.add('izzy-wa-pulse');
    },
    renderPins(items) {
      const activeKeys = new Set<string>();
      const vw = win.innerWidth;
      const vh = win.innerHeight;

      for (const item of items) {
        const key = item.descriptor.elementKey;
        activeKeys.add(key);
        const node = ensurePinNode(key);
        node.textContent = item.descriptor.label ?? String(item.descriptor.count);
        if (item.descriptor.variant === 'external') {
          node.classList.add('izzy-wa-pin-external');
        } else {
          node.classList.remove('izzy-wa-pin-external');
        }
        if (item.descriptor.color && HEX_COLOR_RE.test(item.descriptor.color)) {
          node.style.background = item.descriptor.color;
          node.style.borderColor = '#ffffff';
        } else {
          node.style.background = '';
          node.style.borderColor = '';
        }

        const rect = item.rect;
        const outside =
          !rect ||
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.x + rect.width < 0 ||
          rect.y + rect.height < 0 ||
          rect.x > vw ||
          rect.y > vh;
        if (outside || !rect) {
          node.style.opacity = '0';
          node.style.pointerEvents = 'none';
          node.style.transform = 'translate3d(-9999px, -9999px, 0)';
          continue;
        }
        const px = Math.min(Math.max(rect.x + rect.width * item.descriptor.pinAnchorRatio.rx - 12, 4), Math.max(4, vw - 32));
        const py = Math.min(Math.max(rect.y + rect.height * item.descriptor.pinAnchorRatio.ry - 12, 4), Math.max(4, vh - 28));
        node.style.opacity = '1';
        node.style.pointerEvents = 'auto';
        node.style.transform = `translate3d(${px}px, ${py}px, 0)`;
      }

      for (const [key, node] of pinNodes) {
        if (!activeKeys.has(key)) {
          node.remove();
          pinNodes.delete(key);
        }
      }
    },
    setCaptureMode(active, _targetRect) {
      if (active) {
        hoverBox.classList.add('izzy-wa-hidden');
        lockedBox.classList.add('izzy-wa-hidden');
        pinsLayer.classList.add('izzy-wa-hidden');
      } else {
        hoverBox.classList.remove('izzy-wa-hidden');
        lockedBox.classList.remove('izzy-wa-hidden');
        pinsLayer.classList.remove('izzy-wa-hidden');
        applyBoxStyle(hoverBox, lastHoverRect);
        applyBoxStyle(lockedBox, lastLockedRect);
      }
    },
    isOwnPinTarget(node) {
      if (!(node instanceof Element)) return false;
      for (const pin of pinNodes.values()) {
        if (pin === node || pin.contains(node)) return true;
      }
      return false;
    },
    destroy() {
      detachCursorCss?.();
      detachCursorCss = null;
      detachOverlayCss();
      pinNodes.clear();
      host.remove();
    },
  };
}
