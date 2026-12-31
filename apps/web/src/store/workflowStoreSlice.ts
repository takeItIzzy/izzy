import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  upsertDirectoryState,
  upsertSessionsIntoState,
  upsertWorkspaceAndSession,
} from './entitiesSlice';
import {
  resolveWorkflowsRightDrawerState,
  resolveWorkspaceRightDrawerState,
  updateRightDrawerPrefsForMainCollapsed,
  updateWorkflowsRightDrawerPref,
} from './rightDrawerPreferences';
import { clearComposerAttachmentsForKeys } from './composerAttachmentsSlice';
import { clearDraftTabState } from './sessionTabsSlice';
import { resolveActiveMainSessionId, type WorkbenchState } from './storeTypes';
import {
  markWorkflowRunTabsClosed,
  upsertWorkflowRunsBatchState,
  upsertWorkflowRunState,
  upsertWorkflowTemplateState,
} from './workflowEntitiesReducer';
import { createWorkflowTemplateAndGraphActions } from './workflowGraphMutations';
import { createWorkflowRunNavActions } from './workflowRunNavActions';
import { INITIAL_WORKFLOW_STORE_STATE, type WorkflowStoreSlice } from './workflowStoreTypes';

export { applyWorkflowWsEventWithDrawer } from './workflowWsDrawer';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createWorkflowStoreSlice(set: StoreSet, get: StoreGet): WorkflowStoreSlice {
  return {
    ...INITIAL_WORKFLOW_STORE_STATE,
    ...createWorkflowTemplateAndGraphActions(set, get),
    ...createWorkflowRunNavActions(set, get),

    openWorkflowTemplates: () =>
      set((s) => {
        const nextTemplateId =
          s.activeWorkflowTemplateId && s.workflowsById[s.activeWorkflowTemplateId]
            ? s.activeWorkflowTemplateId
            : (s.workflowOrder[0] ?? null);
        const activeTpl = nextTemplateId ? s.workflowsById[nextTemplateId] : undefined;
        const target = s.workflowTemplateInspectorTarget;
        const preservedTarget =
          activeTpl && target
            ? target.type === 'node'
              ? activeTpl.graph.nodes.some((n) => n.id === target.id)
                ? target
                : null
              : activeTpl.graph.edges.some((e) => e.id === target.id)
                ? target
                : null
            : null;
        const resolved = resolveWorkflowsRightDrawerState(s.rightDrawerPrefs, Boolean(activeTpl));
        const nextPrefs =
          !activeTpl && s.rightDrawerPrefs.workflows.mode === 'workflow'
            ? updateWorkflowsRightDrawerPref(s.rightDrawerPrefs, { mode: 'closed' })
            : s.rightDrawerPrefs;
        return {
          mainView: 'workflows',
          butlerPreviewArtifactId: null,
          activeWorkflowTemplateId: nextTemplateId,
          workflowTemplateInspectorTarget: preservedTarget,
          workflowStackedArtifactId: null,
          rightDrawerMode: resolved.rightDrawerMode,
          mainPaneCollapsed: resolved.mainPaneCollapsed,
          rightDrawerPrefs: nextPrefs,
        };
      }),

    closeWorkflowRunTab: async (workspaceId, runId, scope = 'single') => {
      const state = get();
      const ws = state.workspacesById[workspaceId];
      if (ws?.status === 'archived') return;
      const openRunIds = (state.openWorkflowRunTabsByWorkspace[workspaceId] ?? []).filter((id) =>
        Boolean(state.workflowRunsById[id]),
      );
      const anchorIdx = openRunIds.indexOf(runId);
      if (anchorIdx === -1) return;
      const targetRunIds =
        scope === 'single'
          ? [runId]
          : scope === 'others'
            ? openRunIds.filter((id) => id !== runId)
            : openRunIds.slice(anchorIdx + 1);
      const targetSet = new Set(targetRunIds);
      const remainingRunIds = openRunIds.filter((id) => !targetSet.has(id));
      const closeSessionsAndDraft = scope !== 'single';
      const openSessionIds = closeSessionsAndDraft
        ? Object.values(state.sessionsById)
            .filter(
              (ses) =>
                ses.workspaceId === workspaceId &&
                (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
                ses.closedAt === undefined,
            )
            .map((ses) => ses.id)
        : [];
      const currentActiveRunId = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
      const nextActiveRunId =
        scope === 'single'
          ? currentActiveRunId === runId
            ? (openRunIds[anchorIdx + 1] ?? openRunIds[anchorIdx - 1] ?? null)
            : currentActiveRunId
          : scope === 'others'
            ? runId
            : currentActiveRunId !== null && remainingRunIds.includes(currentActiveRunId)
              ? currentActiveRunId
              : runId;
      set((s) => ({
        ...(closeSessionsAndDraft ? clearDraftTabState(s, workspaceId) : {}),
        ...markWorkflowRunTabsClosed(s, workspaceId, targetRunIds),
        activeWorkflowRunIdByWorkspace: {
          ...s.activeWorkflowRunIdByWorkspace,
          [workspaceId]: nextActiveRunId,
        },
        ...(nextActiveRunId !== currentActiveRunId
          ? {
              workflowRunStackByWorkspace: {
                ...s.workflowRunStackByWorkspace,
                [workspaceId]: nextActiveRunId ? [nextActiveRunId] : [],
              },
              workflowInspectorTarget: null,
              workflowStackedArtifactId: null,
              ...(s.rightDrawerMode === 'workflow'
                ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
                : {}),
            }
          : {}),
      }));
      const fallbackSesId =
        nextActiveRunId === null && !closeSessionsAndDraft
          ? resolveActiveMainSessionId({ ...get(), workspaceId })
          : null;
      if (fallbackSesId) void get().ensureSessionHydrated(fallbackSesId);
      await Promise.all([
        ...targetRunIds.map((id) =>
          workflowApi
            .patchRunTab(id, { open: false })
            .then((res) => set((cur) => upsertWorkflowRunState(cur, res.run)))
            .catch((err) =>
              notifyToast('error', err instanceof Error ? err.message : '关闭工作流标签页失败'),
            ),
        ),
        ...(closeSessionsAndDraft && openSessionIds.length > 0
          ? [get().closeSessionTab(openSessionIds[0]!, 'all')]
          : []),
      ]);
    },

    renameWorkflowRun: async (runId, name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      try {
        const res = await workflowApi.patchRun(runId, { name: trimmed });
        set((s) => upsertWorkflowRunState(s, res.run));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '重命名工作流失败');
      }
    },

    openWorkflowNodeSession: (sessionId) => {
      const ses = get().sessionsById[sessionId];
      if (!ses) return;
      set((s) => {
        const nextMode =
          s.mainView === 'butler'
            ? resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, ses.workspaceId).rightDrawerMode
            : s.rightDrawerMode === 'workflow'
              ? 'closed'
              : s.rightDrawerMode;
        const nextPrefs =
          nextMode !== 'closed' &&
          s.mainView === 'workspace' &&
          s.activeWorkspaceId === ses.workspaceId
            ? updateRightDrawerPrefsForMainCollapsed(s, false)
            : s.rightDrawerPrefs;
        return {
          mainView: 'workspace',
          butlerPreviewArtifactId: null,
          activeWorkspaceId: ses.workspaceId,
          activeWorkflowRunIdByWorkspace: {
            ...s.activeWorkflowRunIdByWorkspace,
            [ses.workspaceId]: null,
          },
          rightDrawerMode: nextMode,
          mainPaneCollapsed: false,
          ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
        };
      });
      if (ses.closedAt !== undefined) {
        void get().reopenSessionTab(sessionId);
      } else {
        void get().selectSessionTab(ses.workspaceId, sessionId);
      }
    },

    openWorkflowInspector: (target) =>
      set((s) => ({
        ...(s.mainView === 'workflows'
          ? {
              workflowTemplateInspectorTarget: target,
              rightDrawerPrefs:
                s.workflowOrder.length > 0
                  ? updateWorkflowsRightDrawerPref(s.rightDrawerPrefs, {
                      mode: 'workflow',
                      mainCollapsed: s.rightDrawerMode !== 'closed' && s.mainPaneCollapsed,
                    })
                  : s.rightDrawerPrefs,
            }
          : { workflowInspectorTarget: target }),
        workflowStackedArtifactId: null,
        rightDrawerMode: 'workflow',
      })),

    clearWorkflowInspectorSelection: () =>
      set((s) => ({
        ...(s.mainView === 'workflows'
          ? { workflowTemplateInspectorTarget: null }
          : { workflowInspectorTarget: null }),
        workflowStackedArtifactId: null,
      })),

    closeWorkflowInspector: () =>
      set((s) => ({
        ...(s.mainView === 'workflows'
          ? {
              workflowTemplateInspectorTarget: null,
              rightDrawerPrefs: updateWorkflowsRightDrawerPref(s.rightDrawerPrefs, {
                mode: 'closed',
              }),
            }
          : { workflowInspectorTarget: null }),
        workflowStackedArtifactId: null,
        ...(s.rightDrawerMode === 'workflow'
          ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
          : {}),
      })),
    openWorkflowStackedArtifact: (artifactId, nodeId) => {
      set(() => ({
        ...(nodeId ? { workflowInspectorTarget: { type: 'node', id: nodeId } } : {}),
        workflowStackedArtifactId: artifactId,
        rightDrawerMode: 'workflow',
      }));
      void get().ensureArtifactContent(artifactId);
    },
    closeWorkflowStackedArtifact: () => set({ workflowStackedArtifactId: null }),
    setSelectedNodeRoundSession: (runId, nodeId, sessionId) =>
      set((s) => ({
        selectedNodeRoundSessionByKey: {
          ...s.selectedNodeRoundSessionByKey,
          [`${runId}:${nodeId}`]: sessionId,
        },
      })),

    setDraftWorkflowId: (composerKey, workflowId) =>
      set((s) => ({
        draftWorkflowIdByComposerKey: {
          ...s.draftWorkflowIdByComposerKey,
          [composerKey]: workflowId,
        },
      })),

    launchWorkflowFromDraft: async ({
      workspaceId,
      directoryId,
      pendingDirectoryPath,
      templateId,
      goal,
      composerKey,
      attachmentIds = [],
    }) => {
      try {
        let resolvedDirId = directoryId;
        if (!workspaceId && !resolvedDirId && pendingDirectoryPath) {
          const { directory } = await daemonClient.addDirectory({ path: pendingDirectoryPath });
          resolvedDirId = directory.id;
          set((s) => upsertDirectoryState(s, directory));
          get().updateDraftComposerTarget({ kind: 'directory', directoryId: directory.id });
        }
        const res = await workflowApi.createRun({
          workspaceId,
          directoryId: resolvedDirId,
          templateId,
          goal,
          mode: 'start',
          attachmentIds: [...attachmentIds],
        });
        const landInSession = Boolean(res.landingSession);
        set((s) => {
          const merged = upsertWorkspaceAndSession(s, res.workspace, res.landingSession);
          const runState = upsertWorkflowRunState(s, res.run);
          return {
            ...merged,
            ...runState,
            mainView: 'workspace',
            butlerPreviewArtifactId: null,
            activeWorkspaceId: res.workspace.id,
            activeWorkflowRunIdByWorkspace: {
              ...runState.activeWorkflowRunIdByWorkspace,
              [res.workspace.id]: landInSession ? null : res.run.id,
            },
            workflowRunStackByWorkspace: {
              ...s.workflowRunStackByWorkspace,
              [res.workspace.id]: landInSession ? [] : [res.run.id],
            },
            ...(landInSession
              ? {
                  activeSessionIdByWorkspace: {
                    ...s.activeSessionIdByWorkspace,
                    [res.workspace.id]: res.landingSession!.id,
                  },
                }
              : {}),
            composerTextBySessionKey: { ...s.composerTextBySessionKey, [composerKey]: '' },
            ...clearComposerAttachmentsForKeys(s, [composerKey]),
            draftWorkflowIdByComposerKey: {
              ...s.draftWorkflowIdByComposerKey,
              [composerKey]: null,
            },
            workflowInspectorTarget: null,
            rightDrawerMode: 'closed',
            mainPaneCollapsed: false,
          };
        });
        if (landInSession && res.landingSession) {
          void get().selectSessionTab(res.workspace.id, res.landingSession.id);
        }
        notifyToast(
          'success',
          landInSession
            ? `已启动「${res.run.name}」，进入首节点对话`
            : `已启动「${res.run.name}」，首节点自动执行中`,
        );
        return res.run;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '启动工作流失败');
        return null;
      }
    },

    startDraftWorkflowRun: async (runId) => {
      try {
        const res = await workflowApi.startRun(runId);
        const landInSession = Boolean(res.landingSession);
        set((s) => {
          const nextSes = res.landingSession
            ? upsertSessionsIntoState(s, [res.landingSession])
            : {};
          const runState = upsertWorkflowRunState(s, res.run);
          return {
            ...nextSes,
            ...runState,
            mainView: 'workspace',
            butlerPreviewArtifactId: null,
            activeWorkspaceId: res.run.workspaceId,
            ...(s.mainView === 'butler'
              ? resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, res.run.workspaceId)
              : {}),
            activeWorkflowRunIdByWorkspace: {
              ...runState.activeWorkflowRunIdByWorkspace,
              [res.run.workspaceId]: landInSession ? null : res.run.id,
            },
            workflowRunStackByWorkspace: {
              ...s.workflowRunStackByWorkspace,
              [res.run.workspaceId]: landInSession ? [] : [res.run.id],
            },
            ...(landInSession
              ? {
                  activeSessionIdByWorkspace: {
                    ...s.activeSessionIdByWorkspace,
                    [res.run.workspaceId]: res.landingSession!.id,
                  },
                }
              : {}),
          };
        });
        if (landInSession && res.landingSession) {
          void get().selectSessionTab(res.run.workspaceId, res.landingSession.id);
        }
        notifyToast('success', `已开始运行「${res.run.name}」`);
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '开始运行失败');
      }
    },

    saveWorkflowRunAsTemplate: async (runId) => {
      try {
        const res = await workflowApi.saveRunAsTemplate(runId);
        set((s) => ({
          ...upsertWorkflowTemplateState(s, res.template),
          ...upsertWorkflowRunState(s, res.run),
        }));
        notifyToast('success', `已存为模板「${res.template.name}」`);
        return res.template.id;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '存为模板失败');
        return null;
      }
    },

    openAdoptWorkflowDialog: (sessionId) => set({ adoptWorkflowSessionId: sessionId }),
    closeAdoptWorkflowDialog: () => set({ adoptWorkflowSessionId: null }),

    adoptSessionIntoWorkflow: async (input) => {
      try {
        const res = await workflowApi.adoptSession(input);
        set((s) => {
          const sesState = upsertSessionsIntoState(s, [res.session]);
          const runState = upsertWorkflowRunState(s, res.run);
          return {
            ...sesState,
            ...runState,
            adoptWorkflowSessionId: null,
            activeWorkflowRunIdByWorkspace: {
              ...runState.activeWorkflowRunIdByWorkspace,
              [res.run.workspaceId]: res.run.id,
            },
            workflowRunStackByWorkspace: {
              ...s.workflowRunStackByWorkspace,
              [res.run.workspaceId]: [res.run.id],
            },
            workflowInspectorTarget: null,
            rightDrawerMode: 'closed',
            mainPaneCollapsed: false,
          };
        });
        notifyToast('success', `已接入「${res.run.name}」`);
        return res.run;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '接入工作流失败');
        return null;
      }
    },

    advanceWorkflowRun: async (runId, explicitEdgeId) => {
      try {
        const res = await workflowApi.advanceRun(
          runId,
          explicitEdgeId ? { edgeId: explicitEdgeId } : {},
        );
        set((s) => upsertWorkflowRunState(s, res.run));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '推进工作流失败');
      }
    },

    togglePauseWorkflowRun: async (runId) => {
      const run = get().workflowRunsById[runId];
      if (!run) return;
      try {
        const res =
          run.status === 'paused' || run.status === 'error'
            ? await workflowApi.resumeRun(runId)
            : await workflowApi.pauseRun(runId);
        set((s) => upsertWorkflowRunsBatchState(s, res.affectedRuns ?? [res.run]));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '切换运行状态失败');
      }
    },

    terminateWorkflowRun: async (runId) => {
      try {
        const res = await workflowApi.terminateRun(runId);
        set((s) => upsertWorkflowRunsBatchState(s, res.affectedRuns ?? [res.run]));
        notifyToast('info', '已终止工作流运行');
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '终止运行失败');
      }
    },

    retryWorkflowRunNode: async (runId) => {
      const run = get().workflowRunsById[runId];
      if (!run || !run.currentNodeId) return;
      const sessionIds = run.nodeStates[run.currentNodeId]?.sessionIds ?? [];
      const latestSid = sessionIds[sessionIds.length - 1];
      if (!latestSid) return;
      await get().resumeSession(latestSid);
    },

    resolveWorkflowRunLimit: async (runId, action, branchEdgeId) => {
      try {
        const res = await workflowApi.resolveLimit(runId, {
          action,
          ...(branchEdgeId ? { branchEdgeId } : {}),
        });
        set((s) => upsertWorkflowRunsBatchState(s, res.affectedRuns ?? [res.run]));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '裁决上限失败');
      }
    },
  };
}
