import type { WebElementRect } from '../../domain/webAnnotation';
import type { AnnotatorHostCommand, AnnotatorPageEvent, PagePinDescriptor } from '../protocol';
import { matchesAnchorHint, type AnchorMatchHint } from './anchorMatch';
import type { OverlayViewHandle, PinRenderItem } from './overlayView';

export function toRect(r: DOMRect): WebElementRect {
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

export function isConnectedElement(el: Element | undefined): el is Element {
  if (!el) return false;
  return el.isConnected !== false;
}

function safeQuerySelector(doc: Document, selector: string): Element | null {
  try {
    return doc.querySelector(selector);
  } catch {
    return null;
  }
}

export interface PinTrackerDeps {
  readonly doc: Document;
  readonly win: Window;
  readonly overlay: OverlayViewHandle;
  readonly emit: (event: AnnotatorPageEvent) => void;
  readonly requestRaf: (cb: () => void) => number;
  readonly isDestroyed: () => boolean;
}

export interface PinTracker {
  resolveLiveElement(elementKey: string, selector?: string, hint?: AnchorMatchHint): Element | null;
  registerElementKey(el: Element): string;
  refreshOverlayPositions(pins: readonly PagePinDescriptor[], lockedKey: string | null): void;
  focusPin(
    command: Extract<AnnotatorHostCommand, { type: 'focus_pin' }>,
    pins: readonly PagePinDescriptor[],
    getPinsAndLocked: () => { pins: readonly PagePinDescriptor[]; lockedKey: string | null },
    onLock: (elementKey: string) => void,
  ): void;
  destroy(): void;
}

export function createPinTracker(deps: PinTrackerDeps): PinTracker {
  const { doc, win, overlay, emit, requestRaf, isDestroyed } = deps;

  let mutationObserver: MutationObserver | null = null;
  let mutationTimerId: number | null = null;
  let lastMatchedSig = '';
  let keySeq = 1;
  let lastPins: readonly PagePinDescriptor[] = [];
  let lastLockedKey: string | null = null;

  const liveElementsByKey = new Map<string, WeakRef<Element>>();
  const keyByLiveElement = new WeakMap<Element, string>();

  const resolveLiveElement = (
    elementKey: string,
    selector?: string,
    hint?: AnchorMatchHint,
  ): Element | null => {
    const ref = liveElementsByKey.get(elementKey);
    const deref = ref?.deref();
    if (isConnectedElement(deref)) return deref;
    if (selector) {
      const matched = safeQuerySelector(doc, selector);
      if (matched && matchesAnchorHint(matched, selector, hint)) {
        liveElementsByKey.set(elementKey, new WeakRef(matched));
        keyByLiveElement.set(matched, elementKey);
        return matched;
      }
    }
    return null;
  };

  const registerElementKey = (el: Element): string => {
    const existing = keyByLiveElement.get(el);
    if (existing) {
      liveElementsByKey.set(existing, new WeakRef(el));
      return existing;
    }
    const created = `el_${Date.now().toString(36)}_${keySeq++}`;
    keyByLiveElement.set(el, created);
    liveElementsByKey.set(created, new WeakRef(el));
    return created;
  };

  const stopMutationObserver = (): void => {
    if (mutationTimerId !== null) {
      win.clearTimeout(mutationTimerId);
      mutationTimerId = null;
    }
    mutationObserver?.disconnect();
    mutationObserver = null;
  };

  const syncMutationObserver = (hasUnmatchedPins: boolean): void => {
    if (
      !isDestroyed() &&
      hasUnmatchedPins &&
      typeof MutationObserver === 'function' &&
      doc.documentElement
    ) {
      if (mutationObserver) return;
      mutationObserver = new MutationObserver(() => {
        if (isDestroyed() || mutationTimerId !== null) return;
        mutationTimerId = win.setTimeout(() => {
          mutationTimerId = null;
          refreshOverlayPositions(lastPins, lastLockedKey);
        }, 120) as unknown as number;
      });
      mutationObserver.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open'],
      });
    } else if (mutationObserver) {
      stopMutationObserver();
    }
  };

  // Batch all DOM reads before all overlay writes in a single rAF to prevent layout thrashing.
  const refreshOverlayPositions = (
    pins: readonly PagePinDescriptor[],
    lockedKey: string | null,
  ): void => {
    lastPins = pins;
    lastLockedKey = lockedKey;
    if (isDestroyed()) return;

    const pinTargets = pins.map((descriptor) => ({
      descriptor,
      el: resolveLiveElement(descriptor.elementKey, descriptor.selector, {
        expectedTagName: descriptor.expectedTagName,
        expectedTextExcerpt: descriptor.expectedTextExcerpt,
      }),
    }));
    const lockedDescriptor = lockedKey ? pins.find((p) => p.elementKey === lockedKey) : undefined;
    const lockedEl = lockedKey
      ? resolveLiveElement(lockedKey, lockedDescriptor?.selector, {
          expectedTagName: lockedDescriptor?.expectedTagName,
          expectedTextExcerpt: lockedDescriptor?.expectedTextExcerpt,
        })
      : null;

    const pinItems: PinRenderItem[] = pinTargets.map(({ descriptor, el }) => ({
      descriptor,
      rect: el ? toRect(el.getBoundingClientRect()) : null,
    }));
    const lockedRect = lockedEl ? toRect(lockedEl.getBoundingClientRect()) : null;

    overlay.renderPins(pinItems);
    overlay.setLockedRect(lockedRect);

    const matchedKeys: string[] = [];
    let hasUnmatched = false;
    for (const item of pinItems) {
      if (item.rect && item.rect.width > 0 && item.rect.height > 0) {
        matchedKeys.push(item.descriptor.elementKey);
      } else {
        hasUnmatched = true;
      }
    }
    syncMutationObserver(pins.length > 0 && hasUnmatched);

    const nextSig = matchedKeys.join('\n');
    if (nextSig !== lastMatchedSig) {
      lastMatchedSig = nextSig;
      emit({ type: 'pins_match_state', matchedElementKeys: matchedKeys });
    }
  };

  const focusPin = (
    command: Extract<AnnotatorHostCommand, { type: 'focus_pin' }>,
    pins: readonly PagePinDescriptor[],
    getPinsAndLocked: () => { pins: readonly PagePinDescriptor[]; lockedKey: string | null },
    onLock: (elementKey: string) => void,
  ): void => {
    const desc = pins.find((p) => p.elementKey === command.elementKey);
    const hint: AnchorMatchHint = {
      expectedTagName: command.expectedTagName ?? desc?.expectedTagName,
      expectedTextExcerpt: command.expectedTextExcerpt ?? desc?.expectedTextExcerpt,
    };
    const el = resolveLiveElement(command.elementKey, command.selector ?? desc?.selector, hint);
    if (!el) return;
    onLock(command.elementKey);
    if (typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    }
    overlay.pulseRect(toRect(el.getBoundingClientRect()));
    requestRaf(() => {
      if (isDestroyed()) return;
      const state = getPinsAndLocked();
      refreshOverlayPositions(state.pins, state.lockedKey);
      const refreshed = resolveLiveElement(
        command.elementKey,
        command.selector ?? desc?.selector,
        hint,
      );
      overlay.pulseRect(refreshed ? toRect(refreshed.getBoundingClientRect()) : null);
    });
  };

  return {
    resolveLiveElement,
    registerElementKey,
    refreshOverlayPositions,
    focusPin,
    destroy: stopMutationObserver,
  };
}
