import type { WebElementRect } from '../../domain/webAnnotation';
import type { AnnotatorHostCommand, AnnotatorPageEvent, PagePinDescriptor } from '../protocol';
import { createOverlayView, type OverlayViewHandle } from './overlayView';
import { createPickSelectionManager } from './pickStack';
import { createPinTracker, isConnectedElement, toRect } from './pinTracker';
import { collectTargetStack } from './selector';
import { createTouchPicker } from './touchPicker';

const CYCLE_JITTER_PX = 6;
const WHEEL_STEP_DELTA = 24;

export interface PageAnnotatorController {
  handleCommand(command: AnnotatorHostCommand): void;
  destroy(): void;
}

export interface PageAnnotatorDeps {
  readonly doc: Document;
  readonly win: Window;
  readonly emit: (event: AnnotatorPageEvent) => void;
  readonly getIgnoredHosts?: () => readonly (Element | null | undefined)[];
  readonly createOverlay?: (
    doc: Document,
    win: Window,
    callbacks: {
      onPinHoverEnter: (elementKey: string, rect: WebElementRect) => void;
      onPinHoverLeave: (elementKey: string) => void;
      onPinClick: (elementKey: string, rect: WebElementRect) => void;
    },
  ) => OverlayViewHandle;
}

export function createPageAnnotatorController(deps: PageAnnotatorDeps): PageAnnotatorController {
  const { doc, win, emit } = deps;
  const overlayFactory = deps.createOverlay ?? createOverlayView;

  const overlay = overlayFactory(doc, win, {
    onPinHoverEnter: (elementKey, pinRect) =>
      emit({ type: 'pin_hover_enter', elementKey, pinRect }),
    onPinHoverLeave: (elementKey) => emit({ type: 'pin_hover_leave', elementKey }),
    onPinClick: (elementKey, pinRect) => emit({ type: 'pin_clicked', elementKey, pinRect }),
  });

  let annotateMode = false;
  let modeListenersAttached = false;
  let layoutListenersAttached = false;
  let resizeObserver: ResizeObserver | null = null;
  let destroyed = false;

  let pins: PagePinDescriptor[] = [];
  let lockedKey: string | null = null;
  let lastHoverEl: Element | null = null;
  let pendingPointer: { x: number; y: number } | null = null;
  let pendingDeep = false;
  let deepMode = false;
  let hoverStack: Element[] = [];
  let hoverIndex = 0;
  let cycleOrigin: { x: number; y: number } | null = null;
  let wheelAccum = 0;
  let moveRafId: number | null = null;
  let layoutRafId: number | null = null;

  const isMac = /mac/i.test(win.navigator?.platform ?? win.navigator?.userAgent ?? '');
  const isDeepEvent = (ev: { metaKey?: boolean; ctrlKey?: boolean }): boolean =>
    Boolean(isMac ? ev.metaKey : ev.ctrlKey);
  const isDeepKey = (key: string): boolean => (isMac ? key === 'Meta' : key === 'Control');
  const isWithinJitter = (a: { x: number; y: number }, b: { x: number; y: number }): boolean =>
    Math.hypot(a.x - b.x, a.y - b.y) <= CYCLE_JITTER_PX;

  const requestRaf = (cb: () => void): number => {
    if (typeof win.requestAnimationFrame === 'function') {
      return win.requestAnimationFrame(cb);
    }
    return win.setTimeout(cb, 16) as unknown as number;
  };

  const cancelRaf = (id: number): void => {
    if (typeof win.cancelAnimationFrame === 'function') {
      win.cancelAnimationFrame(id);
    } else {
      win.clearTimeout(id);
    }
  };

  const pinTracker = createPinTracker({
    doc,
    win,
    overlay,
    emit,
    requestRaf,
    isDestroyed: () => destroyed,
  });

  const refreshOverlayPositions = (): void => {
    pinTracker.refreshOverlayPositions(pins, lockedKey);
  };

  const scheduleLayoutRefresh = (): void => {
    if (destroyed || layoutRafId !== null) return;
    layoutRafId = requestRaf(() => {
      layoutRafId = null;
      refreshOverlayPositions();
      emit({ type: 'scroll_or_resize' });
    });
  };

  const isIgnoredHostNode = (node: unknown): boolean => {
    const hosts = deps.getIgnoredHosts?.();
    if (!hosts || hosts.length === 0 || !node) return false;
    for (const h of hosts) {
      if (!h) continue;
      if (node === h) return true;
      if (typeof Node !== 'undefined' && node instanceof Node && h.contains(node)) return true;
    }
    return false;
  };

  const isEventOnOwnPin = (ev: Event): boolean => {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    if (path.some((node) => overlay.isOwnPinTarget(node))) return true;
    return overlay.isOwnPinTarget(ev.target);
  };

  const isEventOnOwnUi = (ev: Event): boolean => {
    if (isEventOnOwnPin(ev)) return true;
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    if (path.some((node) => isIgnoredHostNode(node))) return true;
    return isIgnoredHostNode(ev.target);
  };

  const applyHoverElement = (hit: Element | null): void => {
    if (hit === lastHoverEl) return;
    lastHoverEl = hit;
    overlay.setHoverRect(hit ? toRect(hit.getBoundingClientRect()) : null);
  };

  const refreshHoverAt = (x: number, y: number, preserveIndex: boolean): void => {
    hoverStack = collectTargetStack(doc, x, y, overlay.host, {
      deep: deepMode,
      win,
      ignoredHosts: deps.getIgnoredHosts?.(),
    });
    if (!preserveIndex) {
      hoverIndex = 0;
      cycleOrigin = null;
    } else {
      hoverIndex = Math.min(hoverIndex, Math.max(0, hoverStack.length - 1));
    }
    applyHoverElement(hoverStack[hoverIndex] ?? null);
  };

  const stepLayer = (delta: 1 | -1): void => {
    if (!pendingPointer) return;
    if (hoverStack.length === 0 || (cycleOrigin && !isWithinJitter(pendingPointer, cycleOrigin))) {
      refreshHoverAt(pendingPointer.x, pendingPointer.y, false);
    }
    if (hoverStack.length === 0) return;
    hoverIndex = Math.min(hoverStack.length - 1, Math.max(0, hoverIndex + delta));
    cycleOrigin = { ...pendingPointer };
    applyHoverElement(hoverStack[hoverIndex] ?? null);
  };

  const handlePointerMove = (ev: PointerEvent): void => {
    if (!annotateMode || destroyed) return;
    if (isEventOnOwnUi(ev)) {
      lastHoverEl = null;
      hoverStack = [];
      hoverIndex = 0;
      cycleOrigin = null;
      overlay.setHoverRect(null);
      return;
    }
    pendingPointer = { x: ev.clientX, y: ev.clientY };
    pendingDeep = isDeepEvent(ev);
    if (moveRafId !== null) return;
    moveRafId = requestRaf(() => {
      moveRafId = null;
      if (!pendingPointer || !annotateMode || destroyed) return;
      const deepChanged = pendingDeep !== deepMode;
      deepMode = pendingDeep;
      const keepCycled =
        !deepChanged &&
        hoverIndex > 0 &&
        cycleOrigin !== null &&
        isWithinJitter(pendingPointer, cycleOrigin);
      if (keepCycled) return;
      refreshHoverAt(pendingPointer.x, pendingPointer.y, false);
    });
  };

  const handleWheel = (ev: WheelEvent): void => {
    if (!annotateMode || destroyed || !isDeepEvent(ev)) return;
    if (isEventOnOwnUi(ev)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    pendingPointer = { x: ev.clientX, y: ev.clientY };
    pendingDeep = true;
    if (!deepMode) {
      deepMode = true;
      wheelAccum = 0;
      refreshHoverAt(pendingPointer.x, pendingPointer.y, false);
    }
    const dy = ev.deltaY;
    if (dy === 0) return;
    if ((dy > 0 && wheelAccum < 0) || (dy < 0 && wheelAccum > 0)) {
      wheelAccum = 0;
    }
    wheelAccum += dy;
    if (Math.abs(wheelAccum) >= WHEEL_STEP_DELTA) {
      const step: 1 | -1 = wheelAccum < 0 ? 1 : -1;
      wheelAccum = 0;
      stepLayer(step);
    }
  };

  const pickSelection = createPickSelectionManager({
    doc,
    win,
    overlay,
    pinTracker,
    emit,
    getIgnoredHosts: deps.getIgnoredHosts,
    onLockedKeyChange: (key) => {
      lockedKey = key;
    },
    onClearHover: () => {
      lastHoverEl = null;
    },
  });

  const touchPicker = createTouchPicker(doc, win, {
    isIgnoredEvent: isEventOnOwnUi,
    onTouchTap: (x, y) => {
      if (!annotateMode || destroyed) return;
      deepMode = false;
      pendingDeep = false;
      pickSelection.pickAt(x, y, false);
    },
    onTouchScrubMove: (x, y) => {
      if (!annotateMode || destroyed) return;
      deepMode = true;
      pendingDeep = true;
      refreshHoverAt(x, y, false);
    },
    onTouchScrubEnd: (x, y) => {
      if (!annotateMode || destroyed) return;
      pickSelection.pickAt(x, y, true);
      deepMode = false;
      pendingDeep = false;
    },
  });

  const handlePointerDown = (ev: PointerEvent): void => {
    if (!annotateMode || destroyed || ev.pointerType === 'touch' || isEventOnOwnUi(ev)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };

  const handleClick = (ev: MouseEvent): void => {
    if (!annotateMode || destroyed || isEventOnOwnUi(ev)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (touchPicker.consumeSuppressedClick()) return;

    const clickDeep = isDeepEvent(ev);
    const cycledTarget =
      clickDeep === deepMode &&
      hoverIndex > 0 &&
      cycleOrigin !== null &&
      isWithinJitter({ x: ev.clientX, y: ev.clientY }, cycleOrigin) &&
      isConnectedElement(hoverStack[hoverIndex])
        ? hoverStack[hoverIndex]!
        : null;
    if (!cycledTarget) {
      deepMode = clickDeep;
      pendingDeep = clickDeep;
    }
    hoverIndex = 0;
    cycleOrigin = null;
    wheelAccum = 0;
    pickSelection.pickAt(ev.clientX, ev.clientY, clickDeep, cycledTarget);
  };

  const handleKeyDown = (ev: KeyboardEvent): void => {
    if (!annotateMode || destroyed) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      emit({ type: 'escape_pressed' });
      return;
    }
    if (isDeepKey(ev.key)) {
      if (!deepMode) {
        deepMode = true;
        pendingDeep = true;
        wheelAccum = 0;
        if (pendingPointer) refreshHoverAt(pendingPointer.x, pendingPointer.y, false);
      }
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      stepLayer(1);
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      stepLayer(-1);
    }
  };

  const exitDeepMode = (): void => {
    deepMode = false;
    pendingDeep = false;
    wheelAccum = 0;
    if (pendingPointer) refreshHoverAt(pendingPointer.x, pendingPointer.y, false);
  };

  const handleKeyUp = (ev: KeyboardEvent): void => {
    if (!annotateMode || destroyed) return;
    if (isDeepKey(ev.key) && deepMode) exitDeepMode();
  };

  const handleWindowBlur = (): void => {
    if (!annotateMode || destroyed || !deepMode) return;
    exitDeepMode();
  };

  const syncModeListeners = (): void => {
    if (annotateMode && !modeListenersAttached) {
      modeListenersAttached = true;
      doc.addEventListener('pointermove', handlePointerMove, true);
      doc.addEventListener('pointerdown', handlePointerDown, true);
      doc.addEventListener('click', handleClick, true);
      doc.addEventListener('wheel', handleWheel, { capture: true, passive: false });
      win.addEventListener('keydown', handleKeyDown, true);
      win.addEventListener('keyup', handleKeyUp, true);
      win.addEventListener('blur', handleWindowBlur);
      touchPicker.attach();
    } else if (!annotateMode && modeListenersAttached) {
      modeListenersAttached = false;
      touchPicker.detach();
      doc.removeEventListener('pointermove', handlePointerMove, true);
      doc.removeEventListener('pointerdown', handlePointerDown, true);
      doc.removeEventListener('click', handleClick, true);
      doc.removeEventListener('wheel', handleWheel, true);
      win.removeEventListener('keydown', handleKeyDown, true);
      win.removeEventListener('keyup', handleKeyUp, true);
      win.removeEventListener('blur', handleWindowBlur);
      lastHoverEl = null;
      pendingPointer = null;
      pendingDeep = false;
      deepMode = false;
      hoverStack = [];
      hoverIndex = 0;
      cycleOrigin = null;
      wheelAccum = 0;
      pickSelection.clear();
      overlay.setHoverRect(null);
    }
  };

  const syncLayoutListeners = (): void => {
    const needed = annotateMode || pins.length > 0 || lockedKey !== null;
    if (needed && !layoutListenersAttached) {
      layoutListenersAttached = true;
      win.addEventListener('scroll', scheduleLayoutRefresh, { passive: true });
      doc.addEventListener('scroll', scheduleLayoutRefresh, { capture: true, passive: true });
      win.addEventListener('resize', scheduleLayoutRefresh, { passive: true });
      if (typeof ResizeObserver === 'function' && doc.documentElement) {
        resizeObserver = new ResizeObserver(scheduleLayoutRefresh);
        resizeObserver.observe(doc.documentElement);
      }
    } else if (!needed && layoutListenersAttached) {
      layoutListenersAttached = false;
      win.removeEventListener('scroll', scheduleLayoutRefresh);
      doc.removeEventListener('scroll', scheduleLayoutRefresh, true);
      win.removeEventListener('resize', scheduleLayoutRefresh);
      resizeObserver?.disconnect();
      resizeObserver = null;
    }
  };

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    annotateMode = false;
    pins = [];
    lockedKey = null;
    if (moveRafId !== null) {
      cancelRaf(moveRafId);
      moveRafId = null;
    }
    if (layoutRafId !== null) {
      cancelRaf(layoutRafId);
      layoutRafId = null;
    }
    syncModeListeners();
    syncLayoutListeners();
    pinTracker.destroy();
    overlay.destroy();
  };

  const handleCommand = (command: AnnotatorHostCommand): void => {
    if (destroyed) return;
    switch (command.type) {
      case 'set_mode':
        annotateMode = command.enabled;
        overlay.setCursorActive(command.enabled);
        syncModeListeners();
        syncLayoutListeners();
        if (command.enabled) refreshOverlayPositions();
        return;
      case 'sync_pins':
        pins = [...command.pins];
        syncLayoutListeners();
        refreshOverlayPositions();
        return;
      case 'set_locked':
        lockedKey = command.elementKey;
        if (!command.elementKey) pickSelection.clear();
        syncLayoutListeners();
        refreshOverlayPositions();
        return;
      case 'step_pick_layer':
        pickSelection.stepLayer(command.delta);
        return;
      case 'select_pick_layer':
        pickSelection.selectLayer(command.index);
        return;
      case 'focus_pin':
        pinTracker.focusPin(
          command,
          pins,
          () => ({ pins, lockedKey }),
          (key) => {
            lockedKey = key;
            syncLayoutListeners();
          },
        );
        return;
      case 'set_theme':
        overlay.setTheme(command.colors);
        return;
      case 'prepare_capture': {
        const desc = pins.find((p) => p.elementKey === command.elementKey);
        const el = pinTracker.resolveLiveElement(command.elementKey, desc?.selector, {
          expectedTagName: desc?.expectedTagName,
          expectedTextExcerpt: desc?.expectedTextExcerpt,
        });
        const rect = el ? toRect(el.getBoundingClientRect()) : { x: 0, y: 0, width: 0, height: 0 };
        overlay.setCaptureMode(true, rect);
        requestRaf(() => {
          if (destroyed) return;
          emit({ type: 'capture_ready', elementKey: command.elementKey, rect });
        });
        return;
      }
      case 'finish_capture':
        overlay.setCaptureMode(false, null);
        refreshOverlayPositions();
        return;
      case 'destroy':
        destroy();
        return;
    }
  };

  return { handleCommand, destroy };
}
