import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPACT_DESKTOP_MEDIA_QUERY,
  MOBILE_MEDIA_QUERY,
  readCurrentViewportMode,
  resolveViewportMode,
  subscribeViewportMode,
} from '../viewportMode';

interface FakeMediaQueryList {
  matches: boolean;
  media: string;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  emitChange: (nextMatches?: boolean) => void;
  listenerCount: (type: string) => number;
}

function createFakeMediaQueryList(media: string, initialMatches: boolean): FakeMediaQueryList {
  const listeners = new Map<string, Set<() => void>>();
  return {
    matches: initialMatches,
    media,
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emitChange(nextMatches) {
      if (nextMatches !== undefined) {
        this.matches = nextMatches;
      }
      for (const listener of listeners.get('change') ?? []) {
        listener();
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

interface FakeWindow {
  innerWidth: number;
  innerHeight: number;
  izzyDesktop?: Record<string, never>;
  matchMedia?: (query: string) => FakeMediaQueryList;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
  emit: (type: string) => void;
  listenerCount: (type: string) => number;
}

function createFakeWindow(options: {
  innerWidth?: number;
  innerHeight?: number;
  isElectron?: boolean;
  queries?: Record<string, FakeMediaQueryList>;
  omitMatchMedia?: boolean;
}): FakeWindow {
  const listeners = new Map<string, Set<() => void>>();
  const queries = options.queries ?? {};
  return {
    innerWidth: options.innerWidth ?? 1280,
    innerHeight: options.innerHeight ?? 800,
    ...(options.isElectron ? { izzyDesktop: {} } : {}),
    ...(!options.omitMatchMedia
      ? {
          matchMedia: (query: string) => queries[query] ?? createFakeMediaQueryList(query, false),
        }
      : {}),
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type) {
      for (const listener of listeners.get(type) ?? []) {
        listener();
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveViewportMode', () => {
  it('always keeps Electron host in desktop mode regardless of dimensions or pointer', () => {
    expect(resolveViewportMode(390, true)).toBe('desktop');
    expect(resolveViewportMode(768, true)).toBe('desktop');
    expect(resolveViewportMode(1280, true)).toBe('desktop');
    expect(resolveViewportMode(932, true, { height: 430, coarsePointer: true })).toBe('desktop');
  });

  it('splits non-Electron viewports at 768px and 1024px', () => {
    expect(resolveViewportMode(390, false)).toBe('mobile');
    expect(resolveViewportMode(767, false)).toBe('mobile');
    expect(resolveViewportMode(768, false)).toBe('compact-desktop');
    expect(resolveViewportMode(1024, false)).toBe('compact-desktop');
    expect(resolveViewportMode(1025, false)).toBe('desktop');
  });

  it('keeps coarse-pointer landscape phones in mobile mode', () => {
    expect(resolveViewportMode(932, false, { height: 430, coarsePointer: true })).toBe('mobile');
    expect(resolveViewportMode(844, false, { height: 390, coarsePointer: true })).toBe('mobile');
    expect(resolveViewportMode(1066, false, { height: 468, coarsePointer: true })).toBe('mobile');
  });

  it('keeps landscape tablets in compact-desktop or desktop mode', () => {
    expect(resolveViewportMode(1133, false, { height: 744, coarsePointer: true })).toBe('desktop');
    expect(resolveViewportMode(1024, false, { height: 768, coarsePointer: true })).toBe(
      'compact-desktop',
    );
    expect(resolveViewportMode(1194, false, { height: 834, coarsePointer: true })).toBe('desktop');
  });

  it('keeps short fine-pointer desktop windows out of mobile mode', () => {
    expect(resolveViewportMode(900, false, { height: 450, coarsePointer: false })).toBe(
      'compact-desktop',
    );
    expect(resolveViewportMode(1280, false, { height: 450, coarsePointer: false })).toBe('desktop');
  });
});

describe('readCurrentViewportMode', () => {
  it('trusts MOBILE_MEDIA_QUERY matches even when innerWidth is stale (iOS rotation regression)', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, true);
    const mqCompact = createFakeMediaQueryList(COMPACT_DESKTOP_MEDIA_QUERY, false);
    vi.stubGlobal(
      'window',
      createFakeWindow({
        innerWidth: 932,
        innerHeight: 430,
        queries: {
          [MOBILE_MEDIA_QUERY]: mqMobile,
          [COMPACT_DESKTOP_MEDIA_QUERY]: mqCompact,
        },
      }),
    );

    expect(readCurrentViewportMode()).toBe('mobile');
  });

  it('returns compact-desktop when only COMPACT_DESKTOP_MEDIA_QUERY matches', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, false);
    const mqCompact = createFakeMediaQueryList(COMPACT_DESKTOP_MEDIA_QUERY, true);
    vi.stubGlobal(
      'window',
      createFakeWindow({
        innerWidth: 1280,
        innerHeight: 800,
        queries: {
          [MOBILE_MEDIA_QUERY]: mqMobile,
          [COMPACT_DESKTOP_MEDIA_QUERY]: mqCompact,
        },
      }),
    );

    expect(readCurrentViewportMode()).toBe('compact-desktop');
  });

  it('returns desktop when neither media query matches', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, false);
    const mqCompact = createFakeMediaQueryList(COMPACT_DESKTOP_MEDIA_QUERY, false);
    vi.stubGlobal(
      'window',
      createFakeWindow({
        innerWidth: 390,
        innerHeight: 844,
        queries: {
          [MOBILE_MEDIA_QUERY]: mqMobile,
          [COMPACT_DESKTOP_MEDIA_QUERY]: mqCompact,
        },
      }),
    );

    expect(readCurrentViewportMode()).toBe('desktop');
  });

  it('returns desktop on Electron host even when MOBILE_MEDIA_QUERY matches', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, true);
    vi.stubGlobal(
      'window',
      createFakeWindow({
        innerWidth: 390,
        innerHeight: 844,
        isElectron: true,
        queries: { [MOBILE_MEDIA_QUERY]: mqMobile },
      }),
    );

    expect(readCurrentViewportMode()).toBe('desktop');
  });

  it('falls back to window innerWidth/innerHeight when matchMedia is unavailable', () => {
    vi.stubGlobal(
      'window',
      createFakeWindow({ innerWidth: 700, innerHeight: 900, omitMatchMedia: true }),
    );
    expect(readCurrentViewportMode()).toBe('mobile');

    vi.stubGlobal(
      'window',
      createFakeWindow({ innerWidth: 900, innerHeight: 700, omitMatchMedia: true }),
    );
    expect(readCurrentViewportMode()).toBe('compact-desktop');

    vi.stubGlobal(
      'window',
      createFakeWindow({ innerWidth: 1280, innerHeight: 800, omitMatchMedia: true }),
    );
    expect(readCurrentViewportMode()).toBe('desktop');
  });
});

describe('subscribeViewportMode', () => {
  it('subscribes to media queries, resize, and orientationchange and cleans up all listeners', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, true);
    const mqCompact = createFakeMediaQueryList(COMPACT_DESKTOP_MEDIA_QUERY, true);
    const fakeWindow = createFakeWindow({
      queries: {
        [MOBILE_MEDIA_QUERY]: mqMobile,
        [COMPACT_DESKTOP_MEDIA_QUERY]: mqCompact,
      },
    });
    vi.stubGlobal('window', fakeWindow);

    const onChange = vi.fn();
    const unsubscribe = subscribeViewportMode(onChange);

    expect(mqMobile.listenerCount('change')).toBe(1);
    expect(mqCompact.listenerCount('change')).toBe(1);
    expect(fakeWindow.listenerCount('resize')).toBe(1);
    expect(fakeWindow.listenerCount('orientationchange')).toBe(1);

    mqMobile.emitChange(false);
    mqCompact.emitChange(false);
    fakeWindow.emit('resize');
    fakeWindow.emit('orientationchange');
    expect(onChange).toHaveBeenCalledTimes(4);

    unsubscribe();
    expect(mqMobile.listenerCount('change')).toBe(0);
    expect(mqCompact.listenerCount('change')).toBe(0);
    expect(fakeWindow.listenerCount('resize')).toBe(0);
    expect(fakeWindow.listenerCount('orientationchange')).toBe(0);

    mqMobile.emitChange(true);
    mqCompact.emitChange(true);
    fakeWindow.emit('resize');
    fakeWindow.emit('orientationchange');
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it('registers no listeners on Electron host', () => {
    const mqMobile = createFakeMediaQueryList(MOBILE_MEDIA_QUERY, true);
    const mqCompact = createFakeMediaQueryList(COMPACT_DESKTOP_MEDIA_QUERY, true);
    const fakeWindow = createFakeWindow({
      isElectron: true,
      queries: {
        [MOBILE_MEDIA_QUERY]: mqMobile,
        [COMPACT_DESKTOP_MEDIA_QUERY]: mqCompact,
      },
    });
    vi.stubGlobal('window', fakeWindow);

    const onChange = vi.fn();
    const unsubscribe = subscribeViewportMode(onChange);

    expect(mqMobile.listenerCount('change')).toBe(0);
    expect(mqCompact.listenerCount('change')).toBe(0);
    expect(fakeWindow.listenerCount('resize')).toBe(0);
    expect(fakeWindow.listenerCount('orientationchange')).toBe(0);

    unsubscribe();
    expect(onChange).not.toHaveBeenCalled();
  });
});
