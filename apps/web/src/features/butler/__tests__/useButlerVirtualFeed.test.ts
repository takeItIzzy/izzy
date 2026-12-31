import { describe, expect, it } from 'vitest';
import {
  applyVirtualHeightEntries,
  estimateVirtualItemHeight,
  resolveButlerScrollMetrics,
} from '../useButlerVirtualFeed';
import { buildVirtualLayout, computeVisibleRange } from '../virtualListMath';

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

describe('resolveButlerScrollMetrics and bottom visible range', () => {
  it('preserves followBottom and requests repin when rich cards expand scrollHeight after programmatic pin', () => {
    // Mobile +164px growth before rAF
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: 9351,
        prevScrollTop: 9351,
        prevScrollHeight: 10033,
        scrollTop: 9351,
        scrollHeight: 10197,
        clientHeight: 682,
      }),
    ).toEqual({
      nextFollowBottom: true,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: false,
      shouldRepinToBottom: true,
      shouldCheckLoadOlder: false,
    });

    // Desktop +604px growth before rAF
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: 7582,
        prevScrollTop: 7582,
        prevScrollHeight: 8298,
        scrollTop: 7582,
        scrollHeight: 8902,
        clientHeight: 716,
      }),
    ).toMatchObject({
      nextFollowBottom: true,
      showScrollBottom: false,
      shouldRepinToBottom: true,
      shouldCheckLoadOlder: false,
    });
  });

  it('keeps followBottom on height-only growth without scrollTop movement', () => {
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: null,
        prevScrollTop: 7582,
        prevScrollHeight: 8298,
        scrollTop: 7582,
        scrollHeight: 9555,
        clientHeight: 716,
      }),
    ).toEqual({
      nextFollowBottom: true,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: false,
      shouldRepinToBottom: true,
      shouldCheckLoadOlder: false,
    });
  });

  it('breaks followBottom and shows scroll-to-bottom button on genuine user scroll up', () => {
    // Past 96px follow threshold but below 180px button threshold
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: null,
        prevScrollTop: 8000,
        prevScrollHeight: 8716,
        scrollTop: 7850,
        scrollHeight: 8716,
        clientHeight: 716,
      }),
    ).toEqual({
      nextFollowBottom: false,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: false,
      shouldRepinToBottom: false,
      shouldCheckLoadOlder: false,
    });

    // Past 180px button threshold and near top -> triggers load older
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: null,
        prevScrollTop: 1200,
        prevScrollHeight: 8716,
        scrollTop: 120,
        scrollHeight: 8716,
        clientHeight: 716,
      }),
    ).toEqual({
      nextFollowBottom: false,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: true,
      shouldRepinToBottom: false,
      shouldCheckLoadOlder: true,
    });
  });

  it('distinguishes browser shrink-clamp from genuine upward scroll during shrink', () => {
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: null,
        prevScrollTop: 8200,
        prevScrollHeight: 9000,
        scrollTop: 7900,
        scrollHeight: 8700,
        clientHeight: 800,
      }),
    ).toMatchObject({
      nextFollowBottom: true,
      shouldRepinToBottom: false,
      showScrollBottom: false,
      shouldCheckLoadOlder: false,
    });

    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: false,
        programmaticScrollTop: null,
        prevScrollTop: 8200,
        prevScrollHeight: 9000,
        scrollTop: 7300,
        scrollHeight: 8700,
        clientHeight: 800,
      }),
    ).toMatchObject({
      nextFollowBottom: false,
      shouldRepinToBottom: false,
      showScrollBottom: true,
    });
  });

  it('keeps followBottom true and button hidden during smooth scroll until within 96px of bottom', () => {
    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: true,
        programmaticScrollTop: null,
        prevScrollTop: 5000,
        prevScrollHeight: 8000,
        scrollTop: 6500,
        scrollHeight: 8000,
        clientHeight: 716,
      }),
    ).toMatchObject({
      nextFollowBottom: true,
      nextSmoothScrolling: true,
      showScrollBottom: false,
      shouldRepinToBottom: false,
    });

    expect(
      resolveButlerScrollMetrics({
        followBottom: true,
        smoothScrolling: true,
        programmaticScrollTop: null,
        prevScrollTop: 6500,
        prevScrollHeight: 8000,
        scrollTop: 7220,
        scrollHeight: 8000,
        clientHeight: 716,
      }),
    ).toMatchObject({
      nextFollowBottom: true,
      nextSmoothScrolling: false,
      showScrollBottom: false,
    });
  });

  it('mounts a newly arrived tail confirmation card while keeping off-screen top HTML items unmounted', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({
      key: i === 49 ? 'entry:confirm_50' : `entry:html_${i}`,
      estimatedHeight: i >= 45 ? 420 : 180,
    }));
    const heights = new Map<string, number>();
    const layout = buildVirtualLayout(items, heights, estimateVirtualItemHeight, 20);
    const viewportHeight = 716;
    const pinnedTop = Math.max(0, layout.totalHeight - viewportHeight);
    const range = computeVisibleRange(layout.offsets, layout.sizes, pinnedTop, viewportHeight, 6);
    expect(range.endIndex).toBe(49);
    expect(range.startIndex).toBeGreaterThan(20);
  });
});
