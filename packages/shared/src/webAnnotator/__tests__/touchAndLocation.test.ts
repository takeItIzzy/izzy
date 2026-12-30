import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnnotatorPageEvent } from '../protocol';
import { createLocationWatcher } from '../runtime/locationWatcher';
import type { OverlayViewHandle } from '../runtime/overlayView';
import { createPageAnnotatorController } from '../runtime/pageRuntime';

function makeRect(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function makeLayer(
  id: string,
  tagName: string,
  left: number,
  top: number,
  width: number,
  height: number,
  children: Element[] = [],
): Element {
  const node = {
    tagName: tagName.toUpperCase(),
    id,
    isConnected: true,
    textContent: id,
    innerText: id,
    parentElement: null as Element | null,
    previousElementSibling: null,
    children,
    getAttribute: (name: string) => (name === 'id' ? id : null),
    getBoundingClientRect: () => makeRect(left, top, width, height),
  } as unknown as Element;
  for (const child of children) {
    (child as unknown as { parentElement: Element }).parentElement = node;
  }
  return node;
}

function createTouchEnv(opts: { normal: Element[]; rootBody: Element }) {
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

  const docElementStyle: Record<string, string> = { touchAction: 'auto' };
  const doc = {
    title: 'Touch Demo',
    body: opts.rootBody,
    documentElement: { style: docElementStyle },
    addEventListener: (t: string, fn: EventListener) => add(docListeners, t, fn),
    removeEventListener: (t: string, fn: EventListener) => remove(docListeners, t, fn),
    elementsFromPoint: () => opts.normal,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
  } as unknown as Document;

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    navigator: { platform: 'iPhone' },
    location: { href: 'https://d-tok.example.com/home' },
    addEventListener: (t: string, fn: EventListener) => add(winListeners, t, fn),
    removeEventListener: (t: string, fn: EventListener) => remove(winListeners, t, fn),
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    cancelAnimationFrame: () => {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    getComputedStyle: () =>
      ({
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        overflowX: 'visible',
        overflowY: 'visible',
      }) as CSSStyleDeclaration,
  } as unknown as Window;

  const hoverRects: unknown[] = [];
  const lockedRects: unknown[] = [];
  const overlay: OverlayViewHandle = {
    host: { tagName: 'DIV', parentElement: null } as unknown as Element,
    setTheme: vi.fn(),
    setCursorActive: vi.fn(),
    setHoverRect: (rect) => hoverRects.push(rect),
    setLockedRect: (rect) => lockedRects.push(rect),
    pulseRect: (rect) => lockedRects.push(rect),
    renderPins: vi.fn(),
    setCaptureMode: vi.fn(),
    isOwnPinTarget: () => false,
    destroy: vi.fn(),
  };

  const events: AnnotatorPageEvent[] = [];
  const controller = createPageAnnotatorController({
    doc,
    win,
    emit: (ev) => events.push(ev),
    createOverlay: () => overlay,
  });

  return {
    controller,
    docElementStyle,
    hoverRects,
    lockedRects,
    events,
    dispatchDoc(type: string, ev: Partial<Event> & Record<string, unknown>) {
      for (const fn of [...(docListeners.get(type) ?? [])]) fn(ev as Event);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('touch drill-down picking', () => {
  it('allows scrolling without picking when touch moves beyond 8px', () => {
    const btn = makeLayer('cta', 'button', 20, 40, 120, 44);
    const body = makeLayer('body', 'body', 0, 0, 390, 844, [btn]);
    const env = createTouchEnv({ normal: [btn], rootBody: body });
    env.controller.handleCommand({ type: 'set_mode', enabled: true });

    const pd = vi.fn();
    const sip = vi.fn();
    env.dispatchDoc('pointerdown', {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 40,
      clientY: 60,
      preventDefault: pd,
      stopImmediatePropagation: sip,
      composedPath: () => [btn],
    });
    expect(pd).not.toHaveBeenCalled();

    env.dispatchDoc('pointermove', {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 40,
      clientY: 90,
      preventDefault: pd,
      stopImmediatePropagation: sip,
    });
    env.dispatchDoc('pointerup', {
      pointerType: 'touch',
      pointerId: 1,
      clientX: 40,
      clientY: 90,
    });

    expect(env.events.filter((e) => e.type === 'element_picked')).toHaveLength(0);
    env.controller.destroy();
  });

  it('picks normal top element on tap, populates deep pickStack, and supports step/select layer commands', () => {
    const innerIcon = makeLayer('inner-span', 'span', 42, 52, 20, 20);
    const innerBtn = makeLayer('inner-btn', 'button', 30, 44, 90, 36, [innerIcon]);
    const cover = makeLayer('cover', 'div', 0, 0, 390, 844);
    const body = makeLayer('body', 'body', 0, 0, 390, 844, [innerBtn, cover]);
    const env = createTouchEnv({ normal: [cover], rootBody: body });
    env.controller.handleCommand({ type: 'set_mode', enabled: true });

    env.dispatchDoc('pointerdown', {
      pointerType: 'touch',
      pointerId: 7,
      clientX: 50,
      clientY: 60,
      composedPath: () => [cover],
    });
    env.dispatchDoc('pointerup', {
      pointerType: 'touch',
      pointerId: 7,
      clientX: 50,
      clientY: 60,
    });

    const picks = env.events.filter((e) => e.type === 'element_picked');
    expect(picks).toHaveLength(1);
    const initial = picks[0]!;
    expect(initial.anchor.tagName).toBe('div');
    expect(initial.pickStack?.total).toBeGreaterThanOrEqual(3);
    expect(initial.pickStack?.index).toBe(2);
    expect(initial.isLayerStep).toBeUndefined();

    // Synthetic click immediately following touch tap must be suppressed (no double-pick)
    const pd = vi.fn();
    const sip = vi.fn();
    env.dispatchDoc('click', {
      clientX: 50,
      clientY: 60,
      preventDefault: pd,
      stopImmediatePropagation: sip,
      composedPath: () => [cover],
    });
    expect(pd).toHaveBeenCalledTimes(1);
    expect(env.events.filter((e) => e.type === 'element_picked')).toHaveLength(1);

    // Step inward (-1) to inner button
    env.controller.handleCommand({ type: 'step_pick_layer', delta: -1 });
    const afterDrill = env.events.filter((e) => e.type === 'element_picked').at(-1)!;
    expect(afterDrill.anchor.tagName).toBe('button');
    expect(afterDrill.isLayerStep).toBe(true);
    expect(afterDrill.pickStack?.index).toBe(1);

    // Direct jump to deepest element (index 0)
    env.controller.handleCommand({ type: 'select_pick_layer', index: 0 });
    const deepest = env.events.filter((e) => e.type === 'element_picked').at(-1)!;
    expect(deepest.anchor.tagName).toBe('span');
    expect(deepest.pickStack?.index).toBe(0);

    // Step outward (+1) back to button
    env.controller.handleCommand({ type: 'step_pick_layer', delta: 1 });
    const steppedOut = env.events.filter((e) => e.type === 'element_picked').at(-1)!;
    expect(steppedOut.anchor.tagName).toBe('button');
    env.controller.destroy();
  });

  it('activates deep scrub on 280ms long-press and locks deepest element on release', () => {
    vi.useFakeTimers();
    const innerSpan = makeLayer('deep-icon', 'span', 42, 52, 18, 18);
    const cover = makeLayer('overlay', 'div', 0, 0, 390, 844);
    const body = makeLayer('body', 'body', 0, 0, 390, 844, [innerSpan, cover]);
    const env = createTouchEnv({ normal: [cover], rootBody: body });
    env.controller.handleCommand({ type: 'set_mode', enabled: true });

    env.dispatchDoc('pointerdown', {
      pointerType: 'touch',
      pointerId: 3,
      clientX: 48,
      clientY: 58,
      composedPath: () => [cover],
    });
    vi.advanceTimersByTime(300);
    expect(env.docElementStyle.touchAction).toBe('none');
    expect(env.hoverRects.at(-1)).toEqual({ x: 42, y: 52, width: 18, height: 18 });

    const touchMovePd = vi.fn();
    env.dispatchDoc('touchmove', { preventDefault: touchMovePd });
    expect(touchMovePd).toHaveBeenCalledTimes(1);

    env.dispatchDoc('pointerup', {
      pointerType: 'touch',
      pointerId: 3,
      clientX: 48,
      clientY: 58,
    });
    expect(env.docElementStyle.touchAction).toBe('auto');

    const picked = env.events.filter((e) => e.type === 'element_picked').at(-1)!;
    expect(picked.anchor.tagName).toBe('span');
    expect(picked.pickStack?.index).toBe(0);
    env.controller.destroy();
  });
});

describe('createLocationWatcher', () => {
  it('emits location changes on pushState and popstate and restores history methods on destroy', () => {
    const winListeners = new Map<string, Set<EventListener>>();
    const origLocation = { href: 'https://d-tok.example.com/' };
    const origPushState = vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
      if (url) origLocation.href = `https://d-tok.example.com${String(url)}`;
    });
    const origReplaceState = vi.fn((_data: unknown, _unused: string, url?: string | URL | null) => {
      if (url) origLocation.href = `https://d-tok.example.com${String(url)}`;
    });
    const win = {
      location: origLocation,
      history: { pushState: origPushState, replaceState: origReplaceState },
      addEventListener: (type: string, fn: EventListener) => {
        let set = winListeners.get(type);
        if (!set) {
          set = new Set();
          winListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        winListeners.get(type)?.delete(fn);
      },
    } as unknown as Window;
    const doc = { title: 'SPA' } as Document;
    const changes: string[] = [];

    const watcher = createLocationWatcher(win, doc, (url) => changes.push(url));
    win.history.pushState({}, '', '/dashboard');
    expect(changes).toEqual(['https://d-tok.example.com/dashboard']);

    origLocation.href = 'https://d-tok.example.com/settings';
    for (const fn of winListeners.get('popstate') ?? []) fn(new Event('popstate'));
    expect(changes).toEqual([
      'https://d-tok.example.com/dashboard',
      'https://d-tok.example.com/settings',
    ]);

    watcher.destroy();
    expect(win.history.pushState).toBe(origPushState);
    expect(win.history.replaceState).toBe(origReplaceState);
  });
});
