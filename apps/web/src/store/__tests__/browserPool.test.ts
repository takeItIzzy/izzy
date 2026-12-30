import { describe, expect, it, vi } from 'vitest';
import { getWorkspaceBrowserPartition } from '@izzy/shared';
import {
  createBrowserStoreActions,
  createDefaultBrowserState,
  DRAFT_BROWSER_WORKSPACE_KEY,
  MAX_LIVE_BROWSER_WORKSPACES,
  resolveBrowserWorkspaceKey,
  touchBrowserPoolLru,
} from '../browserStoreSlice';
import type { WorkbenchState } from '../storeTypes';

function createHarness(initialActiveWorkspaceId: string | null = 'ws_1') {
  const setRightDrawerMode = vi.fn((mode: WorkbenchState['rightDrawerMode']) => {
    state = { ...state, rightDrawerMode: mode };
  });

  let state = {
    activeWorkspaceId: initialActiveWorkspaceId,
    rightDrawerMode: 'closed' as WorkbenchState['rightDrawerMode'],
    browserByWorkspace: {},
    browserPoolLruOrder: [],
    browserActivityByWorkspace: {},
    setRightDrawerMode,
  } as unknown as WorkbenchState;

  const set = (
    updater:
      | Partial<WorkbenchState>
      | ((prev: WorkbenchState) => WorkbenchState | Partial<WorkbenchState>),
  ) => {
    const patch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...patch };
  };
  const get = () => state;
  const actions = createBrowserStoreActions(set as never, get);
  Object.assign(state, actions);

  return {
    getState: get,
    setWorkspace: (workspaceId: string | null) => {
      state = { ...state, activeWorkspaceId: workspaceId };
    },
    setRightDrawerMode,
    actions,
  };
}

describe('browserStoreSlice', () => {
  it('resolves draft key when workspaceId is null/undefined', () => {
    expect(resolveBrowserWorkspaceKey(null)).toBe(DRAFT_BROWSER_WORKSPACE_KEY);
    expect(resolveBrowserWorkspaceKey(undefined)).toBe(DRAFT_BROWSER_WORKSPACE_KEY);
    expect(resolveBrowserWorkspaceKey('ws_42')).toBe('ws_42');
  });

  it('tracks LRU promotion and evicts oldest entries beyond cap 5', () => {
    let order: string[] = [];
    for (let i = 1; i <= MAX_LIVE_BROWSER_WORKSPACES; i += 1) {
      const res = touchBrowserPoolLru(order, `ws_${i}`);
      order = res.nextOrder;
      expect(res.evicted).toEqual([]);
    }
    expect(order).toEqual(['ws_1', 'ws_2', 'ws_3', 'ws_4', 'ws_5']);

    // Re-touch ws_1 moves it to tail, making ws_2 the oldest
    const promoted = touchBrowserPoolLru(order, 'ws_1');
    expect(promoted.nextOrder).toEqual(['ws_2', 'ws_3', 'ws_4', 'ws_5', 'ws_1']);
    expect(promoted.evicted).toEqual([]);

    // 6th workspace evicts ws_2 cleanly
    const sixth = touchBrowserPoolLru(promoted.nextOrder, 'ws_6');
    expect(sixth.nextOrder).toEqual(['ws_3', 'ws_4', 'ws_5', 'ws_1', 'ws_6']);
    expect(sixth.evicted).toEqual(['ws_2']);
  });

  it('isolates per-workspace navigation history and supports back/forward', () => {
    const h = createHarness('ws_1');
    h.actions.openUrlInBrowser('https://example.com/a1');
    h.actions.openUrlInBrowser('https://example.com/a2');
    expect(h.setRightDrawerMode).toHaveBeenLastCalledWith('browser');

    h.setWorkspace('ws_2');
    h.actions.openUrlInBrowser('https://example.com/b1');

    expect(h.getState().browserByWorkspace['ws_1']).toEqual({
      url: 'https://example.com/a2',
      history: ['about:blank', 'https://example.com/a1', 'https://example.com/a2'],
      historyIndex: 2,
      navSeq: 2,
    });
    expect(h.getState().browserByWorkspace['ws_2']).toEqual({
      url: 'https://example.com/b1',
      history: ['about:blank', 'https://example.com/b1'],
      historyIndex: 1,
      navSeq: 1,
    });

    h.actions.browserBack('ws_1');
    expect(h.getState().browserByWorkspace['ws_1']?.url).toBe('https://example.com/a1');
    expect(h.getState().browserByWorkspace['ws_2']?.url).toBe('https://example.com/b1');

    h.actions.browserForward('ws_1');
    expect(h.getState().browserByWorkspace['ws_1']?.url).toBe('https://example.com/a2');

    // Re-opening the same URL bumps navSeq without duplicating history and still focuses browser drawer
    h.setWorkspace('ws_1');
    h.setRightDrawerMode.mockClear();
    h.actions.openUrlInBrowser('https://example.com/a2');
    expect(h.getState().browserByWorkspace['ws_1']).toEqual({
      url: 'https://example.com/a2',
      history: ['about:blank', 'https://example.com/a1', 'https://example.com/a2'],
      historyIndex: 2,
      navSeq: 3,
    });
    expect(h.setRightDrawerMode).toHaveBeenCalledWith('browser');
  });

  it('preserves URL metadata when evicted from LRU pool at cap=5, and drops state on archive eviction', () => {
    const h = createHarness('ws_1');
    for (let i = 1; i <= 6; i += 1) {
      h.setWorkspace(`ws_${i}`);
      h.actions.openUrlInBrowser(`https://example.com/${i}`);
    }
    expect(h.getState().browserPoolLruOrder).toEqual(['ws_2', 'ws_3', 'ws_4', 'ws_5', 'ws_6']);
    // ws_1 URL metadata remains recoverable when returning later
    expect(h.getState().browserByWorkspace['ws_1']?.url).toBe('https://example.com/1');

    h.actions.activateWorkspaceBrowser('ws_1');
    expect(h.getState().browserPoolLruOrder).toEqual(['ws_3', 'ws_4', 'ws_5', 'ws_6', 'ws_1']);

    // Archiving removes workspace completely from both pool & map
    h.actions.evictWorkspaceBrowser('ws_3');
    expect(h.getState().browserPoolLruOrder).not.toContain('ws_3');
    expect(h.getState().browserByWorkspace['ws_3']).toBeUndefined();
    expect(createDefaultBrowserState()).toEqual({
      url: 'about:blank',
      history: ['about:blank'],
      historyIndex: 0,
    });
  });

  it('silently mounts browser without opening right drawer, protects running workspaces during LRU eviction, and tracks activity cleanup', () => {
    const h = createHarness('ws_1');
    h.actions.ensureWorkspaceBrowserMounted('ws_bg');
    expect(h.getState().rightDrawerMode).toBe('closed');
    expect(h.setRightDrawerMode).not.toHaveBeenCalled();
    expect(h.getState().browserPoolLruOrder).toEqual(['ws_bg']);
    expect(getWorkspaceBrowserPartition('ws_bg')).toBe('persist:izzy-ws-ws_bg');

    // Mark ws_bg as running and fill remaining slots up to cap 5, then add a 6th
    h.actions.applyBrowserActivity({
      eventSeq: 1,
      type: 'browser_activity_updated',
      workspaceId: 'ws_bg',
      running: true,
      activeOps: 1,
      lastAction: 'browser_act',
      pulseSeq: 1,
    });
    for (let i = 1; i <= 5; i += 1) {
      h.actions.ensureWorkspaceBrowserMounted(`ws_${i}`);
    }

    // ws_bg is oldest but protected; ws_1 is evicted instead
    expect(h.getState().browserPoolLruOrder).toContain('ws_bg');
    expect(h.getState().browserPoolLruOrder).not.toContain('ws_1');
    expect(h.getState().browserActivityByWorkspace['ws_bg']).toEqual({
      running: true,
      activeOps: 1,
      lastAction: 'browser_act',
      pulseSeq: 1,
    });

    // Evicting removes state, pool membership, and activity metadata
    h.actions.evictWorkspaceBrowser('ws_bg');
    expect(h.getState().browserPoolLruOrder).not.toContain('ws_bg');
    expect(h.getState().browserActivityByWorkspace['ws_bg']).toBeUndefined();
  });
});
