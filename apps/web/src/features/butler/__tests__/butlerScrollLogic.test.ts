import { describe, expect, it } from 'vitest';
import {
  areButlerScrollAnchorsEqual,
  computeRestoredAnchorScrollTop,
  computeUnreadDividerScrollTop,
  resolveButlerScrollTransition,
  selectButlerVisibleAnchor,
  shouldFollowNewUserEntry,
} from '../butlerScrollLogic';

describe('computeUnreadDividerScrollTop', () => {
  it('positions tall unread blocks with divider at topOffsetPx and manual mode', () => {
    expect(
      computeUnreadDividerScrollTop({
        scrollTop: 0,
        containerTop: 100,
        dividerTop: 2100,
        scrollHeight: 4000,
        clientHeight: 700,
      }),
    ).toEqual({
      scrollTop: 1984,
      mode: 'manual',
    });

    expect(
      computeUnreadDividerScrollTop({
        scrollTop: 500,
        containerTop: 50,
        dividerTop: 1200,
        scrollHeight: 4000,
        clientHeight: 700,
        topOffsetPx: 44,
      }),
    ).toEqual({
      scrollTop: 1606,
      mode: 'manual',
    });
  });

  it('clamps short unread blocks to bottom and stays in follow-bottom mode', () => {
    expect(
      computeUnreadDividerScrollTop({
        scrollTop: 0,
        containerTop: 100,
        dividerTop: 3100,
        scrollHeight: 3600,
        clientHeight: 700,
      }),
    ).toEqual({
      scrollTop: 2900,
      mode: 'follow-bottom',
    });
  });
});

describe('computeRestoredAnchorScrollTop', () => {
  it('pins to bottom for null, bottom anchor, or missing entry DOM node', () => {
    expect(
      computeRestoredAnchorScrollTop({
        anchor: null,
        scrollTop: 100,
        containerTop: 50,
        entryTop: null,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 2300, mode: 'follow-bottom' });

    expect(
      computeRestoredAnchorScrollTop({
        anchor: { mode: 'bottom' },
        scrollTop: 100,
        containerTop: 50,
        entryTop: 200,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 2300, mode: 'follow-bottom' });

    expect(
      computeRestoredAnchorScrollTop({
        anchor: { mode: 'entry', entryId: 'missing', offsetInViewport: 120 },
        scrollTop: 100,
        containerTop: 50,
        entryTop: null,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 2300, mode: 'follow-bottom' });
  });

  it('restores exact pixel position for positive and negative viewport offsets', () => {
    expect(
      computeRestoredAnchorScrollTop({
        anchor: { mode: 'entry', entryId: 'a_2', offsetInViewport: 36 },
        scrollTop: 0,
        containerTop: 100,
        entryTop: 1600,
        scrollHeight: 4000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 1464, mode: 'manual' });

    expect(
      computeRestoredAnchorScrollTop({
        anchor: { mode: 'entry', entryId: 'a_2', offsetInViewport: -140 },
        scrollTop: 200,
        containerTop: 100,
        entryTop: 1200,
        scrollHeight: 4000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 1440, mode: 'manual' });
  });

  it('switches to follow-bottom when restored offset lands within bottom pin threshold', () => {
    expect(
      computeRestoredAnchorScrollTop({
        anchor: { mode: 'entry', entryId: 'a_last', offsetInViewport: 20 },
        scrollTop: 0,
        containerTop: 0,
        entryTop: 2290,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({ scrollTop: 2270, mode: 'follow-bottom' });
  });
});

describe('selectButlerVisibleAnchor and equality', () => {
  it('returns null for empty list and bottom anchor in follow-bottom or near-bottom positions', () => {
    expect(
      selectButlerVisibleAnchor({
        mode: 'manual',
        scrollHeight: 2000,
        scrollTop: 500,
        clientHeight: 700,
        containerTop: 50,
        entries: [],
      }),
    ).toBeNull();

    expect(
      selectButlerVisibleAnchor({
        mode: 'follow-bottom',
        scrollHeight: 2000,
        scrollTop: 500,
        clientHeight: 700,
        containerTop: 50,
        entries: [{ entryId: 'e1', top: 60, bottom: 200 }],
      }),
    ).toEqual({ mode: 'bottom' });

    expect(
      selectButlerVisibleAnchor({
        mode: 'manual',
        scrollHeight: 2000,
        scrollTop: 1260,
        clientHeight: 700,
        containerTop: 50,
        entries: [{ entryId: 'e1', top: 60, bottom: 200 }],
      }),
    ).toEqual({ mode: 'bottom' });
  });

  it('skips thin sliver above cutoff and selects first meaningfully visible entry', () => {
    expect(
      selectButlerVisibleAnchor({
        mode: 'manual',
        scrollHeight: 4000,
        scrollTop: 1000,
        clientHeight: 700,
        containerTop: 50,
        entries: [
          { entryId: 'sliver', top: -120, bottom: 56 },
          { entryId: 'main', top: 72, bottom: 420 },
          { entryId: 'next', top: 436, bottom: 800 },
        ],
      }),
    ).toEqual({ mode: 'entry', entryId: 'main', offsetInViewport: 22 });

    expect(
      areButlerScrollAnchorsEqual(
        { mode: 'entry', entryId: 'main', offsetInViewport: 22 },
        { mode: 'entry', entryId: 'main', offsetInViewport: 22 },
      ),
    ).toBe(true);
    expect(
      areButlerScrollAnchorsEqual(
        { mode: 'entry', entryId: 'main', offsetInViewport: 22 },
        { mode: 'entry', entryId: 'main', offsetInViewport: 24 },
      ),
    ).toBe(false);
    expect(areButlerScrollAnchorsEqual({ mode: 'bottom' }, { mode: 'bottom' })).toBe(true);
    expect(areButlerScrollAnchorsEqual({ mode: 'bottom' }, null)).toBe(false);
  });
});

describe('resolveButlerScrollTransition', () => {
  it('ignores programmatic echoes within 2px and clears expectedScrollTop', () => {
    expect(
      resolveButlerScrollTransition({
        currentMode: 'follow-bottom',
        smoothScrolling: false,
        expectedScrollTop: 2300,
        prevScrollTop: 1800,
        prevScrollHeight: 3000,
        scrollTop: 2299,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({
      nextMode: 'follow-bottom',
      nextSmoothScrolling: false,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom: false,
    });
  });

  it('preserves follow-bottom during layout shrink clamps', () => {
    expect(
      resolveButlerScrollTransition({
        currentMode: 'follow-bottom',
        smoothScrolling: false,
        expectedScrollTop: null,
        prevScrollTop: 2500,
        prevScrollHeight: 3200,
        scrollTop: 2200,
        scrollHeight: 2900,
        clientHeight: 700,
      }),
    ).toEqual({
      nextMode: 'follow-bottom',
      nextSmoothScrolling: false,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom: false,
    });
  });

  it('keeps follow-bottom while smooth scrolling and finishes within bottom threshold', () => {
    expect(
      resolveButlerScrollTransition({
        currentMode: 'follow-bottom',
        smoothScrolling: true,
        expectedScrollTop: null,
        prevScrollTop: 1000,
        prevScrollHeight: 3000,
        scrollTop: 1600,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({
      nextMode: 'follow-bottom',
      nextSmoothScrolling: true,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom: true,
    });

    expect(
      resolveButlerScrollTransition({
        currentMode: 'follow-bottom',
        smoothScrolling: true,
        expectedScrollTop: null,
        prevScrollTop: 1600,
        prevScrollHeight: 3000,
        scrollTop: 2260,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({
      nextMode: 'follow-bottom',
      nextSmoothScrolling: false,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom: false,
    });
  });

  it('breaks follow-bottom and flags user scroll when scrolling upward', () => {
    expect(
      resolveButlerScrollTransition({
        currentMode: 'follow-bottom',
        smoothScrolling: false,
        expectedScrollTop: null,
        prevScrollTop: 2300,
        prevScrollHeight: 3000,
        scrollTop: 1900,
        scrollHeight: 3000,
        clientHeight: 700,
      }),
    ).toEqual({
      nextMode: 'manual',
      nextSmoothScrolling: false,
      clearExpected: true,
      isUserScroll: true,
      showScrollBottom: true,
    });
  });
});

describe('shouldFollowNewUserEntry', () => {
  it('follows newly appended user entries with seq strictly greater than prevMaxEntrySeq', () => {
    expect(
      shouldFollowNewUserEntry({
        prevLastUserEntryId: null,
        nextLastUserEntryId: 'u_50',
        nextLastUserEntrySeq: 50,
        prevMaxEntrySeq: 49,
      }),
    ).toBe(true);
    expect(
      shouldFollowNewUserEntry({
        prevLastUserEntryId: 'u_48',
        nextLastUserEntryId: 'u_51',
        nextLastUserEntrySeq: 51,
        prevMaxEntrySeq: 50,
      }),
    ).toBe(true);
  });

  it('ignores older user entries revealed when prepending history', () => {
    expect(
      shouldFollowNewUserEntry({
        prevLastUserEntryId: null,
        nextLastUserEntryId: 'u_10',
        nextLastUserEntrySeq: 10,
        prevMaxEntrySeq: 80,
      }),
    ).toBe(false);
  });

  it('returns false when last user entry is null or unchanged', () => {
    expect(
      shouldFollowNewUserEntry({
        prevLastUserEntryId: 'u_40',
        nextLastUserEntryId: 'u_40',
        nextLastUserEntrySeq: 40,
        prevMaxEntrySeq: 39,
      }),
    ).toBe(false);
    expect(
      shouldFollowNewUserEntry({
        prevLastUserEntryId: null,
        nextLastUserEntryId: null,
        nextLastUserEntrySeq: 0,
        prevMaxEntrySeq: 40,
      }),
    ).toBe(false);
  });
});
