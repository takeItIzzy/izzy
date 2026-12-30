export const EDGE_SCROLL_ZONE_PX = 48;
export const EDGE_SCROLL_MAX_PX_PER_FRAME = 14;
export const LONG_PRESS_MS = 350;
export const MOVE_CANCEL_PX = 8;
export const TOUCH_HANDLE_Y_OFFSET_PX = -24;

export interface WordSegmentLike {
  readonly index: number;
  readonly segment: string;
}

export interface WordSegmenterLike {
  segment: (input: string) => Iterable<WordSegmentLike>;
}

export function snapWordBounds(
  content: string,
  offset: number,
  segmenter: WordSegmenterLike | null,
): { readonly start: number; readonly end: number } | null {
  if (!content.trim()) return null;
  const clamped = Math.max(0, Math.min(offset, content.length));

  if (segmenter) {
    for (const part of segmenter.segment(content)) {
      const start = part.index;
      const end = start + part.segment.length;
      if (clamped >= start && clamped <= end && part.segment.trim()) {
        return { start, end };
      }
    }
  }

  const start = Math.max(0, clamped - 2);
  const end = Math.min(content.length, start + 4);
  if (end <= start) return null;
  return { start, end };
}

export function computeEdgeScrollVelocity(
  pointerY: number,
  containerTop: number,
  containerBottom: number,
  zonePx = EDGE_SCROLL_ZONE_PX,
  maxSpeed = EDGE_SCROLL_MAX_PX_PER_FRAME,
): number {
  if (containerBottom <= containerTop || zonePx <= 0) return 0;
  const distTop = pointerY - containerTop;
  if (distTop < zonePx) {
    const ratio = Math.min(1, Math.max(0, (zonePx - distTop) / zonePx));
    return -Math.ceil(ratio * maxSpeed);
  }
  const distBottom = containerBottom - pointerY;
  if (distBottom < zonePx) {
    const ratio = Math.min(1, Math.max(0, (zonePx - distBottom) / zonePx));
    return Math.ceil(ratio * maxSpeed);
  }
  return 0;
}

export function shouldCancelLongPress(
  startX: number,
  startY: number,
  currX: number,
  currY: number,
  thresholdPx = MOVE_CANCEL_PX,
): boolean {
  return Math.hypot(currX - startX, currY - startY) >= thresholdPx;
}

export function computeToolbarPlacement(opts: {
  readonly minTop: number;
  readonly maxBottom: number;
  readonly midX: number;
  readonly hostWidth: number;
}): { readonly toolbarX: number; readonly toolbarY: number; readonly placeBelow: boolean } {
  const halfBarWidth = 118;
  const toolbarX = Math.max(halfBarWidth, Math.min(opts.hostWidth - halfBarWidth, opts.midX));
  const placeBelow = opts.minTop < 62;
  const toolbarY = placeBelow ? opts.maxBottom + 22 : Math.max(12, opts.minTop - 10);
  return { toolbarX, toolbarY, placeBelow };
}
