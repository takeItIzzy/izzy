import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computePostPrependDriftAdjustment,
  createTouchScrollSettleGate,
  MAX_OVERSCROLL_RECHECKS,
  TOUCH_OVERSCROLL_RECHECK_MS,
  TOUCH_SCROLL_SETTLE_MS,
} from '../prependScrollSettle';
import {
  computePrependScrollAdjustment,
  shouldPreservePrependPosition,
} from '../usePrependScrollAnchor';

describe('shouldPreservePrependPosition', () => {
  it('returns false when pinned near bottom and true when scrolled above threshold', () => {
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 600, clientHeight: 600 }),
    ).toBe(false);
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 552, clientHeight: 600 }),
    ).toBe(false);
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 551, clientHeight: 600 }),
    ).toBe(true);
  });
});

describe('computePrependScrollAdjustment', () => {
  it('uses anchor-element viewport delta when available', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 120,
        nextAnchorTop: 940,
        currentScrollTop: 80,
        prevScrollHeight: 2000,
        nextScrollHeight: 2820,
        prevScrollTop: 80,
      }),
    ).toBe(900);
  });

  it('returns null when native scroll anchoring already kept the anchor element in place', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 120,
        nextAnchorTop: 120.2,
        currentScrollTop: 900,
        prevScrollHeight: 2000,
        nextScrollHeight: 2820,
        prevScrollTop: 80,
      }),
    ).toBeNull();
  });

  it('absorbs negative shift when the top sentinel unmounts and clamps at 0', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 40,
        nextAnchorTop: 16,
        currentScrollTop: 30,
        prevScrollHeight: 2000,
        nextScrollHeight: 1976,
        prevScrollTop: 30,
      }),
    ).toBe(6);
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 60,
        nextAnchorTop: 10,
        currentScrollTop: 20,
        prevScrollHeight: 2000,
        nextScrollHeight: 1950,
        prevScrollTop: 20,
      }),
    ).toBe(0);
  });

  it('falls back to scrollHeight delta when anchor measurements are missing', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: null,
        nextAnchorTop: null,
        currentScrollTop: 100,
        prevScrollHeight: 2000,
        nextScrollHeight: 2650,
        prevScrollTop: 100,
      }),
    ).toBe(750);
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: null,
        nextAnchorTop: null,
        currentScrollTop: 100,
        prevScrollHeight: 2000,
        nextScrollHeight: 1980,
        prevScrollTop: 100,
      }),
    ).toBeNull();
  });
});

describe('createTouchScrollSettleGate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never blocks desktop non-touch scrolling at non-negative scrollTop', () => {
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 0, onSettled });
    expect(gate.isBlockingAutoLoad(0)).toBe(false);
    expect(gate.isBlockingAutoLoad(120)).toBe(false);
    expect(onSettled).not.toHaveBeenCalled();
  });

  it('blocks during touch drag and settles only after touchend plus settle delay', () => {
    vi.useFakeTimers();
    let scrollTop = 200;
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => scrollTop, onSettled });

    gate.onTouchStart();
    scrollTop = 40;
    gate.onScroll(scrollTop);
    expect(gate.isBlockingAutoLoad(scrollTop)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(onSettled).not.toHaveBeenCalled();

    gate.onTouchEnd(0);
    expect(gate.isBlockingAutoLoad(scrollTop)).toBe(true);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS - 1);
    expect(onSettled).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(scrollTop)).toBe(false);
  });

  it('keeps blocking multi-touch until the last finger lifts', () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 0, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(1);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS * 2);
    expect(gate.isTouchActive()).toBe(true);
    expect(gate.isBlockingAutoLoad(0)).toBe(true);
    expect(onSettled).not.toHaveBeenCalled();

    gate.onTouchCancel();
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS);
    expect(gate.isTouchActive()).toBe(false);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('keeps touchActive across touchcancel while other fingers remain until remainingTouches reaches 0', () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 0, onSettled });

    gate.onTouchStart();
    gate.onTouchCancel(1);
    expect(gate.isTouchActive()).toBe(true);
    expect(gate.isBlockingAutoLoad(0)).toBe(true);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS * 2);
    expect(onSettled).not.toHaveBeenCalled();

    gate.onTouchCancel(0);
    expect(gate.isTouchActive()).toBe(false);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('ignores external touchend and touchcancel when scrollEl touch is not active', () => {
    vi.useFakeTimers();
    const idleSettled = vi.fn();
    const idleGate = createTouchScrollSettleGate({ getScrollTop: () => 0, onSettled: idleSettled });
    idleGate.onTouchEnd(0);
    idleGate.onTouchCancel(0);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS * 2);
    expect(idleSettled).not.toHaveBeenCalled();
    expect(idleGate.isBlockingAutoLoad(0)).toBe(false);

    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 0, onSettled });
    gate.onTouchStart();
    gate.onTouchEnd(0);
    vi.advanceTimersByTime(100);
    gate.onTouchEnd(0);
    gate.onTouchCancel(0);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS - 100);
    expect(onSettled).toHaveBeenCalledTimes(1);

    const overscrollSettled = vi.fn();
    const overscrollGate = createTouchScrollSettleGate({
      getScrollTop: () => -5,
      onSettled: overscrollSettled,
    });
    expect(overscrollGate.isBlockingAutoLoad(-5)).toBe(true);
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS * 10);
    overscrollGate.onTouchEnd(0);
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS * (MAX_OVERSCROLL_RECHECKS - 10));
    expect(overscrollSettled).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS);
    expect(overscrollSettled).toHaveBeenCalledTimes(1);
  });

  it('extends settle delay across momentum scroll events and settles immediately on scrollend', () => {
    vi.useFakeTimers();
    let scrollTop = 180;
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => scrollTop, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(0);
    vi.advanceTimersByTime(100);
    scrollTop = 60;
    gate.onScroll(scrollTop);
    vi.advanceTimersByTime(100);
    expect(onSettled).not.toHaveBeenCalled();

    scrollTop = 12;
    gate.onScrollEnd(scrollTop);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(scrollTop)).toBe(false);

    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS * 2);
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('holds auto-load across negative rubber-band overscroll and has a safety cap', () => {
    vi.useFakeTimers();
    let scrollTop = -30;
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => scrollTop, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(0);
    gate.onScrollEnd(-30);
    expect(gate.isBlockingAutoLoad(-30)).toBe(true);
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS * 3);
    expect(onSettled).not.toHaveBeenCalled();

    scrollTop = 0;
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(0)).toBe(false);

    // Safety cap prevents permanent deadlock if a browser stays stuck at scrollTop < 0.
    scrollTop = -5;
    let blockedInCallback: boolean | null = null;
    const cappedSettled = vi.fn(() => {
      blockedInCallback = cappedGate.isBlockingAutoLoad(scrollTop);
    });
    const cappedGate = createTouchScrollSettleGate({
      getScrollTop: () => scrollTop,
      onSettled: cappedSettled,
    });
    expect(cappedGate.isBlockingAutoLoad(-5)).toBe(true);
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS * (MAX_OVERSCROLL_RECHECKS + 1));
    expect(cappedSettled).toHaveBeenCalledTimes(1);
    expect(blockedInCallback).toBe(false);
    expect(cappedGate.isBlockingAutoLoad(-5)).toBe(false);

    // Must not re-enter an infinite polling loop while stuck at negative scrollTop.
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS * (MAX_OVERSCROLL_RECHECKS + 5));
    expect(cappedSettled).toHaveBeenCalledTimes(1);

    // Once scrollTop recovers to >= 0, the safety cap resets for future overscrolls.
    scrollTop = 0;
    cappedGate.onScroll(0);
    scrollTop = -5;
    expect(cappedGate.isBlockingAutoLoad(-5)).toBe(true);
  });

  it('cancels pending settle when a new touch starts before settling', () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 20, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(0);
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS - 20);
    gate.onTouchStart();
    vi.advanceTimersByTime(TOUCH_SCROLL_SETTLE_MS * 2);
    expect(onSettled).not.toHaveBeenCalled();
    expect(gate.isBlockingAutoLoad(20)).toBe(true);
  });

  it('clears pending touch settle when switching to wheel at non-negative scrollTop', () => {
    vi.useFakeTimers();
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => 20, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(0);
    gate.onWheel();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(20)).toBe(false);
  });

  it('clears touch pending on wheel during negative overscroll but keeps blocking until scrollTop >= 0', () => {
    vi.useFakeTimers();
    let scrollTop = -12;
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => scrollTop, onSettled });

    gate.onTouchStart();
    gate.onTouchEnd(0);
    gate.onWheel();
    expect(onSettled).not.toHaveBeenCalled();
    expect(gate.isBlockingAutoLoad(scrollTop)).toBe(true);

    scrollTop = 0;
    vi.advanceTimersByTime(TOUCH_OVERSCROLL_RECHECK_MS);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(0)).toBe(false);
  });

  it('blocks non-touch negative overscroll and settles as soon as scrollTop returns to >= 0', () => {
    vi.useFakeTimers();
    let scrollTop = -10;
    const onSettled = vi.fn();
    const gate = createTouchScrollSettleGate({ getScrollTop: () => scrollTop, onSettled });

    expect(gate.isBlockingAutoLoad(-10)).toBe(true);
    scrollTop = 0;
    gate.onScroll(0);
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(gate.isBlockingAutoLoad(0)).toBe(false);
  });
});

describe('computePostPrependDriftAdjustment', () => {
  it('returns null when anchor measurements are missing or drift is within 1px', () => {
    expect(
      computePostPrependDriftAdjustment({
        expectedAnchorTop: null,
        actualAnchorTop: 300,
        currentScrollTop: 0,
      }),
    ).toBeNull();
    expect(
      computePostPrependDriftAdjustment({
        expectedAnchorTop: 120,
        actualAnchorTop: null,
        currentScrollTop: 0,
      }),
    ).toBeNull();
    expect(
      computePostPrependDriftAdjustment({
        expectedAnchorTop: 120,
        actualAnchorTop: 120.8,
        currentScrollTop: 900,
      }),
    ).toBeNull();
  });

  it('restores scrollTop when compositor clobbers position back toward top and clamps at 0', () => {
    expect(
      computePostPrependDriftAdjustment({
        expectedAnchorTop: 120,
        actualAnchorTop: 3120,
        currentScrollTop: 0,
      }),
    ).toBe(3000);
    expect(
      computePostPrependDriftAdjustment({
        expectedAnchorTop: 200,
        actualAnchorTop: 20,
        currentScrollTop: 50,
      }),
    ).toBe(0);
  });
});
