import { useEffect, type RefObject } from 'react';

export const MOMENTUM_WINDOW_MS = 140;
export const TRAILING_SCROLL_GRACE_MS = 32;
export const TOUCH_SCROLL_DELTA_PX = 4;
export const CLICK_SUPPRESS_TTL_MS = 400;

export interface MomentumBrakeClickGuardOptions {
  readonly initialScrollTop?: number;
  readonly setTimeout?: typeof globalThis.setTimeout;
  readonly clearTimeout?: typeof globalThis.clearTimeout;
}

export interface MomentumBrakeClickGuard {
  readonly onScroll: (scrollTop: number, now: number) => void;
  readonly onScrollEnd: () => void;
  readonly onTouchStart: (touchCount: number, scrollTop: number, now: number) => void;
  readonly onTouchEndOrCancel: (
    remainingTouchCount: number,
    scrollTop: number,
    now: number,
  ) => void;
  readonly onClickCapture: (scrollTop: number) => boolean;
  readonly dispose: () => void;
}

/**
 * Tracks touch-initiated momentum scrolling on an overflow container so a tap
 * used to brake an active fling suppresses its stray synthetic `click` without
 * delaying subsequent deliberate taps.
 */
export function createMomentumBrakeClickGuard(
  options: MomentumBrakeClickGuardOptions = {},
): MomentumBrakeClickGuard {
  const scheduleTimeout = (cb: () => void, ms: number): ReturnType<typeof globalThis.setTimeout> =>
    options.setTimeout ? options.setTimeout(cb, ms) : globalThis.setTimeout(cb, ms);
  const cancelTimeout = (id: ReturnType<typeof globalThis.setTimeout>) => {
    if (options.clearTimeout) {
      options.clearTimeout(id);
    } else {
      globalThis.clearTimeout(id);
    }
  };

  let activeTouches = 0;
  let awaitingMomentum = false;
  let inMomentum = false;
  let lastTouchEndAt = -Infinity;
  let lastMomentumScrollAt = -Infinity;
  let lastScrollTop = options.initialScrollTop ?? 0;
  let postReleaseDelta = 0;
  let touchStartScrollTop: number | null = null;
  let suppressNextClick = false;
  let suppressTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  const clearSuppressTimer = () => {
    if (suppressTimer !== null) {
      cancelTimeout(suppressTimer);
      suppressTimer = null;
    }
  };

  const resetMomentum = () => {
    awaitingMomentum = false;
    inMomentum = false;
    lastMomentumScrollAt = -Infinity;
    postReleaseDelta = 0;
  };

  return {
    onScroll(scrollTop, now) {
      const delta = Math.abs(scrollTop - lastScrollTop);
      lastScrollTop = scrollTop;
      if (delta === 0 || activeTouches > 0 || !awaitingMomentum) return;

      const refTime = inMomentum ? lastMomentumScrollAt : lastTouchEndAt;
      if (now - refTime > MOMENTUM_WINDOW_MS) {
        awaitingMomentum = false;
        inMomentum = false;
        return;
      }

      postReleaseDelta += delta;
      if (inMomentum || postReleaseDelta >= 2 || now - lastTouchEndAt > TRAILING_SCROLL_GRACE_MS) {
        inMomentum = true;
        lastMomentumScrollAt = now;
      }
    },

    onScrollEnd() {
      // Braking a fling can emit `scrollend` before the stray `click`, so keep `suppressNextClick`.
      resetMomentum();
    },

    onTouchStart(touchCount, scrollTop, now) {
      const wasIdle = activeTouches === 0;
      activeTouches = Math.max(1, touchCount);
      lastScrollTop = scrollTop;
      if (!wasIdle) return;

      clearSuppressTimer();
      suppressNextClick = false;

      const brakingMomentum = inMomentum && now - lastMomentumScrollAt <= MOMENTUM_WINDOW_MS;
      resetMomentum();
      touchStartScrollTop = scrollTop;
      if (brakingMomentum) {
        suppressNextClick = true;
      }
    },

    onTouchEndOrCancel(remainingTouchCount, scrollTop, now) {
      if (activeTouches === 0) return;
      activeTouches = Math.max(0, remainingTouchCount);
      lastScrollTop = scrollTop;
      if (activeTouches > 0) return;

      lastTouchEndAt = now;
      postReleaseDelta = 0;
      awaitingMomentum = true;

      if (
        touchStartScrollTop !== null &&
        Math.abs(scrollTop - touchStartScrollTop) >= TOUCH_SCROLL_DELTA_PX
      ) {
        suppressNextClick = true;
      }

      if (suppressNextClick || touchStartScrollTop !== null) {
        clearSuppressTimer();
        suppressTimer = scheduleTimeout(() => {
          suppressTimer = null;
          suppressNextClick = false;
          touchStartScrollTop = null;
        }, CLICK_SUPPRESS_TTL_MS);
      }
    },

    onClickCapture(scrollTop) {
      const scrolledDuringTouch =
        touchStartScrollTop !== null &&
        Math.abs(scrollTop - touchStartScrollTop) >= TOUCH_SCROLL_DELTA_PX;
      const shouldSuppress = suppressNextClick || scrolledDuringTouch;
      clearSuppressTimer();
      suppressNextClick = false;
      touchStartScrollTop = null;
      return shouldSuppress;
    },

    dispose() {
      clearSuppressTimer();
    },
  };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function attachMomentumBrakeClickGuard(el: HTMLElement): () => void {
  const guard = createMomentumBrakeClickGuard({ initialScrollTop: el.scrollTop });

  const handleScroll = () => {
    guard.onScroll(el.scrollTop, nowMs());
  };
  const handleScrollEnd = () => {
    guard.onScrollEnd();
  };
  const handleTouchStart = (e: TouchEvent) => {
    guard.onTouchStart(e.touches.length, el.scrollTop, nowMs());
  };
  const handleTouchEndOrCancel = (e: TouchEvent) => {
    guard.onTouchEndOrCancel(e.touches.length, el.scrollTop, nowMs());
  };
  const handleClickCapture = (e: MouseEvent) => {
    if (guard.onClickCapture(el.scrollTop)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  el.addEventListener('scroll', handleScroll, { passive: true });
  el.addEventListener('scrollend', handleScrollEnd, { passive: true });
  el.addEventListener('touchstart', handleTouchStart, { capture: true, passive: true });
  el.addEventListener('click', handleClickCapture, { capture: true });
  window.addEventListener('touchend', handleTouchEndOrCancel, { capture: true, passive: true });
  window.addEventListener('touchcancel', handleTouchEndOrCancel, { capture: true, passive: true });

  return () => {
    el.removeEventListener('scroll', handleScroll);
    el.removeEventListener('scrollend', handleScrollEnd);
    el.removeEventListener('touchstart', handleTouchStart, { capture: true });
    el.removeEventListener('click', handleClickCapture, { capture: true });
    window.removeEventListener('touchend', handleTouchEndOrCancel, { capture: true });
    window.removeEventListener('touchcancel', handleTouchEndOrCancel, { capture: true });
    guard.dispose();
  };
}

export function useMomentumBrakeClickGuard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return attachMomentumBrakeClickGuard(el);
  }, [ref]);
}
