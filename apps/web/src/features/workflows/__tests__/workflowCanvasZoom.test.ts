import { describe, expect, it } from 'vitest';
import {
  MAX_CANVAS_SCALE,
  MIN_CANVAS_SCALE,
  clampCanvasScale,
  classifyCanvasWheelAction,
  computeWheelNextScale,
} from '../workflowCanvasZoom';

const baseWheel = {
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};

describe('workflowCanvasZoom', () => {
  it('clamps scale smoothly within [0.28, 2]', () => {
    expect(clampCanvasScale(0.05)).toBe(MIN_CANVAS_SCALE);
    expect(clampCanvasScale(3.5)).toBe(MAX_CANVAS_SCALE);
    expect(clampCanvasScale(0.812345)).toBe(0.8123);
  });

  it('classifies trackpad pinch and zooms smoothly in and out', () => {
    const pinchIn = { ...baseWheel, ctrlKey: true, deltaY: -12, wheelDeltaY: 36 };
    const pinchOut = { ...baseWheel, ctrlKey: true, deltaY: 12, wheelDeltaY: -36 };

    expect(classifyCanvasWheelAction(pinchIn)).toBe('pinch-zoom');
    expect(classifyCanvasWheelAction(pinchOut)).toBe('pinch-zoom');

    const zoomedIn = computeWheelNextScale(1, pinchIn);
    const zoomedOut = computeWheelNextScale(1, pinchOut);
    expect(zoomedIn).toBeGreaterThan(1);
    expect(zoomedIn).toBeLessThan(1.2);
    expect(zoomedOut).toBeLessThan(1);
    expect(zoomedOut).toBeGreaterThan(0.85);
  });

  it('classifies Cmd+wheel, classic line wheel, and notched Chromium mouse wheel as wheel-zoom', () => {
    const cmdWheel = { ...baseWheel, metaKey: true, deltaY: -100, wheelDeltaY: 100 };
    const lineWheel = { ...baseWheel, deltaMode: 1, deltaY: -3 };
    const notchedMouse = { ...baseWheel, deltaY: -100, wheelDeltaY: 120 };
    const notchedCtrlMouse = { ...baseWheel, ctrlKey: true, deltaY: -100, wheelDeltaY: 120 };

    expect(classifyCanvasWheelAction(cmdWheel)).toBe('wheel-zoom');
    expect(classifyCanvasWheelAction(lineWheel)).toBe('wheel-zoom');
    expect(classifyCanvasWheelAction(notchedMouse)).toBe('wheel-zoom');
    expect(classifyCanvasWheelAction(notchedCtrlMouse)).toBe('pinch-zoom');

    expect(computeWheelNextScale(1, notchedMouse)).toBeGreaterThan(1);
    expect(computeWheelNextScale(1, lineWheel)).toBeGreaterThan(1);
    expect(computeWheelNextScale(1, cmdWheel)).toBeGreaterThan(1);
    // Notched Ctrl+wheel uses the calmer mouse sensitivity instead of pinch sensitivity
    expect(computeWheelNextScale(1, notchedCtrlMouse)).toBeCloseTo(
      computeWheelNextScale(1, notchedMouse),
      4,
    );
  });

  it('preserves native 2D trackpad panning and Shift+wheel horizontal scrolling', () => {
    expect(
      classifyCanvasWheelAction({ ...baseWheel, deltaX: 4, deltaY: 12, wheelDeltaY: -36 }),
    ).toBe('pan');
    expect(classifyCanvasWheelAction({ ...baseWheel, deltaY: 18, wheelDeltaY: -54 })).toBe('pan');
    expect(
      classifyCanvasWheelAction({ ...baseWheel, shiftKey: true, deltaY: 120, wheelDeltaY: -120 }),
    ).toBe('pan');
    expect(classifyCanvasWheelAction({ ...baseWheel, ctrlKey: true, deltaY: 0 })).toBe('pan');
  });
});
