import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachMomentumBrakeClickGuard,
  CLICK_SUPPRESS_TTL_MS,
  createMomentumBrakeClickGuard,
  MOMENTUM_WINDOW_MS,
  TOUCH_SCROLL_DELTA_PX,
  TRAILING_SCROLL_GRACE_MS,
} from '../momentumBrakeClickGuard';

function createFakeTarget() {
  const listeners = new Map<string, Set<{ fn: EventListener; capture: boolean }>>();
  return {
    addEventListener(
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const handler = typeof fn === 'function' ? fn : fn.handleEvent.bind(fn);
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add({ fn: handler, capture });
      listenerRecords.push({ type, handler, capture });
    },
    removeEventListener(
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | EventListenerOptions,
    ) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const handler = typeof fn === 'function' ? fn : fn.handleEvent.bind(fn);
      const set = listeners.get(type);
      if (!set) return;
      for (const entry of set) {
        if (entry.capture === capture && (entry.fn === handler || entry.fn === fn)) {
          set.delete(entry);
        }
      }
    },
    dispatch(type: string, event: Event) {
      const set = listeners.get(type);
      if (!set) return;
      for (const entry of set) {
        entry.fn(event);
      }
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

const listenerRecords: Array<{ type: string; handler: EventListener; capture: boolean }> = [];

afterEach(() => {
  listenerRecords.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createMomentumBrakeClickGuard', () => {
  it('suppresses the stray click from braking a fling and allows the immediate next tap', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    // Initial fling gesture
    guard.onTouchStart(1, 0, 0);
    guard.onScroll(40, 16);
    guard.onTouchEndOrCancel(0, 80, 50);

    // Momentum scroll events after release
    guard.onScroll(120, 66);
    guard.onScroll(170, 82);

    // Brake tap while momentum is active
    guard.onTouchStart(1, 200, 120);
    guard.onTouchEndOrCancel(0, 200, 180);
    expect(guard.onClickCapture(200)).toBe(true);

    // Follow-up deliberate tap succeeds immediately
    guard.onTouchStart(1, 200, 190);
    guard.onTouchEndOrCancel(0, 200, 230);
    expect(guard.onClickCapture(200)).toBe(false);

    guard.dispose();
  });

  it('keeps suppressing the stray click when a brake tap is held longer than the TTL', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    guard.onTouchStart(1, 0, 0);
    guard.onTouchEndOrCancel(0, 50, 40);
    guard.onScroll(110, 60);

    // Brake tap held for 600ms (> CLICK_SUPPRESS_TTL_MS)
    guard.onTouchStart(1, 140, 90);
    vi.advanceTimersByTime(600);
    guard.onTouchEndOrCancel(0, 140, 690);
    expect(guard.onClickCapture(140)).toBe(true);

    guard.dispose();
  });

  it('clears suppression after TTL when browser natively swallows the brake click', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    guard.onTouchStart(1, 0, 0);
    guard.onTouchEndOrCancel(0, 60, 40);
    guard.onScroll(120, 60);

    guard.onTouchStart(1, 150, 90);
    guard.onTouchEndOrCancel(0, 150, 130);

    // Next tap right away still works even without an intervening click
    guard.onTouchStart(1, 150, 160);
    guard.onTouchEndOrCancel(0, 150, 200);
    expect(guard.onClickCapture(150)).toBe(false);

    // Also verify TTL clears unconsumed suppression for a later non-touch click
    guard.onTouchStart(1, 150, 220);
    guard.onTouchEndOrCancel(0, 210, 260);
    guard.onScroll(260, 280);
    guard.onTouchStart(1, 290, 310);
    guard.onTouchEndOrCancel(0, 290, 350);
    vi.advanceTimersByTime(CLICK_SUPPRESS_TTL_MS);
    expect(guard.onClickCapture(290)).toBe(false);

    guard.dispose();
  });

  it('clears active momentum on scrollend without disarming a pending brake suppression', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    // Case 1: scrollend settles momentum before next tap -> tap allowed
    guard.onTouchStart(1, 0, 0);
    guard.onTouchEndOrCancel(0, 60, 40);
    guard.onScroll(100, 60);
    guard.onScrollEnd();

    guard.onTouchStart(1, 100, 70);
    guard.onTouchEndOrCancel(0, 100, 110);
    expect(guard.onClickCapture(100)).toBe(false);

    // Case 2: scrollend fires after brake touchstart before click -> click still suppressed
    guard.onTouchStart(1, 100, 200);
    guard.onTouchEndOrCancel(0, 160, 240);
    guard.onScroll(220, 260);

    guard.onTouchStart(1, 250, 290);
    guard.onScrollEnd();
    guard.onTouchEndOrCancel(0, 250, 320);
    expect(guard.onClickCapture(250)).toBe(true);

    guard.dispose();
  });

  it('allows an immediate tap after a slow drag-to-stop with tiny trailing scroll', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    guard.onTouchStart(1, 0, 0);
    guard.onScroll(3, 100);
    guard.onTouchEndOrCancel(0, 3, 200);
    // 1px trailing scroll within TRAILING_SCROLL_GRACE_MS does not count as momentum
    guard.onScroll(4, 200 + TRAILING_SCROLL_GRACE_MS);

    guard.onTouchStart(1, 4, 250);
    guard.onTouchEndOrCancel(0, 4, 290);
    expect(guard.onClickCapture(4)).toBe(false);

    guard.dispose();
  });

  it('treats Android-style touchcancel followed by fling as momentum and suppresses the brake click', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    guard.onTouchStart(1, 0, 0);
    guard.onTouchEndOrCancel(0, 50, 30); // touchcancel
    guard.onScroll(110, 46);
    guard.onScroll(170, 62);

    guard.onTouchStart(1, 200, 90);
    guard.onTouchEndOrCancel(0, 200, 130);
    expect(guard.onClickCapture(200)).toBe(true);

    guard.dispose();
  });

  it('does not suppress taps after programmatic or layout-clamp scroll without a prior touch', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 300 });

    guard.onScroll(0, 100);
    guard.onScroll(0, 120);

    guard.onTouchStart(1, 0, 140);
    guard.onTouchEndOrCancel(0, 0, 180);
    expect(guard.onClickCapture(0)).toBe(false);

    // Scroll arriving after MOMENTUM_WINDOW_MS is also ignored
    guard.onTouchStart(1, 0, 200);
    guard.onTouchEndOrCancel(0, 0, 220);
    guard.onScroll(120, 220 + MOMENTUM_WINDOW_MS + 1);
    guard.onTouchStart(1, 120, 220 + MOMENTUM_WINDOW_MS + 20);
    guard.onTouchEndOrCancel(0, 120, 220 + MOMENTUM_WINDOW_MS + 60);
    expect(guard.onClickCapture(120)).toBe(false);

    guard.dispose();
  });

  it('suppresses stray click when vertical scroll delta reaches threshold during touch and cleans up via TTL', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 10 });

    guard.onTouchStart(1, 10, 0);
    guard.onTouchEndOrCancel(0, 10 + TOUCH_SCROLL_DELTA_PX, 60);
    expect(guard.onClickCapture(10 + TOUCH_SCROLL_DELTA_PX)).toBe(true);

    // If click never arrives, TTL clears stale state so later non-touch click works
    guard.onTouchStart(1, 20, 100);
    guard.onTouchEndOrCancel(0, 20 + TOUCH_SCROLL_DELTA_PX, 150);
    vi.advanceTimersByTime(CLICK_SUPPRESS_TTL_MS);
    expect(guard.onClickCapture(20 + TOUCH_SCROLL_DELTA_PX)).toBe(false);

    guard.dispose();
  });

  it('ignores touchend events that started outside the guarded container', () => {
    vi.useFakeTimers();
    const guard = createMomentumBrakeClickGuard({ initialScrollTop: 0 });

    guard.onTouchEndOrCancel(0, 0, 10);
    // Subsequent programmatic scroll must not be mistaken for post-release momentum
    guard.onScroll(120, 30);

    guard.onTouchStart(1, 120, 50);
    guard.onTouchEndOrCancel(0, 120, 90);
    expect(guard.onClickCapture(120)).toBe(false);

    guard.dispose();
  });
});

describe('attachMomentumBrakeClickGuard', () => {
  it('wires listeners on el and window, blocks brake click, and cleans up on dispose', () => {
    vi.useFakeTimers();
    let clock = 0;
    vi.stubGlobal('performance', { now: () => clock });
    const fakeWindow = createFakeTarget();
    vi.stubGlobal('window', fakeWindow);

    const fakeElTarget = createFakeTarget();
    const fakeEl = Object.assign(fakeElTarget, { scrollTop: 0 });
    const cleanup = attachMomentumBrakeClickGuard(fakeEl as unknown as HTMLElement);

    expect(fakeElTarget.listenerCount('scroll')).toBe(1);
    expect(fakeElTarget.listenerCount('scrollend')).toBe(1);
    expect(fakeElTarget.listenerCount('touchstart')).toBe(1);
    expect(fakeElTarget.listenerCount('click')).toBe(1);
    expect(fakeWindow.listenerCount('touchend')).toBe(1);
    expect(fakeWindow.listenerCount('touchcancel')).toBe(1);

    // Simulate fling -> momentum -> brake tap -> stray click
    clock = 0;
    fakeElTarget.dispatch('touchstart', { touches: [{}] } as unknown as Event);
    fakeEl.scrollTop = 60;
    clock = 40;
    fakeWindow.dispatch('touchend', { touches: [] } as unknown as Event);
    fakeEl.scrollTop = 140;
    clock = 60;
    fakeElTarget.dispatch('scroll', {} as Event);

    clock = 90;
    fakeElTarget.dispatch('touchstart', { touches: [{}] } as unknown as Event);
    clock = 120;
    fakeWindow.dispatch('touchend', { touches: [] } as unknown as Event);

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    fakeElTarget.dispatch('click', { preventDefault, stopPropagation } as unknown as Event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);

    // Follow-up deliberate click passes through
    clock = 140;
    fakeElTarget.dispatch('touchstart', { touches: [{}] } as unknown as Event);
    clock = 180;
    fakeWindow.dispatch('touchend', { touches: [] } as unknown as Event);
    const preventDefault2 = vi.fn();
    const stopPropagation2 = vi.fn();
    fakeElTarget.dispatch('click', {
      preventDefault: preventDefault2,
      stopPropagation: stopPropagation2,
    } as unknown as Event);
    expect(preventDefault2).not.toHaveBeenCalled();
    expect(stopPropagation2).not.toHaveBeenCalled();

    cleanup();
    expect(fakeElTarget.listenerCount('scroll')).toBe(0);
    expect(fakeElTarget.listenerCount('scrollend')).toBe(0);
    expect(fakeElTarget.listenerCount('touchstart')).toBe(0);
    expect(fakeElTarget.listenerCount('click')).toBe(0);
    expect(fakeWindow.listenerCount('touchend')).toBe(0);
    expect(fakeWindow.listenerCount('touchcancel')).toBe(0);
  });
});
