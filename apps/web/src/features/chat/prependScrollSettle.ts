export const TOUCH_SCROLL_SETTLE_MS = 140;
export const TOUCH_OVERSCROLL_RECHECK_MS = 80;
export const MAX_OVERSCROLL_RECHECKS = 25;

export interface TouchScrollSettleGateOptions {
  readonly getScrollTop: () => number;
  readonly onSettled: () => void;
  readonly settleMs?: number;
  readonly overscrollRecheckMs?: number;
  readonly maxOverscrollRechecks?: number;
  readonly setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface TouchScrollSettleGate {
  readonly isTouchActive: () => boolean;
  readonly isBlockingAutoLoad: (scrollTop: number) => boolean;
  readonly onTouchStart: () => void;
  readonly onTouchEnd: (remainingTouches: number) => void;
  readonly onTouchCancel: (remainingTouches?: number) => void;
  readonly onScroll: (scrollTop: number) => void;
  readonly onScrollEnd: (scrollTop: number) => void;
  readonly onWheel: () => void;
  readonly reset: () => void;
  readonly dispose: () => void;
}

/**
 * Defers upward history auto-loading while touch drag, momentum scrolling, or iOS
 * rubber-band overscroll (`scrollTop < 0`) is active so JS `scrollTop` compensation
 * runs only after the compositor settles. Desktop wheel scrolling is never gated.
 */
export function createTouchScrollSettleGate(
  options: TouchScrollSettleGateOptions,
): TouchScrollSettleGate {
  const settleMs = options.settleMs ?? TOUCH_SCROLL_SETTLE_MS;
  const overscrollRecheckMs = options.overscrollRecheckMs ?? TOUCH_OVERSCROLL_RECHECK_MS;
  const maxOverscrollRechecks = options.maxOverscrollRechecks ?? MAX_OVERSCROLL_RECHECKS;
  const setTimer = options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((id) => globalThis.clearTimeout(id));

  let touchActive = false;
  let touchScrollPending = false;
  let deferredByOverscroll = false;
  let overscrollRetries = 0;
  let overscrollCapExhausted = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const clearPendingTimer = () => {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  };

  const handleTimer = () => {
    timerId = null;
    if (touchActive) return;
    const scrollTop = options.getScrollTop();
    if (scrollTop < 0 && overscrollRetries < maxOverscrollRechecks) {
      overscrollRetries += 1;
      timerId = setTimer(handleTimer, overscrollRecheckMs);
      return;
    }
    const hitCap = scrollTop < 0;
    touchScrollPending = false;
    deferredByOverscroll = false;
    overscrollRetries = 0;
    overscrollCapExhausted = hitCap;
    options.onSettled();
  };

  const armTimer = (ms: number) => {
    clearPendingTimer();
    timerId = setTimer(handleTimer, ms);
  };

  const resetState = () => {
    clearPendingTimer();
    touchActive = false;
    touchScrollPending = false;
    deferredByOverscroll = false;
    overscrollRetries = 0;
    overscrollCapExhausted = false;
  };

  const onTouchEnd = (remainingTouches: number) => {
    if (!touchActive || remainingTouches > 0) return;
    touchActive = false;
    overscrollRetries = 0;
    if (touchScrollPending) {
      armTimer(settleMs);
    }
  };

  return {
    isTouchActive: () => touchActive,
    isBlockingAutoLoad: (scrollTop: number) => {
      if (touchActive || touchScrollPending) return true;
      if (scrollTop < 0) {
        if (overscrollCapExhausted) return false;
        deferredByOverscroll = true;
        if (timerId === null) {
          armTimer(overscrollRecheckMs);
        }
        return true;
      }
      overscrollCapExhausted = false;
      return false;
    },
    onTouchStart: () => {
      touchActive = true;
      touchScrollPending = true;
      overscrollRetries = 0;
      overscrollCapExhausted = false;
      clearPendingTimer();
    },
    onTouchEnd,
    onTouchCancel: (remainingTouches = 0) => {
      onTouchEnd(remainingTouches);
    },
    onScroll: (scrollTop: number) => {
      if (scrollTop >= 0) {
        overscrollCapExhausted = false;
      }
      if (touchScrollPending) {
        if (!touchActive) {
          overscrollRetries = 0;
          armTimer(settleMs);
        }
        return;
      }
      if (deferredByOverscroll && scrollTop >= 0) {
        deferredByOverscroll = false;
        overscrollRetries = 0;
        clearPendingTimer();
        options.onSettled();
      }
    },
    onScrollEnd: (scrollTop: number) => {
      if (touchActive) return;
      if (scrollTop < 0) {
        if (overscrollCapExhausted) return;
        deferredByOverscroll = true;
        if (timerId === null) {
          armTimer(overscrollRecheckMs);
        }
        return;
      }
      overscrollCapExhausted = false;
      if (touchScrollPending || deferredByOverscroll) {
        touchScrollPending = false;
        deferredByOverscroll = false;
        overscrollRetries = 0;
        clearPendingTimer();
        options.onSettled();
      }
    },
    onWheel: () => {
      if (touchActive) return;
      if (touchScrollPending) {
        touchScrollPending = false;
        overscrollRetries = 0;
        clearPendingTimer();
        if (options.getScrollTop() >= 0) {
          deferredByOverscroll = false;
          overscrollCapExhausted = false;
          options.onSettled();
        } else if (!overscrollCapExhausted) {
          deferredByOverscroll = true;
          armTimer(overscrollRecheckMs);
        }
      }
    },
    reset: resetState,
    dispose: resetState,
  };
}

/**
 * Computes a one-frame corrective `scrollTop` if a browser compositor overrode our
 * synchronous prepend adjustment between layout and the next animation frame.
 */
export function computePostPrependDriftAdjustment(input: {
  readonly expectedAnchorTop: number | null;
  readonly actualAnchorTop: number | null;
  readonly currentScrollTop: number;
  readonly driftThresholdPx?: number;
}): number | null {
  if (input.expectedAnchorTop === null || input.actualAnchorTop === null) return null;
  const delta = input.actualAnchorTop - input.expectedAnchorTop;
  const threshold = input.driftThresholdPx ?? 1;
  return Math.abs(delta) > threshold ? Math.max(0, input.currentScrollTop + delta) : null;
}
