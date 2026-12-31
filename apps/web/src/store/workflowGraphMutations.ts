import { WorkflowReferenceConflictDetailsSchema, type WorkflowGraph } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { DaemonApiError } from '@/api/httpTransport';
import { workflowApi } from '@/api/workflowApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { isSubworkflowCandidateInvalid } from '@/features/workflows/workflowTemplateHierarchy';
import { updateWorkflowsRightDrawerPref } from './rightDrawerPreferences';
import { DRAFT_WORKSPACE_COMPOSER_KEY } from './sessionTabsSlice';
import { resolveDraftModel, type WorkbenchState } from './storeTypes';
import {
  removeWorkflowTemplateState,
  resolveDisplayedWorkflowRunId,
  upsertWorkflowRunState,
  upsertWorkflowTemplateState,
} from './workflowEntitiesReducer';
import {
  addEdgeToGraph,
  addExitToGraph,
  buildNewNodeGraph,
  buildNewSubworkflowNodeGraph,
  cloneGraph,
  deleteEdgeFromGraph,
  deleteExitFromGraph,
  deleteNodeFromGraph,
  updateEdgeInGraph,
  updateExitInGraph,
  updateNodeInGraph,
} from './workflowGraphPureOps';
import type { WorkflowGraphScope, WorkflowStoreActions } from './workflowStoreTypes';

export {
  addEdgeToGraph,
  addExitToGraph,
  buildNewNodeGraph,
  buildNewSubworkflowNodeGraph,
  cloneGraph,
  deleteEdgeFromGraph,
  deleteExitFromGraph,
  deleteNodeFromGraph,
  updateEdgeInGraph,
  updateExitInGraph,
  updateNodeInGraph,
};

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

function formatWorkflowApiError(err: unknown, fallback: string): string {
  if (
    err instanceof DaemonApiError &&
    (err.code === 'WORKFLOW_TEMPLATE_IN_USE' || err.code === 'WORKFLOW_EXIT_IN_USE')
  ) {
    const parsed = WorkflowReferenceConflictDetailsSchema.safeParse(err.details);
    if (parsed.success && parsed.data.referencedBy.length > 0) {
      const names = parsed.data.referencedBy.map((r) => r.name).join('、');
      return err.code === 'WORKFLOW_TEMPLATE_IN_USE'
        ? `无法删除：仍被模板「${names}」引用`
        : `无法删除出口：仍被模板「${names}」的连线绑定`;
    }
  }
  return err instanceof Error ? err.message : fallback;
}

export type TemplateAndGraphActions = Pick<
  WorkflowStoreActions,
  | 'selectWorkflowTemplate'
  | 'drillIntoWorkflowTemplate'
  | 'navigateWorkflowTemplateStack'
  | 'createWorkflowTemplate'
  | 'updateWorkflowTemplateMeta'
  | 'duplicateWorkflowTemplate'
  | 'deleteWorkflowTemplate'
  | 'useWorkflowTemplate'
  | 'addWorkflowNode'
  | 'addWorkflowSubworkflowNode'
  | 'updateWorkflowNode'
  | 'deleteWorkflowNode'
  | 'addWorkflowExit'
  | 'updateWorkflowExit'
  | 'deleteWorkflowExit'
  | 'openAddEdgeDialog'
  | 'closeAddEdgeDialog'
  | 'addWorkflowEdge'
  | 'updateWorkflowEdge'
  | 'deleteWorkflowEdge'
>;

export function createWorkflowTemplateAndGraphActions(
  set: StoreSet,
  get: StoreGet,
): TemplateAndGraphActions {
  const graphPatchSeqByKey = new Map<string, number>();

  const nextSeq = (key: string): number => {
    const next = (graphPatchSeqByKey.get(key) ?? 0) + 1;
    graphPatchSeqByKey.set(key, next);
    return next;
  };

  const persistScopedGraph = async (
    scope: WorkflowGraphScope,
    updater: (graph: WorkflowGraph) => WorkflowGraph,
    onSuccess?: () => void,
  ) => {
    const s = get();
    if (scope === 'template') {
      const tplId = s.activeWorkflowTemplateId;
      const tpl = tplId ? s.workflowsById[tplId] : undefined;
      if (!tpl) return;
      const key = `template:${tpl.id}`;
      const seq = nextSeq(key);
      const prev = tpl;
      const nextGraph = updater(tpl.graph);
      set((cur) => upsertWorkflowTemplateState(cur, { ...tpl, graph: nextGraph }));
      try {
        const res = await workflowApi.patchTemplate(tpl.id, { graph: nextGraph });
        if (graphPatchSeqByKey.get(key) === seq) {
          set((cur) => upsertWorkflowTemplateState(cur, res.template));
          onSuccess?.();
        }
      } catch (err) {
        if (graphPatchSeqByKey.get(key) === seq) {
          set((cur) => upsertWorkflowTemplateState(cur, prev));
        }
        notifyToast('error', formatWorkflowApiError(err, '更新模板失败'));
      }
      return;
    }

    const wsId = s.activeWorkspaceId;
    const runId = resolveDisplayedWorkflowRunId(s, wsId);
    const run = runId ? s.workflowRunsById[runId] : undefined;
    if (!run) return;
    const key = `instance:${run.id}`;
    const seq = nextSeq(key);
    const prev = run;
    const nextGraph = updater(run.graph);
    set((cur) => upsertWorkflowRunState(cur, { ...run, graph: nextGraph }));
    try {
      const res = await workflowApi.patchRunGraph(run.id, { graph: nextGraph });
      if (graphPatchSeqByKey.get(key) === seq) {
        set((cur) => upsertWorkflowRunState(cur, res.run));
        onSuccess?.();
      }
    } catch (err) {
      if (graphPatchSeqByKey.get(key) === seq) {
        set((cur) => upsertWorkflowRunState(cur, prev, { force: true }));
      }
      notifyToast('error', formatWorkflowApiError(err, '更新流程图失败'));
    }
  };

  return {
    selectWorkflowTemplate: (templateId) =>
      set({
        activeWorkflowTemplateId: templateId,
        workflowTemplateStack: [templateId],
        workflowTemplateInspectorTarget: null,
        workflowStackedArtifactId: null,
      }),

    drillIntoWorkflowTemplate: (templateId) =>
      set((s) => {
        if (!s.workflowsById[templateId]) return s;
        const base =
          s.workflowTemplateStack.length > 0
            ? s.workflowTemplateStack
            : s.activeWorkflowTemplateId
              ? [s.activeWorkflowTemplateId]
              : [];
        const existingIdx = base.indexOf(templateId);
        const nextStack = existingIdx >= 0 ? base.slice(0, existingIdx + 1) : [...base, templateId];
        return {
          activeWorkflowTemplateId: templateId,
          workflowTemplateStack: nextStack,
          workflowTemplateInspectorTarget: null,
          workflowStackedArtifactId: null,
        };
      }),

    navigateWorkflowTemplateStack: (targetIndex) =>
      set((s) => {
        if (s.workflowTemplateStack.length === 0) return s;
        const clamped = Math.max(0, Math.min(targetIndex, s.workflowTemplateStack.length - 1));
        const nextStack = s.workflowTemplateStack.slice(0, clamped + 1);
        const nextId = nextStack[nextStack.length - 1] ?? s.activeWorkflowTemplateId;
        return {
          activeWorkflowTemplateId: nextId,
          workflowTemplateStack: nextStack,
          workflowTemplateInspectorTarget: null,
          workflowStackedArtifactId: null,
        };
      }),

    createWorkflowTemplate: async () => {
      const s = get();
      const model = resolveDraftModel(s.models, s.lastSelectedModel ?? s.draftComposer);
      try {
        const res = await workflowApi.createTemplate({
          name: '未命名工作流',
          description: '自定义流程模板',
          graph: {
            nodes: [
              {
                id: 'n_plan',
                kind: 'agent',
                title: '方案沟通',
                mode: 'manual',
                reentry: 'reuse',
                provider: model.provider,
                modelId: model.modelId,
                thinkingLevel: model.thinkingLevel,
                sop: '明确本次任务范围与预期产物。',
              },
              {
                id: 'n_exec',
                kind: 'agent',
                title: '执行交付',
                mode: 'auto',
                reentry: 'reuse',
                provider: model.provider,
                modelId: model.modelId,
                thinkingLevel: model.thinkingLevel,
                sop: '依据方案完成执行并汇报结果。',
              },
            ],
            edges: [
              {
                id: 'e_go',
                from: 'n_plan',
                to: 'n_exec',
                label: '定稿推进',
                maxTraversals: null,
                onLimitReached: 'pause',
              },
            ],
          },
        });
        set((cur) => ({
          ...upsertWorkflowTemplateState(cur, res.template),
          activeWorkflowTemplateId: res.template.id,
          workflowTemplateStack: [res.template.id],
          workflowTemplateInspectorTarget: null,
          workflowStackedArtifactId: null,
          rightDrawerMode: 'workflow',
          rightDrawerPrefs:
            cur.mainView === 'workflows'
              ? updateWorkflowsRightDrawerPref(cur.rightDrawerPrefs, {
                  mode: 'workflow',
                  mainCollapsed: cur.rightDrawerMode !== 'closed' && cur.mainPaneCollapsed,
                })
              : cur.rightDrawerPrefs,
        }));
        notifyToast('success', '已新建工作流模板');
      } catch (err) {
        notifyToast('error', formatWorkflowApiError(err, '新建模板失败'));
      }
    },

    updateWorkflowTemplateMeta: async (templateId, patch) => {
      const tpl = get().workflowsById[templateId];
      if (!tpl) return;
      const body: { name?: string; description?: string } = {};
      if (patch.name !== undefined) {
        const trimmed = patch.name.trim();
        if (!trimmed) return;
        if (trimmed !== tpl.name) body.name = trimmed;
      }
      if (patch.description !== undefined && patch.description !== tpl.description) {
        body.description = patch.description;
      }
      if (body.name === undefined && body.description === undefined) return;
      const key = `template:${tpl.id}`;
      const seq = nextSeq(key);
      const prev = tpl;
      set((cur) => upsertWorkflowTemplateState(cur, { ...tpl, ...body }));
      try {
        const res = await workflowApi.patchTemplate(templateId, body);
        if (graphPatchSeqByKey.get(key) === seq) {
          set((cur) => upsertWorkflowTemplateState(cur, res.template));
        }
      } catch (err) {
        if (graphPatchSeqByKey.get(key) === seq) {
          set((cur) => upsertWorkflowTemplateState(cur, prev));
        }
        notifyToast('error', formatWorkflowApiError(err, '更新模板失败'));
      }
    },

    duplicateWorkflowTemplate: async (templateId) => {
      try {
        const res = await workflowApi.duplicateTemplate(templateId);
        set((cur) => ({
          ...upsertWorkflowTemplateState(cur, res.template),
          activeWorkflowTemplateId: res.template.id,
          workflowTemplateStack: [res.template.id],
          workflowTemplateInspectorTarget: null,
          workflowStackedArtifactId: null,
        }));
        notifyToast('success', '已复制模板');
      } catch (err) {
        notifyToast('error', formatWorkflowApiError(err, '复制模板失败'));
      }
    },

    deleteWorkflowTemplate: async (templateId) => {
      try {
        await workflowApi.deleteTemplate(templateId);
        set((cur) => {
          const next = removeWorkflowTemplateState(cur, templateId);
          const nextTpl = next.activeWorkflowTemplateId
            ? next.workflowsById[next.activeWorkflowTemplateId]
            : undefined;
          const nextDrafts = { ...cur.draftWorkflowIdByComposerKey };
          for (const [k, v] of Object.entries(nextDrafts)) {
            if (v === templateId) nextDrafts[k] = null;
          }
          return {
            ...next,
            workflowTemplateStack: nextTpl ? [nextTpl.id] : [],
            draftWorkflowIdByComposerKey: nextDrafts,
            workflowTemplateInspectorTarget: null,
            ...(nextTpl
              ? {}
              : {
                  rightDrawerMode: 'closed' as const,
                  mainPaneCollapsed: false,
                  rightDrawerPrefs: updateWorkflowsRightDrawerPref(cur.rightDrawerPrefs, {
                    mode: 'closed',
                  }),
                  workflowStackedArtifactId: null,
                }),
          };
        });
        notifyToast('info', '已删除模板');
      } catch (err) {
        notifyToast('error', formatWorkflowApiError(err, '删除模板失败'));
      }
    },

    useWorkflowTemplate: (templateId) =>
      set((s) => ({
        mainView: 'workspace',
        butlerPreviewArtifactId: null,
        activeWorkspaceId: null,
        rightDrawerMode: 'closed',
        mainPaneCollapsed: false,
        draftWorkflowIdByComposerKey: {
          ...s.draftWorkflowIdByComposerKey,
          [DRAFT_WORKSPACE_COMPOSER_KEY]: templateId,
        },
      })),

    addWorkflowNode: (scope) => {
      const s = get();
      const model = resolveDraftModel(s.models, s.lastSelectedModel ?? s.draftComposer);
      let createdId = '';
      void persistScopedGraph(
        scope,
        (graph) => {
          const built = buildNewNodeGraph(graph, model);
          createdId = built.createdNode.id;
          return built.graph;
        },
        () => {
          if (createdId) get().openWorkflowInspector({ type: 'node', id: createdId });
        },
      );
    },

    addWorkflowSubworkflowNode: (scope) => {
      const s = get();
      if (scope !== 'template' || !s.activeWorkflowTemplateId) return;
      const candidate = s.workflowOrder
        .map((id) => s.workflowsById[id])
        .find(
          (tpl) =>
            tpl &&
            isSubworkflowCandidateInvalid(s.workflowsById, s.activeWorkflowTemplateId!, tpl.id) ===
              null,
        );
      if (!candidate) {
        notifyToast('error', '暂无可嵌套的子工作流模板');
        return;
      }
      let createdId = '';
      void persistScopedGraph(
        scope,
        (graph) => {
          const built = buildNewSubworkflowNodeGraph(graph, candidate);
          createdId = built.createdNode.id;
          return built.graph;
        },
        () => {
          if (createdId) get().openWorkflowInspector({ type: 'node', id: createdId });
        },
      );
    },

    updateWorkflowNode: (scope, nodeId, patch) => {
      void persistScopedGraph(scope, (graph) => updateNodeInGraph(graph, nodeId, patch));
    },

    deleteWorkflowNode: (scope, nodeId) => {
      void persistScopedGraph(
        scope,
        (graph) => deleteNodeFromGraph(graph, nodeId),
        () => {
          if (scope === 'template') {
            get().clearWorkflowInspectorSelection();
          } else {
            get().closeWorkflowInspector();
          }
        },
      );
    },

    addWorkflowExit: (scope, label) => {
      void persistScopedGraph(scope, (graph) => addExitToGraph(graph, label).graph);
    },

    updateWorkflowExit: (scope, exitId, label) => {
      void persistScopedGraph(scope, (graph) => updateExitInGraph(graph, exitId, label));
    },

    deleteWorkflowExit: (scope, exitId) => {
      void persistScopedGraph(scope, (graph) => deleteExitFromGraph(graph, exitId));
    },

    openAddEdgeDialog: (scope) => set({ addEdgeDialogScope: scope }),
    closeAddEdgeDialog: () => set({ addEdgeDialogScope: null }),

    addWorkflowEdge: (scope, edge) => {
      set({ addEdgeDialogScope: null });
      void persistScopedGraph(scope, (graph) => addEdgeToGraph(graph, edge).graph);
    },

    updateWorkflowEdge: (scope, edgeId, patch) => {
      void persistScopedGraph(scope, (graph) => updateEdgeInGraph(graph, edgeId, patch));
    },

    deleteWorkflowEdge: (scope, edgeId) => {
      void persistScopedGraph(scope, (graph) => deleteEdgeFromGraph(graph, edgeId));
    },
  };
}
