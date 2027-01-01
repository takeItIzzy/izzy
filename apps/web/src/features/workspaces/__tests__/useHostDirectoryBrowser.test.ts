import type { BrowseDirectoriesResponse } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type EffectEntry = {
  readonly deps: readonly unknown[] | undefined;
  readonly callback: () => void | (() => void);
  cleanup: void | (() => void);
  dirty: boolean;
};

const hookHarness = vi.hoisted(() => {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const effects: EffectEntry[] = [];
  const callbacks: Array<{ readonly deps: readonly unknown[]; readonly fn: unknown }> = [];
  let stateCursor = 0;
  let refCursor = 0;
  let effectCursor = 0;
  let callbackCursor = 0;
  let stateUpdateCount = 0;

  const depsEqual = (
    prev: readonly unknown[] | undefined,
    next: readonly unknown[] | undefined,
  ) => {
    if (!prev || !next || prev.length !== next.length) return false;
    return prev.every((item, idx) => Object.is(item, next[idx]));
  };

  return {
    reset() {
      for (const entry of effects) {
        entry.cleanup?.();
      }
      states.length = 0;
      refs.length = 0;
      effects.length = 0;
      callbacks.length = 0;
      stateCursor = 0;
      refCursor = 0;
      effectCursor = 0;
      callbackCursor = 0;
      stateUpdateCount = 0;
    },
    getStateUpdateCount() {
      return stateUpdateCount;
    },
    render<T>(fn: () => T): T {
      stateCursor = 0;
      refCursor = 0;
      effectCursor = 0;
      callbackCursor = 0;
      return fn();
    },
    flushEffects() {
      for (const entry of effects) {
        if (!entry.dirty) continue;
        entry.cleanup?.();
        entry.dirty = false;
        entry.cleanup = entry.callback();
      }
    },
    unmount() {
      for (const entry of effects) {
        entry.cleanup?.();
        entry.cleanup = undefined;
      }
    },
    useState<S>(initial: S | (() => S)) {
      const idx = stateCursor++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => S)() : initial;
      }
      const setState = (next: S | ((prev: S) => S)) => {
        const prev = states[idx] as S;
        const resolved = typeof next === 'function' ? (next as (prev: S) => S)(prev) : next;
        if (Object.is(resolved, prev)) return;
        stateUpdateCount += 1;
        states[idx] = resolved;
      };
      return [states[idx] as S, setState] as const;
    },
    useRef<T>(initial: T) {
      const idx = refCursor++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T {
      const idx = callbackCursor++;
      const prev = callbacks[idx];
      if (!prev || !depsEqual(prev.deps, deps)) {
        callbacks[idx] = { deps, fn };
      }
      return callbacks[idx]!.fn as T;
    },
    useEffect(callback: () => void | (() => void), deps?: readonly unknown[]) {
      const idx = effectCursor++;
      const prev = effects[idx];
      if (!prev) {
        effects[idx] = { deps, callback, cleanup: undefined, dirty: true };
      } else if (!depsEqual(prev.deps, deps)) {
        effects[idx] = { deps, callback, cleanup: prev.cleanup, dirty: true };
      }
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => hookHarness.useState(initial),
    useRef: (initial: unknown) => hookHarness.useRef(initial),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]) =>
      hookHarness.useCallback(fn, deps),
    useEffect: (callback: () => void | (() => void), deps?: readonly unknown[]) =>
      hookHarness.useEffect(callback, deps),
  };
});

import { mobileApi } from '@/api/mobileApi';
import * as notifyToastModule from '@/components/patterns/notifyToast';
import { clearDirectoryBrowseCache, useHostDirectoryBrowser } from '../useHostDirectoryBrowser';

function makeBrowseRes(currentPath: string, rootPath = '/Users/dev'): BrowseDirectoriesResponse {
  return {
    rootPath,
    currentPath,
    parentPath: currentPath === rootPath ? null : rootPath,
    breadcrumbs: [{ name: 'dev', path: rootPath }],
    entries: [],
    truncated: false,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('useHostDirectoryBrowser', () => {
  beforeEach(() => {
    hookHarness.reset();
    clearDirectoryBrowseCache();
  });

  afterEach(() => {
    hookHarness.unmount();
    vi.restoreAllMocks();
    clearDirectoryBrowseCache();
  });

  it('does not fetch while closed and loads on demand when opened', async () => {
    const rootRes = makeBrowseRes('/Users/dev');
    const browseSpy = vi.spyOn(mobileApi, 'browseDirectories').mockResolvedValue(rootRes);

    const closedState = hookHarness.render(() => useHostDirectoryBrowser({ open: false }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    expect(browseSpy).not.toHaveBeenCalled();
    expect(closedState.displayResult).toBeNull();
    expect(closedState.confirmPath).toBeNull();

    hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    expect(browseSpy).toHaveBeenCalledTimes(1);
    expect(browseSpy).toHaveBeenCalledWith({ limit: 100 });

    const openedState = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    expect(openedState.displayResult).toEqual(rootRes);
    expect(openedState.confirmPath).toBe('/Users/dev');
  });

  it('serves cached root immediately when reopened and ignores stale responses after close', async () => {
    const rootRes = makeBrowseRes('/Users/dev');
    const deferred = Promise.withResolvers<BrowseDirectoriesResponse>();
    const browseSpy = vi
      .spyOn(mobileApi, 'browseDirectories')
      .mockResolvedValueOnce(rootRes)
      .mockImplementationOnce(() => deferred.promise);

    // Initial open populates cache
    hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    expect(browseSpy).toHaveBeenCalledTimes(1);

    // Close does not trigger any fetch
    hookHarness.render(() => useHostDirectoryBrowser({ open: false }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    expect(browseSpy).toHaveBeenCalledTimes(1);

    // Reopen serves cached result immediately while triggering refresh
    const reopenedState = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    expect(reopenedState.displayResult).toEqual(rootRes);
    expect(reopenedState.confirmPath).toBe('/Users/dev');
    expect(browseSpy).toHaveBeenCalledTimes(2);

    // Closing while refresh is in flight cancels state updates
    hookHarness.render(() => useHostDirectoryBrowser({ open: false }));
    hookHarness.flushEffects();
    const updatesBeforeResolve = hookHarness.getStateUpdateCount();
    deferred.resolve(makeBrowseRes('/Users/dev/stale'));
    await flushMicrotasks();

    expect(hookHarness.getStateUpdateCount()).toBe(updatesBeforeResolve);
  });

  it('rolls back currentPath after 403 navigation error, prevents reopen poisoning, and allows retry', async () => {
    const rootRes = makeBrowseRes('/Users/dev');
    const docsRes = makeBrowseRes('/Users/dev/Documents');
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => {});
    const browseSpy = vi
      .spyOn(mobileApi, 'browseDirectories')
      .mockResolvedValueOnce(rootRes)
      .mockRejectedValueOnce(new Error('Directory access denied by system permissions'))
      .mockResolvedValueOnce(rootRes)
      .mockResolvedValueOnce(rootRes)
      .mockResolvedValueOnce(docsRes);

    // 1. Open root successfully
    let state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    expect(state.confirmPath).toBe('/Users/dev');

    // 2. Navigate into protected directory -> 403 rolls back to last synced path
    state.navigateTo('/Users/dev/Documents');
    hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith('error', 'Directory access denied by system permissions');
    expect(state.currentPath).toBe('/Users/dev');
    expect(state.displayResult).toEqual(rootRes);
    expect(state.confirmPath).toBe('/Users/dev');

    // Rollback triggers refresh for /Users/dev
    hookHarness.flushEffects();
    await flushMicrotasks();
    expect(browseSpy).toHaveBeenNthCalledWith(3, { path: '/Users/dev', limit: 100 });

    // 3. Close and reopen fetches /Users/dev instead of poisoned /Users/dev/Documents
    hookHarness.render(() => useHostDirectoryBrowser({ open: false }));
    hookHarness.flushEffects();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    expect(browseSpy).toHaveBeenNthCalledWith(4, { path: '/Users/dev', limit: 100 });

    // 4. After granting permission, clicking Documents again re-fetches and succeeds
    state.navigateTo('/Users/dev/Documents');
    hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    expect(browseSpy).toHaveBeenNthCalledWith(5, { path: '/Users/dev/Documents', limit: 100 });
    expect(state.displayResult).toEqual(docsRes);
    expect(state.confirmPath).toBe('/Users/dev/Documents');
  });

  it('does not loop on initial root failure or when rollback refresh also fails', async () => {
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => {});
    const browseSpy = vi
      .spyOn(mobileApi, 'browseDirectories')
      .mockRejectedValueOnce(new Error('offline'));

    // Initial root failure stays at undefined and fires only once
    let state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    expect(state.currentPath).toBeUndefined();
    expect(state.confirmPath).toBeNull();
    expect(browseSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledTimes(1);

    // Subdir failure followed by rollback failure terminates cleanly without looping
    const rootRes = makeBrowseRes('/Users/dev');
    browseSpy.mockReset();
    toastSpy.mockClear();
    browseSpy
      .mockResolvedValueOnce(rootRes)
      .mockRejectedValueOnce(new Error('Directory access denied by system permissions'))
      .mockRejectedValueOnce(new Error('offline'));

    hookHarness.reset();
    clearDirectoryBrowseCache();

    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();

    state.navigateTo('/Users/dev/Documents');
    hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    // Rolled back to /Users/dev; refresh fails and does not trigger another state update
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    expect(state.currentPath).toBe('/Users/dev');
    hookHarness.flushEffects();
    await flushMicrotasks();

    const updatesBeforeRerender = hookHarness.getStateUpdateCount();
    state = hookHarness.render(() => useHostDirectoryBrowser({ open: true }));
    hookHarness.flushEffects();
    await flushMicrotasks();

    expect(state.currentPath).toBe('/Users/dev');
    expect(browseSpy).toHaveBeenCalledTimes(3);
    expect(hookHarness.getStateUpdateCount()).toBe(updatesBeforeRerender);
  });
});
