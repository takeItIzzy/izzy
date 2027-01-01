import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { resolveBrowserWorkspaceKey } from './browserStoreSlice';
import {
  reduceArtifactsLayoutUpdated,
  reduceOptimisticArtifactsCanvasLayout,
} from './entitiesSlice';
import {
  updateRightDrawerPrefsForMainCollapsed,
  updateRightDrawerPrefsForMode,
} from './rightDrawerPreferences';
import { canCoexistOuterAndSideChat } from './sideChatLayout';
import {
  resolveActiveMainSessionId,
  type RightDrawerMode,
  type WorkbenchState,
} from './storeTypes';

export {
  DEFAULT_RIGHT_DRAWER_PREFERENCES,
  getSavedRightDrawerPreferences,
  isPersistedWorkspaceRightDrawerMode,
  LEGACY_RIGHT_DRAWER_BY_WORKSPACE_STORAGE_KEY,
  pruneRightDrawerPreferences,
  reconcileRightDrawerOnBootstrap,
  removeTaskFromRightDrawerPrefs,
  removeWorkspaceRightDrawerPref,
  resolveButlerRightDrawerMode,
  resolveButlerRightDrawerState,
  resolveTasksRightDrawerState,
  resolveViewRightDrawerState,
  resolveWorkflowsRightDrawerMode,
  resolveWorkflowsRightDrawerState,
  resolveWorkspaceRightDrawerMode,
  resolveWorkspaceRightDrawerState,
  RIGHT_DRAWER_PREFERENCES_STORAGE_KEY,
  saveRightDrawerPreferences,
  updateButlerRightDrawerPref,
  updateRightDrawerPrefsForMainCollapsed,
  updateRightDrawerPrefsForMode,
  updateTasksRightDrawerPref,
  updateWorkflowsRightDrawerPref,
  updateWorkspaceRightDrawerPref,
  type PersistedButlerRightDrawerMode,
  type PersistedButlerRightDrawerState,
  type PersistedTasksRightDrawerState,
  type PersistedWorkflowsRightDrawerMode,
  type PersistedWorkflowsRightDrawerState,
  type PersistedWorkspaceRightDrawerMode,
  type PersistedWorkspaceRightDrawerState,
  type RightDrawerPreferences,
  type RightDrawerStateContext,
} from './rightDrawerPreferences';

export const SIDEBAR_OPEN_STORAGE_KEY = 'wb-sidebar-open';

export function getSavedSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveSidebarOpen(open: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, open ? 'true' : 'false');
  } catch {
    /* ignore storage errors */
  }
}

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createLayoutStoreActions(
  set: StoreSet,
  get: StoreGet,
  onSyncSessions: () => void,
): Pick<
  WorkbenchState,
  | 'toggleSidebar'
  | 'setRightDrawerMode'
  | 'setRightDrawerWidth'
  | 'setMainPaneCollapsed'
  | 'openArtifactInDrawer'
  | 'openEphemeralPreview'
  | 'closeArtifactPreview'
  | 'openButlerArtifactPreview'
  | 'closeButlerArtifactPreview'
  | 'updateArtifactsCanvasLayout'
> {
  return {
    toggleSidebar: () =>
      set((state) => {
        const next = !state.sidebarOpen;
        saveSidebarOpen(next);
        return { sidebarOpen: next };
      }),

    setRightDrawerMode: (mode: RightDrawerMode) => {
      const s = get();
      const nextRightDrawerPrefs = updateRightDrawerPrefsForMode(s.rightDrawerPrefs, {
        mainView: s.mainView,
        activeWorkspaceId: s.activeWorkspaceId,
        currentRightDrawerMode: s.rightDrawerMode,
        activeTaskId: s.activeTaskId,
        hasActiveTask: Boolean(s.activeTaskId && s.tasksById[s.activeTaskId]),
        hasWorkflowTemplates: s.workflowOrder.length > 0,
        nextMode: mode,
        mainCollapsed: mode !== 'closed' && s.mainPaneCollapsed,
      });

      if (mode !== 'closed') {
        const activeMainId = resolveActiveMainSessionId({
          workspaceId: s.activeWorkspaceId,
          workspacesById: s.workspacesById,
          sessionsById: s.sessionsById,
          primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
          activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
          workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
        });
        const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1440;
        const shouldYieldSideChat =
          Boolean(activeMainId && s.sideChatOpenBySession[activeMainId]) &&
          !canCoexistOuterAndSideChat({
            viewportWidth,
            sidebarOpen: s.sidebarOpen,
            rightDrawerWidth: s.rightDrawerWidth,
            sideChatWidth: s.sideChatWidth,
          });
        if (shouldYieldSideChat && activeMainId) {
          set((prev) => ({
            rightDrawerMode: mode,
            rightDrawerPrefs: nextRightDrawerPrefs,
            ...(mode !== 'artifacts' ? { butlerPreviewArtifactId: null } : {}),
            sideChatOpenBySession: { ...prev.sideChatOpenBySession, [activeMainId]: false },
          }));
          onSyncSessions();
          if (mode === 'browser') {
            get().activateWorkspaceBrowser(resolveBrowserWorkspaceKey(s.activeWorkspaceId));
          }
          return;
        }
        set({
          rightDrawerMode: mode,
          rightDrawerPrefs: nextRightDrawerPrefs,
          ...(mode !== 'artifacts' ? { butlerPreviewArtifactId: null } : {}),
        });
        if (mode === 'browser') {
          get().activateWorkspaceBrowser(resolveBrowserWorkspaceKey(s.activeWorkspaceId));
        }
        return;
      }

      set({
        rightDrawerMode: mode,
        rightDrawerPrefs: nextRightDrawerPrefs,
        mainPaneCollapsed: false,
        butlerPreviewArtifactId: null,
        ...(s.mainView === 'tasks' ? { activeTaskId: null, stackedArtifactId: null } : {}),
      });
    },

    setRightDrawerWidth: (width) => set({ rightDrawerWidth: Math.max(320, Math.round(width)) }),

    setMainPaneCollapsed: (collapsed) =>
      set((s) => {
        const nextCollapsed = s.rightDrawerMode !== 'closed' && collapsed;
        const nextPrefs = updateRightDrawerPrefsForMainCollapsed(s, nextCollapsed);
        return {
          mainPaneCollapsed: nextCollapsed,
          ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
        };
      }),

    openArtifactInDrawer: (artifactId) => {
      const state = get();
      const wsId = state.artifactsById[artifactId]?.workspaceId ?? state.activeWorkspaceId;
      get().setRightDrawerMode('artifacts');
      if (wsId) {
        set((s) => ({
          activeArtifactIdByWorkspace: {
            ...s.activeArtifactIdByWorkspace,
            [wsId]: artifactId,
          },
          ...(wsId in s.ephemeralPreviewByWorkspace
            ? {
                ephemeralPreviewByWorkspace: {
                  ...s.ephemeralPreviewByWorkspace,
                  [wsId]: null,
                },
              }
            : {}),
        }));
      }
      void get().ensureArtifactContent(artifactId);
    },

    openEphemeralPreview: (workspaceId, preview) => {
      get().setRightDrawerMode('artifacts');
      set((s) => ({
        ephemeralPreviewByWorkspace: {
          ...s.ephemeralPreviewByWorkspace,
          [workspaceId]: preview,
        },
      }));
    },

    closeArtifactPreview: (workspaceId) => {
      const targetWsId = workspaceId ?? get().activeWorkspaceId;
      if (!targetWsId) return;
      set((s) => {
        const hasArtifact = (s.activeArtifactIdByWorkspace[targetWsId] ?? null) !== null;
        const hasEphemeral = (s.ephemeralPreviewByWorkspace[targetWsId] ?? null) !== null;
        if (!hasArtifact && !hasEphemeral) return s;
        return {
          ...(hasArtifact
            ? {
                activeArtifactIdByWorkspace: {
                  ...s.activeArtifactIdByWorkspace,
                  [targetWsId]: null,
                },
              }
            : {}),
          ...(hasEphemeral
            ? {
                ephemeralPreviewByWorkspace: {
                  ...s.ephemeralPreviewByWorkspace,
                  [targetWsId]: null,
                },
              }
            : {}),
        };
      });
    },

    openButlerArtifactPreview: (artifactId) => {
      set({
        butlerPreviewArtifactId: artifactId,
        rightDrawerMode: 'artifacts',
      });
      void get().ensureArtifactContent(artifactId);
    },

    closeButlerArtifactPreview: () => {
      set({
        butlerPreviewArtifactId: null,
        rightDrawerMode: 'closed',
        mainPaneCollapsed: false,
      });
    },

    updateArtifactsCanvasLayout: async (workspaceId, updates) => {
      if (updates.length === 0) return;
      const prevState = get();
      const snapshots = new Map<string, (typeof prevState.artifactsById)[string]>();
      for (const item of updates) {
        const existing = prevState.artifactsById[item.artifactId];
        if (existing) snapshots.set(item.artifactId, existing);
      }
      set((s) => reduceOptimisticArtifactsCanvasLayout(s, updates));
      try {
        const res = await daemonClient.patchArtifactsCanvasLayout(workspaceId, {
          updates: [...updates],
        });
        set((s) => reduceArtifactsLayoutUpdated(s, res.artifacts));
      } catch (err) {
        set((s) => {
          const rollback = Array.from(snapshots.values());
          return rollback.length > 0 ? reduceArtifactsLayoutUpdated(s, rollback) : s;
        });
        notifyToast('error', err instanceof Error ? err.message : '保存画布布局失败');
      }
    },
  };
}
