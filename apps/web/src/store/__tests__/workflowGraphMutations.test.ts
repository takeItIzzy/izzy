import { describe, expect, it, vi } from 'vitest';
import {
  MAX_WORKFLOW_EXITS,
  type WorkflowGraph,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import { workflowApi } from '@/api/workflowApi';
import {
  findReferencingTemplates,
  isSubworkflowCandidateInvalid,
} from '@/features/workflows/workflowTemplateHierarchy';
import { createWorkflowTemplateAndGraphActions } from '../workflowGraphMutations';
import {
  addEdgeToGraph,
  addExitToGraph,
  buildNewNodeGraph,
  buildNewSubworkflowNodeGraph,
  deleteEdgeFromGraph,
  deleteExitFromGraph,
  deleteNodeFromGraph,
  updateEdgeInGraph,
  updateExitInGraph,
  updateNodeInGraph,
} from '../workflowGraphPureOps';

const DEFAULT_MODEL = {
  provider: 'codex' as const,
  modelId: 'gpt-5-codex',
  thinkingLevel: 'high' as const,
};

function makeTemplate(id: string, name: string, graph: WorkflowGraph): WorkflowTemplate {
  return { id, name, description: '', graph, createdAt: 100, updatedAt: 100 };
}

function makeAgent(id: string, title: string) {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode: 'auto' as const,
    reentry: 'reuse' as const,
    ...DEFAULT_MODEL,
    sop: '',
  };
}

describe('workflowGraphPureOps & template hierarchy', () => {
  it('preserves named exits across node, edge, and exit CRUD operations', () => {
    let graph: WorkflowGraph = {
      nodes: [makeAgent('n1', 'Plan')],
      edges: [],
    };

    const withExit1 = addExitToGraph(graph, '审查通过');
    expect(withExit1.createdExit?.label).toBe('审查通过');
    graph = withExit1.graph;

    const withExit2 = addExitToGraph(graph, '架构硬伤');
    graph = withExit2.graph;
    expect(graph.exits).toHaveLength(2);

    const childTpl = makeTemplate('wf_child', 'Child', {
      nodes: [makeAgent('c1', 'Step')],
      edges: [],
      exits: [{ id: 'ex_ok', label: 'OK' }],
    });
    const withSub = buildNewSubworkflowNodeGraph(graph, childTpl);
    graph = withSub.graph;
    expect(graph.exits).toHaveLength(2);

    graph = buildNewNodeGraph(graph, DEFAULT_MODEL).graph;
    expect(graph.exits).toHaveLength(2);

    graph = updateNodeInGraph(graph, 'n1', { title: 'Plan v2' });
    expect(graph.exits).toHaveLength(2);

    const exitEdge = addEdgeToGraph(graph, {
      from: withSub.createdNode.id,
      sourceExitId: 'ex_ok',
      to: null,
      targetExitId: withExit1.createdExit!.id,
      label: 'Pass',
      maxTraversals: null,
      onLimitReached: 'pause',
    });
    graph = exitEdge.graph;
    expect(graph.edges.some((e) => e.id === exitEdge.createdEdge.id && e.to === null)).toBe(true);

    graph = updateEdgeInGraph(graph, exitEdge.createdEdge.id, { label: 'Pass Updated' });
    expect(graph.exits).toHaveLength(2);

    graph = updateExitInGraph(graph, withExit1.createdExit!.id, '全部通过');
    expect(graph.exits?.find((e) => e.id === withExit1.createdExit!.id)?.label).toBe('全部通过');

    // Deleting an exit drops edges targeting that exit
    graph = deleteExitFromGraph(graph, withExit1.createdExit!.id);
    expect(graph.exits).toHaveLength(1);
    expect(graph.edges.some((e) => e.targetExitId === withExit1.createdExit!.id)).toBe(false);

    graph = deleteEdgeFromGraph(graph, graph.edges[0]!.id);
    graph = deleteNodeFromGraph(graph, withSub.createdNode.id);
    expect(graph.exits).toHaveLength(1);
  });

  it('caps named exits at MAX_WORKFLOW_EXITS', () => {
    let graph: WorkflowGraph = { nodes: [makeAgent('n1', 'A')], edges: [] };
    for (let i = 0; i < MAX_WORKFLOW_EXITS + 2; i += 1) {
      graph = addExitToGraph(graph, `Exit ${i}`).graph;
    }
    expect(graph.exits).toHaveLength(MAX_WORKFLOW_EXITS);
  });

  it('blocks self-reference, cycles, depth > 3, and reports exit references', () => {
    const leaf = makeTemplate('wf_leaf', 'Frontend', {
      nodes: [makeAgent('l1', 'UI')],
      edges: [],
      exits: [{ id: 'ex_done', label: 'Done' }],
    });
    const mid = makeTemplate('wf_mid', 'Dev & Review', {
      nodes: [
        { id: 'm1', kind: 'subworkflow', title: 'FE', reentry: 'reuse', subTemplateId: 'wf_leaf' },
      ],
      edges: [
        {
          id: 'em1',
          from: 'm1',
          sourceExitId: 'ex_done',
          to: null,
          targetExitId: 'ex_mid_ok',
          label: 'Done',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
      exits: [{ id: 'ex_mid_ok', label: '审查通过' }],
    });
    const root = makeTemplate('wf_root', 'Delivery', {
      nodes: [
        { id: 'r1', kind: 'subworkflow', title: 'Dev', reentry: 'reuse', subTemplateId: 'wf_mid' },
        makeAgent('r2', 'Deploy'),
      ],
      edges: [
        {
          id: 'er1',
          from: 'r1',
          sourceExitId: 'ex_mid_ok',
          to: 'r2',
          label: 'Pass',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    });
    const extra = makeTemplate('wf_extra', 'Extra', {
      nodes: [makeAgent('x1', 'X')],
      edges: [],
    });

    const map = { wf_leaf: leaf, wf_mid: mid, wf_root: root, wf_extra: extra };

    expect(isSubworkflowCandidateInvalid(map, 'wf_leaf', 'wf_leaf')).toBe('self_or_cycle');
    expect(isSubworkflowCandidateInvalid(map, 'wf_leaf', 'wf_root')).toBe('self_or_cycle');
    expect(isSubworkflowCandidateInvalid(map, 'wf_leaf', 'wf_extra')).toBe('max_depth');
    expect(isSubworkflowCandidateInvalid(map, 'wf_mid', 'wf_extra')).toBeNull();

    expect(findReferencingTemplates(map, 'wf_mid')).toEqual([{ id: 'wf_root', name: 'Delivery' }]);
    expect(findReferencingTemplates(map, 'wf_mid', 'ex_mid_ok')).toEqual([
      { id: 'wf_root', name: 'Delivery' },
    ]);
    expect(findReferencingTemplates(map, 'wf_mid', 'ex_unused')).toEqual([]);
  });

  it('constructs clean polymorphic nodes when switching kind and strips stale sourceExitId', () => {
    let graph: WorkflowGraph = {
      nodes: [makeAgent('n1', 'Dev'), makeAgent('n2', 'Deploy')],
      edges: [
        {
          id: 'e1',
          from: 'n1',
          to: 'n2',
          label: 'Go',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    };

    // Switch agent -> subworkflow: drops agent-only fields
    graph = updateNodeInGraph(graph, 'n1', {
      kind: 'subworkflow',
      subTemplateId: 'wf_child_a',
      goalOverride: 'Run child A',
    });
    const asSub = graph.nodes[0]!;
    expect(asSub.kind).toBe('subworkflow');
    expect('provider' in asSub).toBe(false);
    expect('modelId' in asSub).toBe(false);
    expect('sop' in asSub).toBe(false);

    // Attach sourceExitId, then switch subTemplateId -> strips stale sourceExitId
    graph = updateEdgeInGraph(graph, 'e1', { sourceExitId: 'ex_ok' });
    graph = updateNodeInGraph(graph, 'n1', { subTemplateId: 'wf_child_b' });
    expect(graph.edges[0]?.sourceExitId).toBeUndefined();

    // Attach sourceExitId again, then switch subworkflow -> agent: strips subworkflow fields & sourceExitId
    graph = updateEdgeInGraph(graph, 'e1', { sourceExitId: 'ex_ok' });
    graph = updateNodeInGraph(graph, 'n1', {
      kind: 'agent',
      mode: 'manual',
      provider: 'codex',
      modelId: 'gpt-5-codex',
      thinkingLevel: 'high',
      sop: 'Direct work',
    });
    const backToAgent = graph.nodes[0]!;
    expect(backToAgent.kind).toBe('agent');
    expect('subTemplateId' in backToAgent).toBe(false);
    expect('goalOverride' in backToAgent).toBe(false);
    expect(graph.edges[0]?.sourceExitId).toBeUndefined();
  });

  it('targets the drilled child run when hot-editing instance graphs', async () => {
    const patchSpy = vi
      .spyOn(workflowApi, 'patchRunGraph')
      .mockImplementation(async (id, body) => ({
        run: { ...runsById[id]!, graph: body.graph, updatedAt: 300 },
      }));
    const rootRun: WorkflowRun = {
      id: 'wfr_root',
      workspaceId: 'ws_1',
      templateId: 'wf_root',
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'Root',
      goal: '',
      status: 'running',
      currentNodeId: 'n_root',
      graph: { nodes: [makeAgent('n_root', 'Root Node')], edges: [] },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {},
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 100,
      updatedAt: 100,
      completedAt: null,
    };
    const childRun: WorkflowRun = {
      ...rootRun,
      id: 'wfr_child',
      parentRunId: 'wfr_root',
      parentNodeId: 'n_root',
      depth: 1,
      name: 'Child',
      currentNodeId: 'n_child',
      graph: { nodes: [makeAgent('n_child', 'Child Node')], edges: [] },
      tabOpen: false,
    };
    const runsById: Record<string, WorkflowRun> = {
      wfr_root: rootRun,
      wfr_child: childRun,
    };
    const state = {
      activeWorkspaceId: 'ws_1',
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_root' },
      workflowRunStackByWorkspace: { ws_1: ['wfr_root', 'wfr_child'] },
      workflowRunsById: runsById,
      workflowRunIdsByWorkspace: { ws_1: ['wfr_root', 'wfr_child'] },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wfr_root'] },
      workflowsById: {},
      workflowOrder: [],
      activeWorkflowTemplateId: null,
      workflowTemplateStack: [],
    };
    const actions = createWorkflowTemplateAndGraphActions(
      ((updater: (cur: typeof state) => Partial<typeof state>) => {
        Object.assign(state, typeof updater === 'function' ? updater(state) : updater);
      }) as never,
      (() => state) as never,
    );
    actions.updateWorkflowNode('instance', 'n_child', { title: 'Child Renamed' });
    await Promise.resolve();
    expect(patchSpy).toHaveBeenCalledTimes(1);
    expect(patchSpy.mock.calls[0]?.[0]).toBe('wfr_child');
    expect(patchSpy.mock.calls[0]?.[1].graph.nodes[0]?.title).toBe('Child Renamed');
    patchSpy.mockRestore();
  });
});
