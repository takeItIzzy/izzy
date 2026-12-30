import {
  clampScale,
  classifyCanvasWheelAction,
  computeWheelNextScale as computeSharedWheelNextScale,
  type CanvasWheelAction,
  type WheelZoomEventLike,
} from '@/lib/canvasZoom';

export const MIN_CANVAS_SCALE = 0.28;
export const MAX_CANVAS_SCALE = 2;

export { classifyCanvasWheelAction, type CanvasWheelAction, type WheelZoomEventLike };

export function clampCanvasScale(scale: number): number {
  return clampScale(scale, MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
}

export function computeWheelNextScale(currentScale: number, e: WheelZoomEventLike): number {
  return computeSharedWheelNextScale(currentScale, e, MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
}
