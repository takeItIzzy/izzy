import type { StoreApi } from 'zustand';
import type {
  BrowserStoreSlice,
  WorkspaceBrowserActivity,
  WorkspaceBrowserState,
} from './browserStoreTypes';
import type { WorkbenchState } from './storeTypes';

export type { BrowserStoreSlice, WorkspaceBrowserActivity, WorkspaceBrowserState };

export const MAX_LIVE_BROWSER_WORKSPACES = 5;
export const DRAFT_BROWSER_WORKSPACE_KEY = '__draft__';
export const DEFAULT_BROWSER_URL = 'about:blank';

export function resolveBrowserWorkspaceKey(workspaceId: string | null | undefined): string {
  return workspaceId ?? DRAFT_BROWSER_WORKSPACE_KEY;
}

export function createDefaultBrowserState(): WorkspaceBrowserState {
  return {
    url: DEFAULT_BROWSER_URL,
    history: [DEFAULT_BROWSER_URL],
    historyIndex: 0,
  };
}

/**
 * Promotes `key` as most-recently-used at the tail and evicts the oldest unprotected entries
 * beyond `cap`, sparing any workspace currently running an agent browser operation.
 */
export function touchBrowserPoolLru(
  order: readonly string[],
  key: string,
  cap = MAX_LIVE_BROWSER_WORKSPACES,
  protectedKeys?: ReadonlySet<string>,
): { nextOrder: string[]; evicted: string[] } {
  const without = order.filter((k) => k !== key);
  const appended = [...without, key];
  if (appended.length <= cap) {
    return { nextOrder: appended, evicted: [] };
  }

  let overflow = appended.length - cap;
  const nextOrder: string[] = [];
  const evicted: string[] = [];
  for (const candidate of appended) {
    const isProtected = candidate === key || Boolean(protectedKeys?.has(candidate));
    if (overflow > 0 && !isProtected) {
      evicted.push(candidate);
      overflow -= 1;
    } else {
      nextOrder.push(candidate);
    }
  }
  return { nextOrder, evicted };
}

function getRunningBrowserKeys(activityMap: Record<string, WorkspaceBrowserActivity>): Set<string> {
  const running = new Set<string>();
  for (const [workspaceKey, activity] of Object.entries(activityMap)) {
    if (activity.running) {
      running.add(workspaceKey);
    }
  }
  return running;
}

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createBrowserStoreActions(
  set: StoreSet,
  get: StoreGet,
): Pick<
  BrowserStoreSlice,
  | 'activateWorkspaceBrowser'
  | 'ensureWorkspaceBrowserMounted'
  | 'applyBrowserActivity'
  | 'openUrlInBrowser'
  | 'browserBack'
  | 'browserForward'
  | 'evictWorkspaceBrowser'
> {
  return {
    activateWorkspaceBrowser: (workspaceKey) => {
      set((s) => {
        const existing = s.browserByWorkspace[workspaceKey] ?? createDefaultBrowserState();
        const { nextOrder } = touchBrowserPoolLru(
          s.browserPoolLruOrder,
          workspaceKey,
          MAX_LIVE_BROWSER_WORKSPACES,
          getRunningBrowserKeys(s.browserActivityByWorkspace),
        );
        return {
          browserByWorkspace: {
            ...s.browserByWorkspace,
            [workspaceKey]: existing,
          },
          browserPoolLruOrder: nextOrder,
        };
      });
    },

    ensureWorkspaceBrowserMounted: (workspaceId) => {
      const workspaceKey = resolveBrowserWorkspaceKey(workspaceId);
      set((s) => {
        const existing = s.browserByWorkspace[workspaceKey] ?? createDefaultBrowserState();
        const { nextOrder } = touchBrowserPoolLru(
          s.browserPoolLruOrder,
          workspaceKey,
          MAX_LIVE_BROWSER_WORKSPACES,
          getRunningBrowserKeys(s.browserActivityByWorkspace),
        );
        return {
          browserByWorkspace: {
            ...s.browserByWorkspace,
            [workspaceKey]: existing,
          },
          browserPoolLruOrder: nextOrder,
        };
      });
    },

    applyBrowserActivity: (event) => {
      const workspaceKey = resolveBrowserWorkspaceKey(event.workspaceId);
      set((s) => {
        const nextActivity: WorkspaceBrowserActivity = {
          running: event.running,
          activeOps: event.activeOps,
          ...(event.lastAction ? { lastAction: event.lastAction } : {}),
          pulseSeq: event.pulseSeq,
        };
        const prev = s.browserActivityByWorkspace[workspaceKey];
        if (
          prev &&
          prev.running === nextActivity.running &&
          prev.activeOps === nextActivity.activeOps &&
          prev.lastAction === nextActivity.lastAction &&
          prev.pulseSeq === nextActivity.pulseSeq
        ) {
          return s;
        }
        return {
          browserActivityByWorkspace: {
            ...s.browserActivityByWorkspace,
            [workspaceKey]: nextActivity,
          },
        };
      });
    },

    openUrlInBrowser: (url) => {
      const normalized = /^https?:\/\//i.test(url) || url.startsWith('/') ? url : `https://${url}`;
      const workspaceKey = resolveBrowserWorkspaceKey(get().activeWorkspaceId);
      set((s) => {
        const current = s.browserByWorkspace[workspaceKey] ?? createDefaultBrowserState();
        const nextNavSeq = (current.navSeq ?? 0) + 1;
        const { nextOrder } = touchBrowserPoolLru(
          s.browserPoolLruOrder,
          workspaceKey,
          MAX_LIVE_BROWSER_WORKSPACES,
          getRunningBrowserKeys(s.browserActivityByWorkspace),
        );
        if (current.url === normalized) {
          return {
            browserByWorkspace: {
              ...s.browserByWorkspace,
              [workspaceKey]: {
                ...current,
                navSeq: nextNavSeq,
              },
            },
            browserPoolLruOrder: nextOrder,
          };
        }
        const truncated = current.history.slice(0, current.historyIndex + 1);
        const nextHistory = [...truncated, normalized];
        return {
          browserByWorkspace: {
            ...s.browserByWorkspace,
            [workspaceKey]: {
              url: normalized,
              history: nextHistory,
              historyIndex: nextHistory.length - 1,
              navSeq: nextNavSeq,
            },
          },
          browserPoolLruOrder: nextOrder,
        };
      });
      get().setRightDrawerMode('browser');
    },

    browserBack: (workspaceKey) => {
      const key = workspaceKey ?? resolveBrowserWorkspaceKey(get().activeWorkspaceId);
      set((s) => {
        const current = s.browserByWorkspace[key];
        if (!current || current.historyIndex <= 0) return s;
        const nextIdx = current.historyIndex - 1;
        return {
          browserByWorkspace: {
            ...s.browserByWorkspace,
            [key]: {
              ...current,
              historyIndex: nextIdx,
              url: current.history[nextIdx]!,
            },
          },
        };
      });
    },

    browserForward: (workspaceKey) => {
      const key = workspaceKey ?? resolveBrowserWorkspaceKey(get().activeWorkspaceId);
      set((s) => {
        const current = s.browserByWorkspace[key];
        if (!current || current.historyIndex >= current.history.length - 1) return s;
        const nextIdx = current.historyIndex + 1;
        return {
          browserByWorkspace: {
            ...s.browserByWorkspace,
            [key]: {
              ...current,
              historyIndex: nextIdx,
              url: current.history[nextIdx]!,
            },
          },
        };
      });
    },

    evictWorkspaceBrowser: (workspaceId) => {
      set((s) => {
        if (
          !s.browserByWorkspace[workspaceId] &&
          !s.browserPoolLruOrder.includes(workspaceId) &&
          !s.browserActivityByWorkspace[workspaceId]
        ) {
          return s;
        }
        const nextMap = { ...s.browserByWorkspace };
        delete nextMap[workspaceId];
        const nextActivity = { ...s.browserActivityByWorkspace };
        delete nextActivity[workspaceId];
        return {
          browserByWorkspace: nextMap,
          browserPoolLruOrder: s.browserPoolLruOrder.filter((k) => k !== workspaceId),
          browserActivityByWorkspace: nextActivity,
        };
      });
    },
  };
}
