import { describe, expect, it } from 'vitest';
import { resolveVirtualAnchor } from '../virtualAnchor';

describe('resolveVirtualAnchor', () => {
  it('preserves compact element rects with default bottom-start placement', () => {
    const resolved = resolveVirtualAnchor(
      { x: 100, y: 120, width: 120, height: 40 },
      { width: 1280, height: 800 },
    );
    expect(resolved).toEqual({
      rect: { x: 100, y: 120, width: 120, height: 40 },
      side: 'bottom',
      align: 'start',
    });
  });

  it('narrows a wide header bar to pointerPoint.x with center alignment', () => {
    const resolved = resolveVirtualAnchor(
      { x: 20, y: 20, width: 900, height: 56 },
      { width: 1280, height: 800 },
      { pointerPoint: { x: 540, y: 48 } },
    );
    expect(resolved).toEqual({
      rect: { x: 540, y: 20, width: 1, height: 56 },
      side: 'bottom',
      align: 'center',
    });
  });

  it('switches a tall right-side drawer anchor to left side centered on pointerPoint.y', () => {
    const resolved = resolveVirtualAnchor(
      { x: 1020, y: 50, width: 410, height: 830 },
      { width: 1440, height: 900 },
      { pointerPoint: { x: 1200, y: 310 } },
    );
    expect(resolved).toEqual({
      rect: { x: 1020, y: 310, width: 408, height: 1 },
      side: 'left',
      align: 'center',
    });
  });

  it('switches a tall left-side panel anchor to right side', () => {
    const resolved = resolveVirtualAnchor(
      { x: 16, y: 40, width: 360, height: 820 },
      { width: 1440, height: 900 },
    );
    expect(resolved).toEqual({
      rect: { x: 16, y: 450, width: 360, height: 1 },
      side: 'right',
      align: 'center',
    });
  });

  it('collapses a full-viewport anchor to a 1x1 point near pointerPoint clamped by collisionPadding', () => {
    const bottomPointer = resolveVirtualAnchor(
      { x: 0, y: 0, width: 1280, height: 800 },
      { width: 1280, height: 800 },
      { pointerPoint: { x: 1275, y: 795 } },
    );
    expect(bottomPointer).toEqual({
      rect: { x: 1268, y: 788, width: 1, height: 1 },
      side: 'top',
      align: 'center',
    });

    const topPointer = resolveVirtualAnchor(
      { x: 0, y: 0, width: 1280, height: 800 },
      { width: 1280, height: 800 },
      { pointerPoint: { x: 400, y: 120 } },
    );
    expect(topPointer).toEqual({
      rect: { x: 400, y: 120, width: 1, height: 1 },
      side: 'bottom',
      align: 'center',
    });
  });

  it('clamps offscreen anchors cleanly within safe viewport bounds', () => {
    const resolved = resolveVirtualAnchor(
      { x: -120, y: 920, width: 200, height: 80 },
      { width: 800, height: 600 },
    );
    expect(resolved.rect.x).toBe(12);
    expect(resolved.rect.y).toBe(588);
    expect(resolved.rect.width).toBe(68);
    expect(resolved.rect.height).toBe(1);
  });
});
