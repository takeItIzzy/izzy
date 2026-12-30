export interface AnchorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AnchorPoint {
  readonly x: number;
  readonly y: number;
}

export type AnchorSide = 'bottom' | 'top' | 'left' | 'right';
export type AnchorAlign = 'start' | 'center' | 'end';

export interface ResolvedVirtualAnchor {
  readonly rect: AnchorRect;
  readonly side: AnchorSide;
  readonly align: AnchorAlign;
}

export interface ResolveVirtualAnchorOptions {
  readonly preferredSide?: AnchorSide;
  readonly preferredAlign?: AnchorAlign;
  readonly pointerPoint?: AnchorPoint | null;
  readonly collisionPadding?: number;
  readonly minVerticalSpace?: number;
  readonly minHorizontalSpace?: number;
}

const DEFAULT_COLLISION_PADDING = 12;
const DEFAULT_MIN_VERTICAL_SPACE = 240;
const DEFAULT_MIN_HORIZONTAL_SPACE = 340;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Adapts arbitrary bounding rects (including wide headers, tall drawers, or full-viewport
 * overlays) into a compact virtual anchor rect so Radix Popper / Floating UI can reliably
 * flip and shift the popover without overflowing the viewport.
 */
export function resolveVirtualAnchor(
  anchorRect: AnchorRect,
  viewportSize: { readonly width: number; readonly height: number },
  opts?: ResolveVirtualAnchorOptions,
): ResolvedVirtualAnchor {
  const preferredSide = opts?.preferredSide ?? 'bottom';
  const preferredAlign = opts?.preferredAlign ?? 'start';
  const pointerPoint = opts?.pointerPoint ?? null;
  const pad = opts?.collisionPadding ?? DEFAULT_COLLISION_PADDING;
  const minVerticalSpace = opts?.minVerticalSpace ?? DEFAULT_MIN_VERTICAL_SPACE;
  const minHorizontalSpace = opts?.minHorizontalSpace ?? DEFAULT_MIN_HORIZONTAL_SPACE;

  const vw = Math.max(0, viewportSize.width);
  const vh = Math.max(0, viewportSize.height);
  const maxX = Math.max(pad, vw - pad);
  const maxY = Math.max(pad, vh - pad);

  const clampedLeft = clamp(anchorRect.x, pad, maxX);
  const clampedTop = clamp(anchorRect.y, pad, maxY);
  const clampedRight = clamp(anchorRect.x + anchorRect.width, clampedLeft, maxX);
  const clampedBottom = clamp(anchorRect.y + anchorRect.height, clampedTop, maxY);

  const visRect: AnchorRect = {
    x: clampedLeft,
    y: clampedTop,
    width: Math.max(1, clampedRight - clampedLeft),
    height: Math.max(1, clampedBottom - clampedTop),
  };

  const spaceBelow = maxY - (visRect.y + visRect.height);
  const spaceAbove = visRect.y - pad;
  const spaceLeft = visRect.x - pad;
  const spaceRight = maxX - (visRect.x + visRect.width);

  // Case 1: Enough room above or below the anchor.
  if (Math.max(spaceBelow, spaceAbove) >= minVerticalSpace) {
    if (pointerPoint && visRect.width > minHorizontalSpace) {
      return {
        rect: {
          x: clamp(pointerPoint.x, visRect.x, visRect.x + visRect.width),
          y: visRect.y,
          width: 1,
          height: visRect.height,
        },
        side: preferredSide,
        align: 'center',
      };
    }
    return { rect: visRect, side: preferredSide, align: preferredAlign };
  }

  // Case 2: Tall anchor with enough room on the left or right.
  if (Math.max(spaceLeft, spaceRight) >= minHorizontalSpace) {
    const side: AnchorSide = spaceLeft >= spaceRight ? 'left' : 'right';
    const anchorY = pointerPoint
      ? clamp(pointerPoint.y, visRect.y, visRect.y + visRect.height)
      : visRect.y + visRect.height / 2;
    return {
      rect: {
        x: visRect.x,
        y: anchorY,
        width: visRect.width,
        height: 1,
      },
      side,
      align: 'center',
    };
  }

  // Case 3: Oversized / full-viewport anchor where no exterior side fits cleanly.
  const ptX = clamp(pointerPoint?.x ?? visRect.x + visRect.width / 2, pad, maxX);
  const ptY = clamp(pointerPoint?.y ?? visRect.y + visRect.height / 2, pad, maxY);
  const side: AnchorSide = vh - ptY >= ptY ? 'bottom' : 'top';
  return {
    rect: { x: ptX, y: ptY, width: 1, height: 1 },
    side,
    align: 'center',
  };
}

/** Converts an AnchorRect into a DOMRect (with plain-object fallback for SSR/Node tests). */
export function toDomRect(rect: AnchorRect): DOMRect {
  if (typeof DOMRect === 'function') {
    return new DOMRect(rect.x, rect.y, rect.width, rect.height);
  }
  return {
    x: rect.x,
    y: rect.y,
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => rect,
  } as DOMRect;
}
