import { describe, expect, it } from 'vitest';
import { applyVirtualHeightEntries, estimateVirtualItemHeight } from '../useButlerVirtualFeed';
import { buildVirtualLayout } from '../virtualListMath';

describe('applyVirtualHeightEntries', () => {
  it('commits initial real measurement vs 112px estimate so next row sits at 42 + gap', () => {
    const items = [{ key: 'msg:u1' }, { key: 'msg:a1' }];
    const gap = 20;
    const heightsByKey = new Map<string, number>();

    const initial = buildVirtualLayout(items, heightsByKey, estimateVirtualItemHeight, gap);
    expect(initial.offsets).toEqual([0, 112 + gap]);

    const firstPass = applyVirtualHeightEntries({
      samples: [{ key: 'msg:u1', height: 42 }],
      heightsByKey,
      items,
      offsets: initial.offsets,
      paddingTop: 24,
      followBottom: true,
      scrollTop: 0,
    });
    expect(firstPass.changed).toBe(true);
    expect(firstPass.aboveDelta).toBe(0);
    expect(heightsByKey.get('msg:u1')).toBe(42);

    const updated = buildVirtualLayout(items, heightsByKey, estimateVirtualItemHeight, gap);
    expect(updated.offsets).toEqual([0, 42 + gap]);

    const duplicatePass = applyVirtualHeightEntries({
      samples: [{ key: 'msg:u1', height: 42 }],
      heightsByKey,
      items,
      offsets: updated.offsets,
      paddingTop: 24,
      followBottom: true,
      scrollTop: 0,
    });
    expect(duplicatePass.changed).toBe(false);
  });

  it('computes negative aboveDelta when an unmeasured row above viewport shrinks on first measure', () => {
    const items = [{ key: 'msg:u1' }, { key: 'msg:a1' }];
    const heightsByKey = new Map<string, number>();
    const initial = buildVirtualLayout(items, heightsByKey, estimateVirtualItemHeight, 20);

    const res = applyVirtualHeightEntries({
      samples: [{ key: 'msg:u1', height: 42 }],
      heightsByKey,
      items,
      offsets: initial.offsets,
      paddingTop: 24,
      followBottom: false,
      scrollTop: 200,
    });
    expect(res.changed).toBe(true);
    expect(res.aboveDelta).toBe(42 - 112);
  });

  it('uses per-item estimatedHeight for dividers, layout offsets, and first-measure aboveDelta', () => {
    expect(estimateVirtualItemHeight({ key: 'day:2026-12-31', estimatedHeight: 400 })).toBe(28);
    expect(estimateVirtualItemHeight({ key: 'unread:a1', estimatedHeight: 400 })).toBe(28);
    expect(estimateVirtualItemHeight({ key: 'a1', estimatedHeight: 472 })).toBe(472);
    expect(estimateVirtualItemHeight({ key: 'a2' })).toBe(112);

    const items = [
      { key: 'a1', estimatedHeight: 472 },
      { key: 'a2', estimatedHeight: 252 },
    ];
    const heightsByKey = new Map<string, number>();
    const initial = buildVirtualLayout(items, heightsByKey, estimateVirtualItemHeight, 20);
    expect(initial.offsets).toEqual([0, 472 + 20]);

    const res = applyVirtualHeightEntries({
      samples: [{ key: 'a1', height: 500 }],
      heightsByKey,
      items,
      offsets: initial.offsets,
      paddingTop: 24,
      followBottom: false,
      scrollTop: 800,
    });
    expect(res.changed).toBe(true);
    expect(res.aboveDelta).toBe(500 - 472);
  });
});
