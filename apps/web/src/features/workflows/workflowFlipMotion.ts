export interface RelativeRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export const FLIP_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Measures bounding boxes of matching descendant elements relative to `container`'s top-left corner,
 * keyed by the specified attribute value.
 */
export function measureRelativeRects(
  container: HTMLElement,
  selector: string,
  attr: string,
): Map<string, RelativeRect> {
  const result = new Map<string, RelativeRect>();
  const base = container.getBoundingClientRect();
  for (const el of container.querySelectorAll<HTMLElement>(selector)) {
    const key = el.getAttribute(attr);
    if (!key) continue;
    const r = el.getBoundingClientRect();
    result.set(key, {
      left: r.left - base.left,
      top: r.top - base.top,
      width: r.width,
      height: r.height,
    });
  }
  return result;
}

/**
 * Moves a shared anchor element smoothly from its previous coordinate delta back to 0
 * using ONLY `transform` so opacity stays strictly at 1 with zero blur or blink.
 */
export function animateAxisFlip(
  el: HTMLElement,
  axis: 'x' | 'y',
  delta: number,
  opts?: { readonly duration?: number; readonly easing?: string },
): Animation | null {
  if (prefersReducedMotion() || typeof el.animate !== 'function' || Math.abs(delta) <= 0.5) {
    return null;
  }
  const from =
    axis === 'x'
      ? `translate3d(${delta.toFixed(1)}px, 0, 0)`
      : `translate3d(0, ${delta.toFixed(1)}px, 0)`;
  return el.animate([{ transform: from }, { transform: 'translate3d(0, 0, 0)' }], {
    duration: opts?.duration ?? 320,
    easing: opts?.easing ?? FLIP_EASE,
  });
}

/**
 * Smoothly morphs an element's width, height, or both via WAAPI.
 * Safely interrupts any in-flight size animation by sampling the live rendered rect first.
 */
export function animateSizeFlip(
  el: HTMLElement,
  prevAnimRef: { current: Animation | null },
  prevSizeRef: { current: { w: number; h: number } | null },
  mode: 'width' | 'height' | 'both',
  opts?: {
    readonly duration?: number;
    readonly easing?: string;
    readonly prevRadius?: string;
    readonly nextRadius?: string;
  },
): { readonly targetW: number; readonly targetH: number } {
  let fromSize = prevSizeRef.current;
  if (prevAnimRef.current?.playState === 'running') {
    const live = el.getBoundingClientRect();
    fromSize = { w: live.width, h: live.height };
    prevAnimRef.current.cancel();
    prevAnimRef.current = null;
  }

  const target = el.getBoundingClientRect();
  const targetW = target.width;
  const targetH = target.height;
  prevSizeRef.current = { w: targetW, h: targetH };

  if (!fromSize || prefersReducedMotion() || typeof el.animate !== 'function') {
    return { targetW, targetH };
  }

  const dw = Math.abs(targetW - fromSize.w);
  const dh = Math.abs(targetH - fromSize.h);
  const shouldAnim =
    (mode === 'width' && dw > 1) ||
    (mode === 'height' && dh > 1) ||
    (mode === 'both' && (dw > 1 || dh > 1));

  if (!shouldAnim) return { targetW, targetH };

  const fromKf: Keyframe = {};
  const toKf: Keyframe = {};
  if (mode === 'width' || mode === 'both') {
    fromKf.width = `${fromSize.w.toFixed(1)}px`;
    toKf.width = `${targetW.toFixed(1)}px`;
  }
  if (mode === 'height' || mode === 'both') {
    fromKf.height = `${fromSize.h.toFixed(1)}px`;
    toKf.height = `${targetH.toFixed(1)}px`;
  }
  if (opts?.prevRadius && opts?.nextRadius && opts.prevRadius !== opts.nextRadius) {
    fromKf.borderRadius = opts.prevRadius;
    toKf.borderRadius = opts.nextRadius;
  }

  prevAnimRef.current = el.animate([fromKf, toKf], {
    duration: opts?.duration ?? 320,
    easing: opts?.easing ?? FLIP_EASE,
  });

  return { targetW, targetH };
}
