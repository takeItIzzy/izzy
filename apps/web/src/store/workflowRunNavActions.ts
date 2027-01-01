import type { StoreApi } from 'zustand';
import { workflowApi } from '@/api/workflowApi';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import {
  resolveWorkflowsRightDrawerState,
  updateWorkflowsRightDrawerPref,
} from './rightDrawerPreferences';
import type { WorkbenchState } from './storeTypes';
import { upsertWorkflowRunState } from './workflowEntitiesReducer';
import type { WorkflowStoreActions } from './workflowStoreTypes';
import {
  buildCollapsePayload,
  buildTabFissionSignal,
  clearWorkspacePeekPatch,
  getWorkflowGroupChildSessions,
  resolveRememberedRunPath,
  resolveWorkspaceActiveRootRunId,
} from './workflowUxActions';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createWorkflowRunNavActions(
  set: StoreSet,
  get: StoreGet,
  syncSubscribedSessions?: () => void,
): Pick<
  WorkflowStoreActions,
  | 'openWorkflowTemplates'
  | 'selectWorkflowRunTab'
  | 'drillIntoWorkflowRun'
  | 'navigateWorkflowRunStack'
  | 'openWorkflowRunPath'
> {
  const openRunPath = (workspaceId: string, runPath: readonly string[]) => {
    const state = get();
    const validPath = runPath.filter((id) => Boolean(state.workflowRunsById[id]));
    if (validPath.length === 0) return;
    const rootRunId = validPath[0]!;
    const rootRun = state.workflowRunsById[rootRunId]!;
    const isArchived = state.workspacesById[workspaceId]?.status === 'archived';
    const prevActiveRootId = resolveWorkspaceActiveRootRunId(state, workspaceId);
    const collapse =
      prevActiveRootId && prevActiveRootId !== rootRunId
        ? buildCollapsePayload(state, workspaceId, prevActiveRootId)
        : undefined;
    const expand =
      prevActiveRootId !== rootRunId &&
      getWorkflowGroupChildSessions(state, workspaceId, rootRunId).length > 0
        ? { rootRunId, kind: 'expand' as const }
        : undefined;
    const fissionSignal = buildTabFissionSignal(workspaceId, { collapse, expand });

    set((s) => {
      const open = s.openWorkflowRunTabsByWorkspace[workspaceId] ?? [];
      const currentRoot = s.workflowRunsById[rootRunId] ?? rootRun;
      return {
        mainView: 'workspace',
        butlerPreviewArtifactId: null,
        activeWorkspaceId: workspaceId,
        ...(!isArchived
          ? {
              openWorkflowRunTabsByWorkspace: {
                ...s.openWorkflowRunTabsByWorkspace,
                [workspaceId]: open.includes(rootRunId) ? open : [...open, rootRunId],
              },
              ...(!currentRoot.tabOpen
                ? {
                    workflowRunsById: {
                      ...s.workflowRunsById,
                      [rootRunId]: { ...currentRoot, tabOpen: true },
                    },
                  }
                : {}),
            }
          : {}),
        activeWorkflowRunIdByWorkspace: {
          ...s.activeWorkflowRunIdByWorkspace,
          [workspaceId]: rootRunId,
        },
        workflowRunStackByWorkspace: {
          ...s.workflowRunStackByWorkspace,
          [workspaceId]: validPath,
        },
        rememberedRunStackByRoot: {
          ...s.rememberedRunStackByRoot,
          [rootRunId]: validPath,
        },
        ...clearWorkspacePeekPatch(s, workspaceId),
        ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
        workflowInspectorTarget: null,
        workflowStackedArtifactId: null,
        rightDrawerMode: 'closed',
        mainPaneCollapsed: false,
      };
    });
    syncSubscribedSessions?.();
    if (!isArchived && !rootRun.tabOpen) {
      void workflowApi
        .patchRunTab(rootRunId, { open: true })
        .then((res) => set((cur) => upsertWorkflowRunState(cur, res.run)))
        .catch(() => {});
    }
  };

  return {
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

    selectWorkflowRunTab: (workspaceId, runId) => {
      const state = get();
      const run = state.workflowRunsById[runId];
      if (!run) return;
      const path =
        run.parentRunId === null
          ? resolveRememberedRunPath(state.workflowRunsById, state.rememberedRunStackByRoot, runId)
          : selectRunAncestryPath(state.workflowRunsById, runId);
      openRunPath(workspaceId, path);
    },

    drillIntoWorkflowRun: (workspaceId, childRunId) => {
      const state = get();
      if (!state.workflowRunsById[childRunId]) return;
      openRunPath(workspaceId, selectRunAncestryPath(state.workflowRunsById, childRunId));
    },

    navigateWorkflowRunStack: (workspaceId, targetIndex) => {
      let changed = false;
      set((s) => {
        const currentStack = s.workflowRunStackByWorkspace[workspaceId];
        if (!currentStack || currentStack.length === 0) return s;
        changed = true;
        const clamped = Math.max(0, Math.min(targetIndex, currentStack.length - 1));
        const nextStack = currentStack.slice(0, clamped + 1);
        const rootRunId = nextStack[0];
        return {
          workflowRunStackByWorkspace: {
            ...s.workflowRunStackByWorkspace,
            [workspaceId]: nextStack,
          },
          ...(rootRunId
            ? {
                rememberedRunStackByRoot: {
                  ...s.rememberedRunStackByRoot,
                  [rootRunId]: nextStack,
                },
              }
            : {}),
          ...clearWorkspacePeekPatch(s, workspaceId),
          workflowInspectorTarget: null,
          workflowStackedArtifactId: null,
          ...(s.rightDrawerMode === 'workflow'
            ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
            : {}),
        };
      });
      if (changed) syncSubscribedSessions?.();
    },

    openWorkflowRunPath: openRunPath,
  };
}
