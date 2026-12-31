import type { StoreApi } from 'zustand';
import { workflowApi } from '@/api/workflowApi';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import type { WorkbenchState } from './storeTypes';
import { upsertWorkflowRunState } from './workflowEntitiesReducer';
import type { WorkflowStoreActions } from './workflowStoreTypes';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createWorkflowRunNavActions(
  set: StoreSet,
  get: StoreGet,
): Pick<
  WorkflowStoreActions,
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
        workflowInspectorTarget: null,
        workflowStackedArtifactId: null,
        rightDrawerMode: 'closed',
        mainPaneCollapsed: false,
      };
    });
    if (!isArchived && !rootRun.tabOpen) {
      void workflowApi
        .patchRunTab(rootRunId, { open: true })
        .then((res) => set((cur) => upsertWorkflowRunState(cur, res.run)))
        .catch(() => {});
    }
  };

  return {
    selectWorkflowRunTab: (workspaceId, runId) => {
      const state = get();
      if (!state.workflowRunsById[runId]) return;
      openRunPath(workspaceId, selectRunAncestryPath(state.workflowRunsById, runId));
    },

    drillIntoWorkflowRun: (workspaceId, childRunId) => {
      const state = get();
      if (!state.workflowRunsById[childRunId]) return;
      openRunPath(workspaceId, selectRunAncestryPath(state.workflowRunsById, childRunId));
    },

    navigateWorkflowRunStack: (workspaceId, targetIndex) =>
      set((s) => {
        const currentStack = s.workflowRunStackByWorkspace[workspaceId];
        if (!currentStack || currentStack.length === 0) return s;
        const clamped = Math.max(0, Math.min(targetIndex, currentStack.length - 1));
        return {
          workflowRunStackByWorkspace: {
            ...s.workflowRunStackByWorkspace,
            [workspaceId]: currentStack.slice(0, clamped + 1),
          },
          workflowInspectorTarget: null,
          workflowStackedArtifactId: null,
          ...(s.rightDrawerMode === 'workflow'
            ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
            : {}),
        };
      }),

    openWorkflowRunPath: openRunPath,
  };
}
