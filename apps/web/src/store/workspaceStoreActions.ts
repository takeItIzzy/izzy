import type { DirtyArchiveConflictDetails, DirtyLruConflictDetails } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { resolveBrowserWorkspaceKey } from './browserStoreSlice';
import { resolveWorkspaceRightDrawerState } from './rightDrawerPreferences';
import { reportSessionRead } from '@/api/wsSessionBridge';
import {
  clearWorkspaceSessionUnreads,
  removeDirectoryState,
  upsertDirectoryState,
  upsertWorkspaceAndSession,
} from './entitiesSlice';
import { markSessionReadOptimistic } from './sessionReadReducer';
import {
  resolveActiveMainSessionId,
  resolveDraftModel,
  saveModelPreference,
  type ModelPreference,
  type WorkbenchState,
} from './storeTypes';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

function normalizePathKey(p: string): string {
  const trimmed = p.trim();
  return trimmed.replace(/\/+$/, '') || trimmed;
}

export function createWorkspaceStoreActions(
  set: StoreSet,
  get: StoreGet,
  onHydrateWorkspace: (workspaceId: string) => Promise<void>,
  onSyncSessions: () => void,
): Pick<
  WorkbenchState,
  | 'toggleDirectoryCollapsed'
  | 'removeDirectory'
  | 'selectWorkspace'
  | 'openDraftComposer'
  | 'updateDraftComposerTarget'
  | 'setDraftComposerModel'
  | 'renameWorkspace'
  | 'updateDraftWorkspaceTarget'
  | 'requestArchiveWorkspace'
  | 'cancelDirtyArchive'
  | 'unarchiveWorkspace'
  | 'dismissPendingDirtyLru'
  | 'resolveDirtyLruByEvicting'
> {
  return {
    toggleDirectoryCollapsed: async (directoryId, expandOnly = false) => {
      const current = get().directoriesById[directoryId];
      if (!current) return;
      const nextCollapsed = expandOnly ? false : !current.collapsed;
      if (nextCollapsed === current.collapsed) return;

      set((s) => upsertDirectoryState(s, { ...current, collapsed: nextCollapsed }));
      try {
        const { directory } = await daemonClient.patchDirectory(directoryId, {
          collapsed: nextCollapsed,
        });
        set((s) => upsertDirectoryState(s, directory));
      } catch (err) {
        set((s) => upsertDirectoryState(s, current));
        notifyToast('error', err instanceof Error ? err.message : '更新目录状态失败');
      }
    },

    removeDirectory: async (directoryId) => {
      try {
        await daemonClient.removeDirectory(directoryId);
        set((s) => {
          const next = removeDirectoryState(s, directoryId);
          return {
            ...next,
            ...(s.draftComposer.directoryId === directoryId
              ? { draftComposer: { ...s.draftComposer, directoryId: null } }
              : {}),
            ...(s.taskDirectoryFilter === directoryId ? { taskDirectoryFilter: 'all' } : {}),
          };
        });
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '移除目录失败');
      }
    },

    selectWorkspace: async (workspaceId, forceEvictWorkspaceId) => {
      const state = get();
      const target = state.workspacesById[workspaceId];
      if (!target) return;

      const resolvedMainId = resolveActiveMainSessionId({
        workspaceId,
        workspacesById: state.workspacesById,
        sessionsById: state.sessionsById,
        primarySessionIdsByWorkspace: state.primarySessionIdsByWorkspace,
        activeSessionIdByWorkspace: state.activeSessionIdByWorkspace,
        workflowTabGroupByWorkspace: state.workflowTabGroupByWorkspace,
      });

      let seqToReport: number | null = null;
      const canMarkRead =
        typeof document === 'undefined' ||
        (document.visibilityState === 'visible' &&
          (typeof document.hasFocus !== 'function' || document.hasFocus()));
      set((s) => {
        const nextDrawer = resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, workspaceId);
        const activeWfId = s.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
        const hasActiveWorkflow = Boolean(activeWfId && s.workflowRunsById[activeWfId]);
        const readResult =
          canMarkRead && !nextDrawer.mainPaneCollapsed && !hasActiveWorkflow
            ? markSessionReadOptimistic(s, resolvedMainId)
            : { nextState: s, seqToReport: null };
        seqToReport = readResult.seqToReport;
        return {
          ...readResult.nextState,
          activeWorkspaceId: workspaceId,
          mainView: 'workspace',
          butlerPreviewArtifactId: null,
          ...nextDrawer,
        };
      });
      if (resolvedMainId && seqToReport !== null) {
        reportSessionRead(resolvedMainId, seqToReport);
      }
      if (get().rightDrawerMode === 'browser') {
        get().activateWorkspaceBrowser(resolveBrowserWorkspaceKey(workspaceId));
      }
      await onHydrateWorkspace(workspaceId);

      try {
        const res = await daemonClient.activateWorkspace(
          workspaceId,
          forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {},
        );
        set((s) => ({
          ...upsertWorkspaceAndSession(s, res.workspace),
          pendingDirtyLru: null,
        }));
        if (res.evictedWorkspace) {
          notifyToast('info', `Worktree 已满，已清理「${res.evictedWorkspace.title}」`);
        }
        if (res.fallbackWarning) {
          notifyToast('warning', res.fallbackWarning);
        }
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: { kind: 'activate', workspaceId },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return;
        }
        notifyToast('error', err instanceof Error ? err.message : '切换工作区失败');
      }
    },

    openDraftComposer: (directoryId) => {
      const state = get();
      const activeWs = state.activeWorkspaceId
        ? state.workspacesById[state.activeWorkspaceId]
        : undefined;
      const activeMainId = activeWs
        ? resolveActiveMainSessionId({
            workspaceId: activeWs.id,
            workspacesById: state.workspacesById,
            sessionsById: state.sessionsById,
            primarySessionIdsByWorkspace: state.primarySessionIdsByWorkspace,
            activeSessionIdByWorkspace: state.activeSessionIdByWorkspace,
            workflowTabGroupByWorkspace: state.workflowTabGroupByWorkspace,
          })
        : null;
      const activeSes = activeMainId ? state.sessionsById[activeMainId] : undefined;

      const preservePendingPath = directoryId === undefined && !activeWs;
      const candidateDirId =
        directoryId === undefined
          ? activeWs
            ? activeWs.directoryId
            : state.draftComposer.directoryId
          : directoryId;
      const resolvedDirId =
        candidateDirId && state.directoriesById[candidateDirId] ? candidateDirId : null;
      const nextPendingPath =
        preservePendingPath && !resolvedDirId
          ? state.draftComposer.pendingDirectoryPath
          : undefined;

      const preferredModel =
        state.lastSelectedModel ??
        (activeSes
          ? {
              provider: activeSes.provider,
              modelId: activeSes.modelId,
              thinkingLevel: activeSes.thinkingLevel,
            }
          : state.draftComposer);
      const resolvedModel = resolveDraftModel(state.models, preferredModel);

      set({
        activeWorkspaceId: null,
        mainView: 'workspace',
        rightDrawerMode: 'closed',
        mainPaneCollapsed: false,
        butlerPreviewArtifactId: null,
        activeAnnotationPopover: null,
        pendingDirtyLru: null,
        draftComposer: {
          directoryId: resolvedDirId,
          ...(nextPendingPath ? { pendingDirectoryPath: nextPendingPath } : {}),
          ...resolvedModel,
        },
      });
      onSyncSessions();
    },

    updateDraftComposerTarget: (target) => {
      if (target.kind === 'scratch') {
        set((s) => ({
          draftComposer: {
            provider: s.draftComposer.provider,
            modelId: s.draftComposer.modelId,
            thinkingLevel: s.draftComposer.thinkingLevel,
            directoryId: null,
          },
        }));
        return;
      }
      if (target.kind === 'directory') {
        set((s) => ({
          draftComposer: {
            provider: s.draftComposer.provider,
            modelId: s.draftComposer.modelId,
            thinkingLevel: s.draftComposer.thinkingLevel,
            directoryId: s.directoriesById[target.directoryId] ? target.directoryId : null,
          },
        }));
        return;
      }

      const trimmed = target.path.trim();
      if (!trimmed) return;
      const targetKey = normalizePathKey(trimmed);
      set((s) => {
        const matched = Object.values(s.directoriesById).find(
          (dir) => normalizePathKey(dir.path) === targetKey,
        );
        return {
          draftComposer: {
            provider: s.draftComposer.provider,
            modelId: s.draftComposer.modelId,
            thinkingLevel: s.draftComposer.thinkingLevel,
            directoryId: matched ? matched.id : null,
            ...(matched ? {} : { pendingDirectoryPath: trimmed }),
          },
        };
      });
    },

    setDraftComposerModel: (provider, modelId, thinkingLevel) => {
      const pref: ModelPreference = { provider, modelId, thinkingLevel };
      saveModelPreference(pref);
      set((s) => ({
        lastSelectedModel: pref,
        draftComposer: { ...s.draftComposer, ...pref },
      }));
    },

    renameWorkspace: async (workspaceId, title) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      try {
        const { workspace } = await daemonClient.patchWorkspace(workspaceId, { title: trimmed });
        set((s) => upsertWorkspaceAndSession(s, workspace));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '重命名失败');
      }
    },

    updateDraftWorkspaceTarget: async (workspaceId, target) => {
      try {
        const res = await daemonClient.patchWorkspace(workspaceId, { target });
        set((s) => {
          let next = upsertWorkspaceAndSession(s, res.workspace);
          if (res.directory) {
            next = upsertDirectoryState(next, res.directory);
          }
          return next;
        });
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '切换工作目录失败');
      }
    },

    requestArchiveWorkspace: async (workspaceId, forceDiscardDirty = false) => {
      if (get().archivingWorkspaceIds[workspaceId]) return;
      set((s) => ({
        archivingWorkspaceIds: { ...s.archivingWorkspaceIds, [workspaceId]: true },
        ...(forceDiscardDirty ? { dirtyArchiveConflict: null } : {}),
      }));
      try {
        const { workspace } = await daemonClient.archiveWorkspace(workspaceId, {
          forceDiscardDirty,
        });
        set((s) => ({
          ...upsertWorkspaceAndSession(s, workspace),
          dirtyArchiveConflict: null,
        }));
        get().evictWorkspaceBrowser(workspaceId);
        get().clearWorkspaceWebAnnotations(workspaceId);
        notifyToast('info', `已归档「${workspace.title}」`);
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_ARCHIVE_DIRTY') {
          set({ dirtyArchiveConflict: err.details as DirtyArchiveConflictDetails });
          return;
        }
        notifyToast('error', err instanceof Error ? err.message : '归档失败');
      } finally {
        set((s) => {
          const next = { ...s.archivingWorkspaceIds };
          delete next[workspaceId];
          return { archivingWorkspaceIds: next };
        });
      }
    },

    cancelDirtyArchive: () => set({ dirtyArchiveConflict: null }),

    unarchiveWorkspace: async (workspaceId, forceEvictWorkspaceId) => {
      try {
        const res = await daemonClient.unarchiveWorkspace(
          workspaceId,
          forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {},
        );
        set((s) => {
          let next = clearWorkspaceSessionUnreads(
            upsertWorkspaceAndSession(s, res.workspace),
            res.workspace.id,
          );
          if (res.directory) {
            next = upsertDirectoryState(next, res.directory);
          }
          return {
            ...next,
            activeWorkspaceId: res.workspace.id,
            ...resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, res.workspace.id),
            pendingDirtyLru: null,
          };
        });
        if (get().rightDrawerMode === 'browser') {
          get().activateWorkspaceBrowser(resolveBrowserWorkspaceKey(res.workspace.id));
        }
        await onHydrateWorkspace(res.workspace.id);
        if (res.evictedWorkspace) {
          notifyToast('info', `Worktree 已满，已清理「${res.evictedWorkspace.title}」`);
        }
        if (res.fallbackWarning) {
          notifyToast('warning', res.fallbackWarning);
        }
        notifyToast('success', `已恢复「${res.workspace.title}」`);
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: { kind: 'unarchive', workspaceId },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return;
        }
        notifyToast('error', err instanceof Error ? err.message : '恢复工作区失败');
      }
    },

    dismissPendingDirtyLru: () => set({ pendingDirtyLru: null }),

    resolveDirtyLruByEvicting: async (evictWorkspaceId) => {
      const pending = get().pendingDirtyLru;
      if (!pending) return;
      if (pending.action.kind === 'send') {
        const sent = await get().sendMessage(
          pending.action.sessionId,
          pending.action.text,
          pending.action.attachmentIds,
          evictWorkspaceId,
          pending.action.annotationIds,
          pending.action.webAnnotations,
        );
        if (sent) {
          get().setComposerText(pending.action.sessionId, '');
          get().clearComposerAttachments(pending.action.sessionId);
          if (pending.action.webAnnotations?.length) {
            const wsId = get().sessionsById[pending.action.sessionId]?.workspaceId;
            if (wsId) {
              get().consumeSubmittedWebAnnotations(
                wsId,
                pending.action.webAnnotations.map((g) => g.id),
              );
            }
          }
        }
      } else if (pending.action.kind === 'create-primary') {
        const created = await get().sendNewTabMessage(
          pending.action.workspaceId,
          pending.action.text,
          pending.action.attachmentIds,
          evictWorkspaceId,
          pending.action.webAnnotations,
        );
        if (created && pending.action.webAnnotations?.length) {
          get().consumeSubmittedWebAnnotations(
            pending.action.workspaceId,
            pending.action.webAnnotations.map((g) => g.id),
          );
        }
      } else if (pending.action.kind === 'side-send') {
        await get().sendSideMessage(
          pending.action.workspaceId,
          pending.action.parentSessionId,
          pending.action.text,
          evictWorkspaceId,
        );
      } else if (pending.action.kind === 'unarchive') {
        await get().unarchiveWorkspace(pending.action.workspaceId, evictWorkspaceId);
      } else if (pending.action.kind === 'create-workspace-setup') {
        await get().retryWorkspaceCreation(evictWorkspaceId);
      } else if (pending.action.kind === 'direct-send-queued') {
        await get().directSendQueuedMessage(
          pending.action.sessionId,
          pending.action.messageId,
          evictWorkspaceId,
        );
      } else {
        await get().selectWorkspace(pending.action.workspaceId, evictWorkspaceId);
      }
    },
  };
}
