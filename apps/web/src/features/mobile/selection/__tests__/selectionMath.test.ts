import { describe, expect, it } from 'vitest';
import {
  computeEdgeScrollVelocity,
  computeToolbarPlacement,
  shouldCancelLongPress,
  snapWordBounds,
} from '../selectionMath';

describe('selectionMath', () => {
  it('snaps word boundaries using segmenter and falls back cleanly', () => {
    const seg = {
      segment: () => [
        { index: 0, segment: '你好' },
        { index: 2, segment: ' ' },
        { index: 3, segment: '世界' },
      ],
    };
    expect(snapWordBounds('你好 世界', 1, seg)).toEqual({ start: 0, end: 2 });
    expect(snapWordBounds('你好 世界', 4, seg)).toEqual({ start: 3, end: 5 });
    expect(snapWordBounds('abcdef', 3, null)).toEqual({ start: 1, end: 5 });
    expect(snapWordBounds('   ', 1, null)).toBeNull();
  });

  it('cancels long press only when drag distance exceeds threshold', () => {
    expect(shouldCancelLongPress(10, 10, 14, 13, 8)).toBe(false);
    expect(shouldCancelLongPress(10, 10, 18, 10, 8)).toBe(true);
  });

  it('computes edge auto-scroll velocity inside 48px zones', () => {
    expect(computeEdgeScrollVelocity(200, 0, 500)).toBe(0);
    expect(computeEdgeScrollVelocity(10, 0, 500)).toBeLessThan(0);
    expect(computeEdgeScrollVelocity(490, 0, 500)).toBeGreaterThan(0);
  });

  it('flips selection toolbar below when near top and clamps horizontally', () => {
    const nearTop = computeToolbarPlacement({
      minTop: 20,
      maxBottom: 60,
      midX: 10,
      hostWidth: 390,
    });
    expect(nearTop.placeBelow).toBe(true);
    expect(nearTop.toolbarX).toBe(118);

    const midPage = computeToolbarPlacement({
      minTop: 200,
      maxBottom: 230,
      midX: 380,
      hostWidth: 390,
    });
    expect(midPage.placeBelow).toBe(false);
    expect(midPage.toolbarX).toBe(272);
  });
});
