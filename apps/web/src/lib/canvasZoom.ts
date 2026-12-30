export interface WheelZoomEventLike {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly wheelDeltaY?: number;
}

export type CanvasWheelAction = 'pinch-zoom' | 'wheel-zoom' | 'pan';

export function clampScale(scale: number, minScale: number, maxScale: number): number {
  const clamped = Math.max(minScale, Math.min(maxScale, scale));
  return Math.round(clamped * 10_000) / 10_000;
}

function isDiscreteWheelNotch(e: WheelZoomEventLike): boolean {
  if (e.deltaMode !== 0) return true;
  return (
    typeof e.wheelDeltaY === 'number' && e.wheelDeltaY !== 0 && Math.abs(e.wheelDeltaY) % 120 === 0
  );
}

/**
 * Distinguishes trackpad pinch / mouse wheel zoom from native 2D trackpad panning
 * so zoomed-in canvases keep smooth two-finger scrolling on macOS/Electron.
 */
export function classifyCanvasWheelAction(e: WheelZoomEventLike): CanvasWheelAction {
  if (e.deltaY === 0) return 'pan';
  if (e.ctrlKey && !e.metaKey) return 'pinch-zoom';
  if (e.metaKey) return 'wheel-zoom';
  if (e.shiftKey) return 'pan';
  if (e.deltaMode !== 0) return 'wheel-zoom';
  if (e.deltaX === 0 && isDiscreteWheelNotch(e)) return 'wheel-zoom';
  return 'pan';
}

export function computeWheelNextScale(
  currentScale: number,
  e: WheelZoomEventLike,
  minScale: number,
  maxScale: number,
): number {
  const rawDelta =
    e.deltaMode === 1 ? e.deltaY * 24 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
  const isTrackpadPinch = e.ctrlKey && !e.metaKey && !isDiscreteWheelNotch(e);
  const clampedDelta = isTrackpadPinch
    ? Math.max(-60, Math.min(60, rawDelta))
    : Math.max(-180, Math.min(180, rawDelta));
  const sensitivity = isTrackpadPinch ? 0.01 : 0.0022;
  return clampScale(currentScale * Math.exp(-clampedDelta * sensitivity), minScale, maxScale);
}
