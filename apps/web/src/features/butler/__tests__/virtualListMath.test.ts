import { describe, expect, it } from 'vitest';
import {
  buildVirtualLayout,
  computePrependScrollTop,
  computeVisibleRange,
} from '../virtualListMath';

describe('virtualListMath', () => {
  it('handles empty lists safely', () => {
    const layout = buildVirtualLayout([], new Map(), () => 100, 16);
    expect(layout.totalHeight).toBe(0);
    expect(computeVisibleRange(layout.offsets, layout.sizes, 0, 600, 4)).toEqual({
      startIndex: 0,
      endIndex: -1,
    });
  });

  it('computes dynamic heights by stable key and binary-searches visible ranges over 5000 items', () => {
    const items = Array.from({ length: 5000 }, (_, i) => ({ key: `k_${i}` }));
    const measured = new Map<string, number>([
      ['k_0', 200],
      ['k_1', 60],
    ]);
    const layout = buildVirtualLayout(items, measured, () => 100, 10);
    expect(layout.offsets[0]).toBe(0);
    expect(layout.offsets[1]).toBe(210);
    expect(layout.offsets[2]).toBe(280);

    const range = computeVisibleRange(layout.offsets, layout.sizes, 22000, 600, 3);
    expect(range.startIndex).toBeLessThanOrEqual(200);
    expect(range.endIndex).toBeGreaterThanOrEqual(205);
    expect(range.endIndex - range.startIndex).toBeLessThan(20);
  });

  it('computes exact scrollTop compensation to avoid jump on prepend', () => {
    const oldItems = [{ key: 'a' }, { key: 'b' }];
    const newItems = [{ key: 'p1' }, { key: 'p2' }, { key: 'a' }, { key: 'b' }];
    const heights = new Map<string, number>([
      ['p1', 120],
      ['p2', 80],
      ['a', 100],
      ['b', 100],
    ]);
    const oldLayout = buildVirtualLayout(oldItems, heights, () => 100, 10);
    const newLayout = buildVirtualLayout(newItems, heights, () => 100, 10);

    // Anchor 'a' was visually 24px below the top of viewport before prepend.
    const nextScrollTop = computePrependScrollTop(24, newLayout.offsets[2]!);
    expect(oldLayout.offsets[0]).toBe(0);
    expect(newLayout.offsets[2]).toBe(220);
    expect(nextScrollTop).toBe(196);
  });
});
