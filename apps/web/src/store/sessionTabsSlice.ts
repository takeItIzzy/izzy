import type { DirtyLruConflictDetails } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { reportSessionRead } from '@/api/wsSessionBridge';
import { clearComposerAttachmentsForKeys } from './composerAttachmentsSlice';
import {
  clearDraftTabState,
  DRAFT_WORKSPACE_COMPOSER_KEY,
  draftTabComposerKey,
} from './draftTabHelpers';
import {
  clearSessionUnread,
  mergeSendTurnResult,
  upsertSessionsIntoState,
  upsertWorkspaceAndSession,
} from './entitiesSlice';
import { markSessionReadOptimistic } from './sessionReadReducer';
import { updateRightDrawerPrefsForMainCollapsed } from './rightDrawerPreferences';
import { markWorkflowRunTabsClosed, upsertWorkflowRunState } from './workflowEntitiesReducer';
import {
  resolveActiveMainSessionId,
  resolveDraftModel,
  saveModelPreference,
  selectOpenMainTabSessions,
  type ModelPreference,
  type WorkbenchState,
} from './storeTypes';
import { executeCloseRightFreeSessions, resolveFreeSessionClosePlan } from './workflowTabMutations';
import {
  clearMatchingPreviewSession,
  clearWorkflowTabGroupPreviews,
  clearWorkspacePeekPatch,
  computeLeaveWorkflowGroupFissionSignal,
  computeSessionSelectFissionSignal,
} from './workflowUxActions';

export { clearDraftTabState, DRAFT_WORKSPACE_COMPOSER_KEY, draftTabComposerKey };

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createSessionTabsSliceActions(
  set: StoreSet,
  get: StoreGet,
  onHydrateSession: (sessionId: string) => Promise<void>,
  onSyncSessions: () => void,
  onGetPinnedSessionIds: () => readonly string[],
): Pick<
  WorkbenchState,
  | 'selectSessionTab'
  | 'openDraftTab'
  | 'closeDraftTab'
  | 'setDraftTabModel'
  | 'setComposerText'
  | 'sendNewTabMessage'
  | 'renameSession'
  | 'closeSessionTab'
  | 'reopenSessionTab'
> {
  return {
    selectSessionTab: async (workspaceId, sessionId) => {
      const state = get();
      const ws = state.workspacesById[workspaceId];
      const ses = state.sessionsById[sessionId];
      if (!ws || !ses || ses.workspaceId !== workspaceId || ses.kind === 'side') {
        return;
      }

      if (ws.status === 'active' && ses.closedAt !== undefined) {
        await get().reopenSessionTab(sessionId);
        return;
      }

      const fissionSignal = computeSessionSelectFissionSignal(state, workspaceId, ses);
      let seqToReport: number | null = null;
      set((s) => {
        const { nextState, seqToReport: nextSeq } = markSessionReadOptimistic(s, sessionId);
        seqToReport = nextSeq;
        const nextPrefs =
          s.mainView === 'workspace' && s.activeWorkspaceId === workspaceId
            ? updateRightDrawerPrefsForMainCollapsed(s, false)
            : s.rightDrawerPrefs;
        return {
          ...nextState,
          ...clearWorkspacePeekPatch(s, workspaceId),
          ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
          activeSessionIdByWorkspace: {
            ...s.activeSessionIdByWorkspace,
            [workspaceId]: sessionId,
          },
          activeWorkflowRunIdByWorkspace: {
            ...s.activeWorkflowRunIdByWorkspace,
            [workspaceId]: null,
          },
          mainPaneCollapsed: false,
          ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
          activeAnnotationPopover: null,
        };
      });
      if (seqToReport !== null) {
        reportSessionRead(sessionId, seqToReport);
      }
      onSyncSessions();
      await onHydrateSession(sessionId);

      if (ws.status === 'active' && ws.activeSessionId !== sessionId) {
        try {
          const res = await daemonClient.patchWorkspace(workspaceId, {
            activeSessionId: sessionId,
          });
          set((s) => upsertWorkspaceAndSession(s, res.workspace));
        } catch {
          // Non-fatal persistence miss; keep UI selection intact
        }
      }
    },

    openDraftTab: (workspaceId) => {
      const state = get();
      const ws = state.workspacesById[workspaceId];
      if (!ws || ws.status === 'archived') return;

      const existingDraft = state.draftTabByWorkspace[workspaceId];
      const activeMainId = resolveActiveMainSessionId({ ...state, workspaceId });
      const activeSes = activeMainId ? state.sessionsById[activeMainId] : undefined;
      const preferred =
        existingDraft ??
        state.lastSelectedModel ??
        (activeSes
          ? {
              provider: activeSes.provider,
              modelId: activeSes.modelId,
              thinkingLevel: activeSes.thinkingLevel,
            }
          : state.draftComposer);
      const resolvedModel = resolveDraftModel(state.models, preferred);
      const fissionSignal = computeLeaveWorkflowGroupFissionSignal(state, workspaceId);

      set((s) => {
        const nextPrefs =
          s.mainView === 'workspace' && s.activeWorkspaceId === workspaceId
            ? updateRightDrawerPrefsForMainCollapsed(s, false)
            : s.rightDrawerPrefs;
        return {
          ...clearWorkspacePeekPatch(s, workspaceId),
          ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
          draftTabByWorkspace: {
            ...s.draftTabByWorkspace,
            [workspaceId]: {
              open: true,
              ...resolvedModel,
            },
          },
          activeSessionIdByWorkspace: {
            ...s.activeSessionIdByWorkspace,
            [workspaceId]: null,
          },
          activeWorkflowRunIdByWorkspace: {
            ...s.activeWorkflowRunIdByWorkspace,
            [workspaceId]: null,
          },
          mainPaneCollapsed: false,
          ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
          activeAnnotationPopover: null,
          pendingDirtyLru: null,
        };
      });
      onSyncSessions();
    },

    closeDraftTab: (workspaceId) => {
      const state = get();
      const openSessionIds = selectOpenMainTabSessions({
        workspaceId,
        sessionsById: state.sessionsById,
        primarySessionIdsByWorkspace: state.primarySessionIdsByWorkspace,
      }).map((s) => s.id);
      const openWorkflowRunIds = (state.openWorkflowRunTabsByWorkspace[workspaceId] ?? []).filter(
        (id) => Boolean(state.workflowRunsById[id]),
      );
      if (openSessionIds.length === 0 && openWorkflowRunIds.length === 0) return;

      const currentActiveSessionId = resolveActiveMainSessionId({ ...state, workspaceId });
      const activeRunId = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
      const currentActiveRunId =
        activeRunId && openWorkflowRunIds.includes(activeRunId) ? activeRunId : null;
      const isDraftActive = currentActiveSessionId === null && currentActiveRunId === null;

      set((s) => clearDraftTabState(s, workspaceId));

      if (isDraftActive) {
        const fallbackSessionId = openSessionIds[openSessionIds.length - 1];
        if (fallbackSessionId) {
          void get().selectSessionTab(workspaceId, fallbackSessionId);
        } else {
          const fallbackRunId = openWorkflowRunIds[openWorkflowRunIds.length - 1]!;
          get().selectWorkflowRunTab(workspaceId, fallbackRunId);
        }
      }
    },

    setDraftTabModel: (workspaceId, provider, modelId, thinkingLevel) => {
      const pref: ModelPreference = { provider, modelId, thinkingLevel };
      saveModelPreference(pref);
      set((s) => ({
        lastSelectedModel: pref,
        draftTabByWorkspace: {
          ...s.draftTabByWorkspace,
          [workspaceId]: {
            open: s.draftTabByWorkspace[workspaceId]?.open ?? true,
            ...pref,
          },
        },
      }));
    },

    setComposerText: (composerKey, text) => {
      set((s) => {
        const prev = s.composerTextBySessionKey[composerKey] ?? '';
        if (prev === text) return s;
        const nextTexts = { ...s.composerTextBySessionKey };
        if (text) {
          nextTexts[composerKey] = text;
        } else {
          delete nextTexts[composerKey];
        }
        return { composerTextBySessionKey: nextTexts };
      });
    },

    sendNewTabMessage: async (
      workspaceId,
      text,
      attachmentIds = [],
      forceEvictWorkspaceId,
      webAnnotations = [],
    ) => {
      const state = get();
      const draftTab = state.draftTabByWorkspace[workspaceId];
      const pref = resolveDraftModel(
        state.models,
        draftTab ?? state.lastSelectedModel ?? state.draftComposer,
      );

      try {
        const shareCommentIds = [...(state.stagedShareCommentIdsByWorkspace[workspaceId] ?? [])];
        const res = await daemonClient.createPrimarySession(workspaceId, {
          provider: pref.provider,
          modelId: pref.modelId,
          thinkingLevel: pref.thinkingLevel,
          text,
          attachmentIds: [...attachmentIds],
          ...(webAnnotations.length > 0 ? { webAnnotations: [...webAnnotations] } : {}),
          ...(shareCommentIds.length > 0 ? { shareCommentIds } : {}),
          ...(forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {}),
        });
        if (shareCommentIds.length > 0) {
          get().clearStagedShareComments(workspaceId);
        }

        saveModelPreference(pref);
        set((s) => {
          const pinned = new Set([...onGetPinnedSessionIds(), res.session.id]);
          const merged = mergeSendTurnResult(s, res.session.id, res, [...pinned]);
          const nextDraftTabs = { ...s.draftTabByWorkspace };
          delete nextDraftTabs[workspaceId];
          const composerKey = draftTabComposerKey(workspaceId);
          const nextTexts = { ...s.composerTextBySessionKey };
          delete nextTexts[composerKey];
          return {
            ...merged,
            lastSelectedModel: pref,
            draftTabByWorkspace: nextDraftTabs,
            composerTextBySessionKey: nextTexts,
            ...clearComposerAttachmentsForKeys(s, [composerKey]),
            activeSessionIdByWorkspace: {
              ...s.activeSessionIdByWorkspace,
              [workspaceId]: res.session.id,
            },
            pendingDirtyLru: null,
          };
        });
        onSyncSessions();
        return true;
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: {
                kind: 'create-primary',
                workspaceId,
                text,
                attachmentIds,
                ...(webAnnotations.length > 0 ? { webAnnotations } : {}),
              },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return false;
        }
        notifyToast('error', err instanceof Error ? err.message : '新建会话失败');
        return false;
      }
    },

    renameSession: async (sessionId, title) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      try {
        const { session } = await daemonClient.patchSession(sessionId, { title: trimmed });
        set((s) => upsertSessionsIntoState(s, [session]));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '重命名会话失败');
      }
    },

    closeSessionTab: async (sessionId, scope = 'single') => {
      const state = get();
      const ses = state.sessionsById[sessionId];
      const ws = ses ? state.workspacesById[ses.workspaceId] : undefined;
      const isOthers = scope === 'others';
      if (isOthers && (!ses || !ws || ws.status === 'archived')) return;

      const freeClosePlan =
        ses && (isOthers || scope === 'right')
          ? resolveFreeSessionClosePlan(state, sessionId, scope)
          : null;
      const patchWfTabs = isOthers && freeClosePlan ? freeClosePlan.patchWfTabs : [];
      const previewGroupIds = isOthers && freeClosePlan ? freeClosePlan.visibleGroupRootIds : [];
      const wasDraftActive = Boolean(
        scope === 'right' &&
        ses &&
        ws?.status === 'active' &&
        (state.activeWorkflowRunIdByWorkspace[ses.workspaceId] ?? null) === null &&
        resolveActiveMainSessionId({ ...state, workspaceId: ses.workspaceId }) === null,
      );

      if (isOthers && ses) {
        const wsId = ses.workspaceId;
        set((s) => ({
          ...clearDraftTabState(s, wsId),
          ...markWorkflowRunTabsClosed(s, wsId, patchWfTabs),
          ...clearWorkflowTabGroupPreviews(s, wsId, previewGroupIds),
          ...clearWorkspacePeekPatch(s, wsId),
          activeWorkflowRunIdByWorkspace: { ...s.activeWorkflowRunIdByWorkspace, [wsId]: null },
          activeSessionIdByWorkspace: { ...s.activeSessionIdByWorkspace, [wsId]: sessionId },
          activeAnnotationPopover: null,
          ...(s.rightDrawerMode === 'workflow'
            ? {
                workflowInspectorTarget: null,
                workflowStackedArtifactId: null,
                rightDrawerMode: 'closed' as const,
                mainPaneCollapsed: false,
              }
            : {}),
        }));
      } else if (scope === 'right' && ses && ws?.status === 'active') {
        set((s) => clearDraftTabState(s, ses.workspaceId));
        if (freeClosePlan?.isFreeSession) {
          await executeCloseRightFreeSessions({
            set,
            get,
            workspaceId: ses.workspaceId,
            anchorSessionId: sessionId,
            rightFreeSessionIds: freeClosePlan.rightFreeSessionIds,
            wasDraftActive,
            onSyncSessions,
            onHydrateSession,
          });
          return;
        }
      }

      try {
        const [res] = await Promise.all([
          daemonClient.closeSession(sessionId, { scope }),
          ...patchWfTabs.map((rid) =>
            workflowApi
              .patchRunTab(rid, { open: false })
              .then((r) => set((cur) => upsertWorkflowRunState(cur, r.run)))
              .catch((err) => {
                notifyToast('error', err instanceof Error ? err.message : '关闭工作流标签页失败');
              }),
          ),
        ]);
        const closedIds = res.closedSessions.map((c) => c.id);
        const wsId = res.workspace.id;
        const nextActiveSessionId = isOthers
          ? (res.workspace.activeSessionId ?? sessionId)
          : scope === 'right' && wasDraftActive && !res.workspace.activeSessionId
            ? sessionId
            : res.workspace.activeSessionId;
        set((s) => {
          let next = upsertSessionsIntoState(s, res.closedSessions);
          for (const cid of closedIds) next = clearSessionUnread(next, cid);
          next = upsertWorkspaceAndSession(next, res.workspace);
          if (nextActiveSessionId) next = clearSessionUnread(next, nextActiveSessionId);
          const openWfRunIds = (s.openWorkflowRunTabsByWorkspace[wsId] ?? []).filter((id) =>
            Boolean(s.workflowRunsById[id]),
          );
          const fallbackToWf =
            scope === 'single' &&
            nextActiveSessionId === null &&
            !s.draftTabByWorkspace[wsId]?.open &&
            (s.activeWorkflowRunIdByWorkspace[wsId] ?? null) === null &&
            openWfRunIds.length > 0;
          return {
            ...next,
            activeSessionIdByWorkspace: {
              ...s.activeSessionIdByWorkspace,
              [wsId]: nextActiveSessionId,
            },
            ...(isOthers || fallbackToWf
              ? {
                  activeWorkflowRunIdByWorkspace: {
                    ...s.activeWorkflowRunIdByWorkspace,
                    [wsId]: isOthers ? null : openWfRunIds[openWfRunIds.length - 1]!,
                  },
                }
              : {}),
            activeAnnotationPopover: null,
          };
        });
        onSyncSessions();
        if (nextActiveSessionId) await onHydrateSession(nextActiveSessionId);
        const shouldPatchActive =
          res.workspace.status === 'active' &&
          ((isOthers && res.workspace.activeSessionId !== sessionId) ||
            (scope === 'right' && wasDraftActive && !res.workspace.activeSessionId));
        if (shouldPatchActive) {
          try {
            const patched = await daemonClient.patchWorkspace(wsId, { activeSessionId: sessionId });
            set((s) => upsertWorkspaceAndSession(s, patched.workspace));
          } catch {
            // Non-fatal persistence miss; keep UI selection intact
          }
        }
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '关闭标签页失败');
      }
    },

    reopenSessionTab: async (sessionId) => {
      try {
        const res = await daemonClient.reopenSession(sessionId);
        const fissionSignal = computeSessionSelectFissionSignal(
          get(),
          res.workspace.id,
          res.session,
        );
        let seqToReport: number | null = null;
        set((s) => {
          const { nextState, seqToReport: nextSeq } = markSessionReadOptimistic(s, res.session.id);
          seqToReport = nextSeq;
          const next = upsertWorkspaceAndSession(nextState, res.workspace, res.session);
          const nextPrefs =
            s.mainView === 'workspace' && s.activeWorkspaceId === res.workspace.id
              ? updateRightDrawerPrefsForMainCollapsed(s, false)
              : s.rightDrawerPrefs;
          return {
            ...next,
            ...clearMatchingPreviewSession(s, res.workspace.id, res.session.id),
            ...clearWorkspacePeekPatch(s, res.workspace.id),
            ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
            activeSessionIdByWorkspace: {
              ...s.activeSessionIdByWorkspace,
              [res.workspace.id]: res.session.id,
            },
            activeWorkflowRunIdByWorkspace: {
              ...s.activeWorkflowRunIdByWorkspace,
              [res.workspace.id]: null,
            },
            mainPaneCollapsed: false,
            ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
            activeAnnotationPopover: null,
          };
        });
        if (seqToReport !== null) {
          reportSessionRead(res.session.id, seqToReport);
        }
        onSyncSessions();
        await onHydrateSession(res.session.id);
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '恢复会话失败');
      }
    },
  };
}
