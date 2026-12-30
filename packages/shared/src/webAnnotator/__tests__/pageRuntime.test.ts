import { describe, expect, it, vi } from 'vitest';
import { WEB_ANNOTATOR_RUNTIME_SCRIPT } from '../annotatorBundle';
import type { AnnotatorPageEvent } from '../protocol';
import type { OverlayViewHandle, PinRenderItem } from '../runtime/overlayView';
import { createPageAnnotatorController } from '../runtime/pageRuntime';

function makeRect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function createFakeEnv(opts?: {
  platform?: string;
  stackByMode?: { normal: Element[]; deep?: Element[] };
  rootBody?: Element;
}) {
  const docListeners = new Map<string, Set<EventListener>>();
  const winListeners = new Map<string, Set<EventListener>>();
  const add = (map: Map<string, Set<EventListener>>, type: string, fn: EventListener) => {
    let set = map.get(type);
    if (!set) {
      set = new Set();
      map.set(type, set);
    }
    set.add(fn);
  };
  const remove = (map: Map<string, Set<EventListener>>, type: string, fn: EventListener) => {
    map.get(type)?.delete(fn);
  };

  const buttonEl = {
    tagName: 'BUTTON',
    id: 'cta',
    isConnected: true,
    textContent: 'Click me',
    innerText: 'Click me',
    parentElement: null,
    previousElementSibling: null,
    children: [],
    style: {},
    getAttribute: (name: string) => (name === 'id' ? 'cta' : null),
    getBoundingClientRect: () => makeRect(50, 80, 120, 40),
  } as unknown as Element;

  const doc = {
    title: 'Demo Page',
    body: opts?.rootBody ?? null,
    documentElement: { style: {} },
    addEventListener: (t: string, fn: EventListener) => add(docListeners, t, fn),
    removeEventListener: (t: string, fn: EventListener) => remove(docListeners, t, fn),
    elementsFromPoint: () => opts?.stackByMode?.normal ?? [buttonEl],
    querySelector: (sel: string) => (sel === '#cta' ? buttonEl : null),
    querySelectorAll: (sel: string) => (sel === '#cta' ? [buttonEl] : []),
    getElementsByTagName: () => [],
  } as unknown as Document;

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    navigator: { platform: opts?.platform ?? 'MacIntel' },
    location: { href: 'http://localhost:3000/demo' },
    addEventListener: (t: string, fn: EventListener) => add(winListeners, t, fn),
    removeEventListener: (t: string, fn: EventListener) => remove(winListeners, t, fn),
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    cancelAnimationFrame: () => {},
    setTimeout,
    clearTimeout,
    getComputedStyle: () =>
      ({
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        overflowX: 'visible',
        overflowY: 'visible',
      }) as CSSStyleDeclaration,
  } as unknown as Window;

  const renderedPins: PinRenderItem[][] = [];
  const overlayHost = { tagName: 'DIV', parentElement: null } as unknown as Element;
  const cursorCalls: boolean[] = [];
  const hoverRects: unknown[] = [];
  const lockedRects: unknown[] = [];

  const overlay: OverlayViewHandle = {
    host: overlayHost,
    setTheme: vi.fn(),
    setCursorActive: (active) => cursorCalls.push(active),
    setHoverRect: (rect) => hoverRects.push(rect),
    setLockedRect: (rect) => lockedRects.push(rect),
    pulseRect: (rect) => lockedRects.push(rect),
    renderPins: (items) => renderedPins.push([...items]),
    setCaptureMode: vi.fn(),
    isOwnPinTarget: () => false,
    destroy: vi.fn(),
  };

  const events: AnnotatorPageEvent[] = [];
  const ignoredHosts: Element[] = [];
  const controller = createPageAnnotatorController({
    doc,
    win,
    emit: (ev) => events.push(ev),
    getIgnoredHosts: () => ignoredHosts,
    createOverlay: () => overlay,
  });

  return {
    controller,
    doc,
    buttonEl,
    ignoredHosts,
    docListeners,
    winListeners,
    renderedPins,
    cursorCalls,
    hoverRects,
    lockedRects,
    events,
    overlay,
    dispatchDoc(type: string, ev: Partial<Event> & Record<string, unknown>) {
      for (const fn of [...(docListeners.get(type) ?? [])]) fn(ev as Event);
    },
    dispatchWin(type: string, ev: Partial<Event> & Record<string, unknown>) {
      for (const fn of [...(winListeners.get(type) ?? [])]) fn(ev as Event);
    },
  };
}

function makeLayer(id: string, tagName: string, left: number, top: number, width: number, height: number): Element {
  return {
    tagName: tagName.toUpperCase(),
    id,
    isConnected: true,
    textContent: id,
    innerText: id,
    parentElement: null,
    previousElementSibling: null,
    children: [],
    getAttribute: (name: string) => (name === 'id' ? id : null),
    getBoundingClientRect: () => makeRect(left, top, width, height),
  } as unknown as Element;
}

describe('page annotator runtime controller', () => {
  it('reuses elementKey on repeated clicks, avoids mutating target styles, and detaches all listeners when idle', () => {
    const env = createFakeEnv();
    expect(env.docListeners.get('pointermove')?.size ?? 0).toBe(0);
    expect(env.docListeners.get('wheel')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('scroll')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('keyup')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('blur')?.size ?? 0).toBe(0);

    env.controller.handleCommand({ type: 'set_mode', enabled: true });
    expect(env.cursorCalls.at(-1)).toBe(true);
    expect(env.docListeners.get('click')?.size).toBe(1);
    expect(env.docListeners.get('wheel')?.size).toBe(1);
    expect(env.winListeners.get('keyup')?.size).toBe(1);
    expect(env.winListeners.get('blur')?.size).toBe(1);
    expect(env.winListeners.get('scroll')?.size).toBe(1);

    const preventDefault = vi.fn();
    const stopImmediatePropagation = vi.fn();
    env.dispatchDoc('click', {
      clientX: 70,
      clientY: 95,
      preventDefault,
      stopImmediatePropagation,
      composedPath: () => [env.buttonEl],
    });
    env.dispatchDoc('click', {
      clientX: 80,
      clientY: 100,
      preventDefault,
      stopImmediatePropagation,
      composedPath: () => [env.buttonEl],
    });

    const picks = env.events.filter((e) => e.type === 'element_picked');
    expect(picks).toHaveLength(2);
    expect(picks[0]!.anchor.elementKey).toBe(picks[1]!.anchor.elementKey);
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(stopImmediatePropagation).toHaveBeenCalledTimes(2);
    expect((env.buttonEl as unknown as { style: Record<string, unknown> }).style).toEqual({});

    env.dispatchWin('keydown', { key: 'Escape', preventDefault, stopImmediatePropagation });
    expect(env.events.some((e) => e.type === 'escape_pressed')).toBe(true);

    env.controller.handleCommand({
      type: 'sync_pins',
      pins: [
        {
          elementKey: picks[0]!.anchor.elementKey,
          selector: '#cta',
          count: 2,
          pinAnchorRatio: { rx: 0.25, ry: 0.5 },
        },
      ],
    });
    expect(env.renderedPins.at(-1)?.[0]?.descriptor.count).toBe(2);

    // Exiting mode while pins exist detaches mode listeners including wheel/keyup/blur
    env.controller.handleCommand({ type: 'set_mode', enabled: false });
    env.controller.handleCommand({ type: 'set_locked', elementKey: null });
    expect(env.cursorCalls.at(-1)).toBe(false);
    expect(env.docListeners.get('click')?.size ?? 0).toBe(0);
    expect(env.docListeners.get('wheel')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('keyup')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('blur')?.size ?? 0).toBe(0);
    expect(env.winListeners.get('scroll')?.size).toBe(1);

    // Clearing all pins returns to zero idle listeners
    env.controller.handleCommand({ type: 'sync_pins', pins: [] });
    expect(env.winListeners.get('scroll')?.size ?? 0).toBe(0);
  });

  it('supports Cmd deep penetration, wheel/arrow layer cycling, jitter preservation, and click selection', () => {
    const coverBtn = makeLayer('cover', 'button', 0, 0, 600, 900);
    const nav = makeLayer('footer-nav', 'nav', 100, 820, 240, 56);
    const tab = makeLayer('tab-2', 'a', 160, 826, 56, 44);
    const icon = makeLayer('tab-icon', 'svg', 176, 836, 24, 24);
    const body = makeLayer('body', 'body', 0, 0, 600, 900);
    (body as unknown as { children: Element[] }).children = [coverBtn, nav];
    (nav as unknown as { parentElement: Element | null; children: Element[] }).parentElement = body;
    (nav as unknown as { children: Element[] }).children = [tab];
    (tab as unknown as { parentElement: Element | null; children: Element[] }).parentElement = nav;
    (tab as unknown as { children: Element[] }).children = [icon];
    (icon as unknown as { parentElement: Element | null }).parentElement = tab;

    const env = createFakeEnv({
      platform: 'MacIntel',
      rootBody: body,
      stackByMode: { normal: [coverBtn, nav, tab, icon] },
    });
    env.controller.handleCommand({ type: 'set_mode', enabled: true });

    const pd = vi.fn();
    const sip = vi.fn();

    // Default hover hits cover overlay
    env.dispatchDoc('pointermove', { clientX: 185, clientY: 845, metaKey: false });
    expect(env.hoverRects.at(-1)).toEqual({ x: 0, y: 0, width: 600, height: 900 });

    // Holding Cmd switches immediately to deep mode (smallest-area-first: icon)
    env.dispatchWin('keydown', { key: 'Meta', preventDefault: pd, stopImmediatePropagation: sip });
    expect(env.hoverRects.at(-1)).toEqual({ x: 176, y: 836, width: 24, height: 24 });

    // Cmd + wheel scroll up accumulates past threshold and steps outward to tab link
    env.dispatchDoc('wheel', {
      clientX: 185,
      clientY: 845,
      deltaY: -12,
      metaKey: true,
      preventDefault: pd,
      stopImmediatePropagation: sip,
    });
    expect(env.hoverRects.at(-1)).toEqual({ x: 176, y: 836, width: 24, height: 24 });
    env.dispatchDoc('wheel', {
      clientX: 185,
      clientY: 845,
      deltaY: -16,
      metaKey: true,
      preventDefault: pd,
      stopImmediatePropagation: sip,
    });
    expect(env.hoverRects.at(-1)).toEqual({ x: 160, y: 826, width: 56, height: 44 });

    // Small pointer jitter (<= 6px) preserves cycled layer
    env.dispatchDoc('pointermove', { clientX: 188, clientY: 847, metaKey: true });
    expect(env.hoverRects.at(-1)).toEqual({ x: 160, y: 826, width: 56, height: 44 });

    // ArrowUp steps outward to nav; ArrowDown steps back inward to tab
    env.dispatchWin('keydown', { key: 'ArrowUp', preventDefault: pd, stopImmediatePropagation: sip });
    expect(env.hoverRects.at(-1)).toEqual({ x: 100, y: 820, width: 240, height: 56 });
    env.dispatchWin('keydown', { key: 'ArrowDown', preventDefault: pd, stopImmediatePropagation: sip });
    expect(env.hoverRects.at(-1)).toEqual({ x: 160, y: 826, width: 56, height: 44 });

    // Click within jitter picks the cycled tab link
    env.dispatchDoc('click', {
      clientX: 186,
      clientY: 846,
      metaKey: true,
      preventDefault: pd,
      stopImmediatePropagation: sip,
      composedPath: () => [coverBtn],
    });
    const picked = env.events.filter((e) => e.type === 'element_picked').at(-1);
    expect(picked?.anchor.tagName).toBe('a');
    expect(picked?.anchor.rect).toEqual({ x: 160, y: 826, width: 56, height: 44 });

    // Releasing Meta returns to normal stack on subsequent move (> 6px resets cycle)
    env.dispatchWin('keydown', { key: 'ArrowUp', preventDefault: pd, stopImmediatePropagation: sip });
    env.dispatchWin('keyup', { key: 'Meta' });
    expect(env.hoverRects.at(-1)).toEqual({ x: 0, y: 0, width: 600, height: 900 });
  });

  it('produces syntactically valid minified bundle script', () => {
    expect(WEB_ANNOTATOR_RUNTIME_SCRIPT.length).toBeGreaterThan(200);
    expect(() => new Function(WEB_ANNOTATOR_RUNTIME_SCRIPT)).not.toThrow();
  });

  it('activates MutationObserver only while pins are unmatched and emits pins_match_state', () => {
    vi.useFakeTimers();
    const origMO = globalThis.MutationObserver;
    let observeCount = 0;
    let disconnectCount = 0;
    let triggerMutation: () => void = () => {};
    class MockMO {
      constructor(fn: () => void) {
        triggerMutation = fn;
      }
      observe() {
        observeCount += 1;
      }
      disconnect() {
        disconnectCount += 1;
      }
    }
    Object.assign(globalThis, { MutationObserver: MockMO });
    try {
      const env = createFakeEnv();
      let hiddenPresent = false;
      const hiddenEl = {
        ...env.buttonEl,
        id: 'modal-btn',
        scrollIntoView: vi.fn(),
        getBoundingClientRect: () => ({ left: 20, top: 30, width: 100, height: 40 }),
      } as unknown as Element;
      (env.doc as unknown as { querySelector: (s: string) => Element | null }).querySelector = (s) =>
        s === '#modal-btn' && hiddenPresent ? hiddenEl : null;

      env.controller.handleCommand({
        type: 'sync_pins',
        pins: [{ elementKey: 'el_modal', selector: '#modal-btn', count: 1, pinAnchorRatio: { rx: 0.5, ry: 0.5 } }],
      });
      expect(observeCount).toBe(1);
      expect(disconnectCount).toBe(0);

      hiddenPresent = true;
      triggerMutation();
      vi.advanceTimersByTime(150);
      expect(disconnectCount).toBe(1);
      expect(env.events.some((e) => e.type === 'pins_match_state' && e.matchedElementKeys.includes('el_modal'))).toBe(true);

      env.controller.handleCommand({ type: 'focus_pin', elementKey: 'el_modal', selector: '#modal-btn' });
      expect((hiddenEl as unknown as { scrollIntoView: ReturnType<typeof vi.fn> }).scrollIntoView).toHaveBeenCalledTimes(1);
      env.controller.destroy();
    } finally {
      Object.assign(globalThis, { MutationObserver: origMO });
      vi.useRealTimers();
    }
  });

  it('does not intercept pointerdown, click, or hover on ignored host UI in annotate mode', () => {
    const env = createFakeEnv();
    const dockHost = { tagName: 'DIV', contains: () => false } as unknown as Element;
    env.ignoredHosts.push(dockHost);
    env.controller.handleCommand({ type: 'set_mode', enabled: true });

    const preventDefault = vi.fn();
    const stopImmediatePropagation = vi.fn();

    env.dispatchDoc('pointermove', {
      clientX: 10,
      clientY: 10,
      target: dockHost,
      composedPath: () => [dockHost],
    });
    expect(env.hoverRects.at(-1)).toBeNull();

    env.dispatchDoc('pointerdown', {
      clientX: 10,
      clientY: 10,
      target: dockHost,
      preventDefault,
      stopImmediatePropagation,
      composedPath: () => [dockHost],
    });
    env.dispatchDoc('click', {
      clientX: 10,
      clientY: 10,
      target: dockHost,
      preventDefault,
      stopImmediatePropagation,
      composedPath: () => [dockHost],
    });

    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopImmediatePropagation).not.toHaveBeenCalled();
    expect(env.events.filter((e) => e.type === 'element_picked')).toHaveLength(0);
    env.controller.destroy();
  });

  it('validates fragile :nth-of-type selectors against anchor hints during sync_pins to avoid wrong rebinding', () => {
    const env = createFakeEnv();
    const wrongReplacement = {
      ...env.buttonEl,
      tagName: 'TH',
      textContent: '嵌套 iframe',
      getBoundingClientRect: () => ({ left: 10, top: 10, width: 120, height: 32 }),
    } as unknown as Element;
    (env.doc as unknown as { querySelector: (s: string) => Element | null }).querySelector = (s) =>
      s === 'table > thead > tr > th:nth-of-type(3)' ? wrongReplacement : null;

    env.controller.handleCommand({
      type: 'sync_pins',
      pins: [
        {
          elementKey: 'el_th',
          selector: 'table > thead > tr > th:nth-of-type(3)',
          count: 1,
          pinAnchorRatio: { rx: 0.5, ry: 0.5 },
          expectedTagName: 'th',
          expectedTextExcerpt: '预期行为',
        },
      ],
    });
    expect(
      env.events.some(
        (e) => e.type === 'pins_match_state' && e.matchedElementKeys.includes('el_th'),
      ),
    ).toBe(false);
    expect(env.renderedPins.at(-1)?.[0]?.rect).toBeNull();
    env.controller.destroy();
  });
});
