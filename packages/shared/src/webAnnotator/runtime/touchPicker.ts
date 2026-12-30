export const TOUCH_MOVE_CANCEL_PX = 8;
export const TOUCH_LONG_PRESS_MS = 280;
const SYNTHETIC_CLICK_SUPPRESS_MS = 450;

export interface TouchPickerCallbacks {
  readonly isIgnoredEvent: (ev: Event) => boolean;
  readonly onTouchTap: (x: number, y: number) => void;
  readonly onTouchScrubMove: (x: number, y: number) => void;
  readonly onTouchScrubEnd: (x: number, y: number) => void;
}

export interface TouchPickerHandle {
  attach(): void;
  detach(): void;
  consumeSuppressedClick(): boolean;
  isScrubbing(): boolean;
}

export function createTouchPicker(
  doc: Document,
  win: Window,
  callbacks: TouchPickerCallbacks,
): TouchPickerHandle {
  let attached = false;
  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let moved = false;
  let scrubbing = false;
  let longPressTimer: ReturnType<typeof win.setTimeout> | null = null;
  let suppressClickUntil = 0;
  let prevTouchAction: string | null = null;

  const clearLongPressTimer = (): void => {
    if (longPressTimer !== null) {
      win.clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  const restoreTouchAction = (): void => {
    if (prevTouchAction === null) return;
    const style = doc.documentElement?.style;
    if (style) {
      style.touchAction = prevTouchAction;
    }
    prevTouchAction = null;
  };

  const resetGesture = (): void => {
    clearLongPressTimer();
    restoreTouchAction();
    activePointerId = null;
    moved = false;
    scrubbing = false;
  };

  const armClickSuppress = (): void => {
    suppressClickUntil = Date.now() + SYNTHETIC_CLICK_SUPPRESS_MS;
  };

  const handlePointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'touch') return;
    if (callbacks.isIgnoredEvent(ev)) return;
    resetGesture();
    activePointerId = ev.pointerId;
    startX = ev.clientX;
    startY = ev.clientY;
    lastX = ev.clientX;
    lastY = ev.clientY;
    moved = false;
    scrubbing = false;

    longPressTimer = win.setTimeout(() => {
      longPressTimer = null;
      if (activePointerId === null || moved) return;
      scrubbing = true;
      const style = doc.documentElement?.style;
      if (style && prevTouchAction === null) {
        prevTouchAction = style.touchAction ?? '';
        style.touchAction = 'none';
      }
      callbacks.onTouchScrubMove(lastX, lastY);
    }, TOUCH_LONG_PRESS_MS);
  };

  const handlePointerMove = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'touch' || activePointerId === null || ev.pointerId !== activePointerId) {
      return;
    }
    lastX = ev.clientX;
    lastY = ev.clientY;
    if (scrubbing) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      callbacks.onTouchScrubMove(lastX, lastY);
      return;
    }
    if (!moved && Math.hypot(lastX - startX, lastY - startY) > TOUCH_MOVE_CANCEL_PX) {
      moved = true;
      clearLongPressTimer();
    }
  };

  const handleTouchMove = (ev: TouchEvent): void => {
    if (!scrubbing) return;
    ev.preventDefault();
  };

  const handlePointerUp = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'touch' || activePointerId === null || ev.pointerId !== activePointerId) {
      return;
    }
    const wasScrubbing = scrubbing;
    const wasMoved = moved;
    const x = ev.clientX;
    const y = ev.clientY;
    resetGesture();
    if (wasScrubbing) {
      armClickSuppress();
      callbacks.onTouchScrubEnd(x, y);
      return;
    }
    if (!wasMoved) {
      armClickSuppress();
      callbacks.onTouchTap(x, y);
    }
  };

  const handlePointerCancel = (ev: PointerEvent): void => {
    if (ev.pointerType !== 'touch' || activePointerId === null || ev.pointerId !== activePointerId) {
      return;
    }
    resetGesture();
  };

  return {
    attach() {
      if (attached) return;
      attached = true;
      doc.addEventListener('pointerdown', handlePointerDown, true);
      doc.addEventListener('pointermove', handlePointerMove, true);
      doc.addEventListener('pointerup', handlePointerUp, true);
      doc.addEventListener('pointercancel', handlePointerCancel, true);
      doc.addEventListener('touchmove', handleTouchMove, { capture: true, passive: false });
    },
    detach() {
      resetGesture();
      suppressClickUntil = 0;
      if (!attached) return;
      attached = false;
      doc.removeEventListener('pointerdown', handlePointerDown, true);
      doc.removeEventListener('pointermove', handlePointerMove, true);
      doc.removeEventListener('pointerup', handlePointerUp, true);
      doc.removeEventListener('pointercancel', handlePointerCancel, true);
      doc.removeEventListener('touchmove', handleTouchMove, true);
    },
    consumeSuppressedClick() {
      if (suppressClickUntil <= 0) return false;
      const active = Date.now() <= suppressClickUntil;
      suppressClickUntil = 0;
      return active;
    },
    isScrubbing() {
      return scrubbing;
    },
  };
}
