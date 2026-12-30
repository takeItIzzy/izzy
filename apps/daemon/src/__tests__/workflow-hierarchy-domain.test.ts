import type { WorkflowGraph, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { validateWorkflowGraph } from '../workflows/workflowGraphValidator';
import {
  applyClearSubworkflowWait,
  applyCompleteRunWithExit,
  applySubworkflowReentryReset,
  applySuspendForSubworkflow,
  resolveOutgoingTransition,
} from '../workflows/workflowStateMachine';
import {
  computeTemplateMaxDepth,
  findReferencingTemplates,
  validateTemplateHierarchy,
  wouldCreateTemplateCycle,
} from '../workflows/workflowTemplateRefValidator';

const NOW = 1_760_000_000_000;

function makeAgentNode(id: string, title = id) {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode: 'auto' as const,
    reentry: 'reuse' as const,
    provider: 'codex' as const,
    modelId: 'gpt-5.3-codex',
    thinkingLevel: 'high' as const,
    sop: '',
  };
}

function makeSubNode(id: string, subTemplateId: string, title = id) {
  return {
    id,
    kind: 'subworkflow' as const,
    title,
    reentry: 'reuse' as const,
    subTemplateId,
  };
}

function makeTpl(id: string, name: string, graph: WorkflowGraph): WorkflowTemplate {
  return { id, name, description: '', graph, createdAt: NOW, updatedAt: NOW };
}

function makeRun(graph: WorkflowGraph): WorkflowRun {
  return {
    id: 'wfr_1',
    workspaceId: 'ws_1',
    templateId: 'wf_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Run',
    goal: 'initial goal',
    status: 'running',
    currentNodeId: graph.nodes[0]!.id,
    graph,
    edgeTraversals: Object.fromEntries(graph.edges.map((e) => [e.id, 0])),
    lastTraversedEdgeId: null,
    nodeStates: Object.fromEntries(
      graph.nodes.map((n) => [
        n.id,
        { status: 'pending' as const, round: 0, summary: '', artifactIds: [], sessionIds: [] },
      ]),
    ),
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
  };
}

describe('Workflow hierarchy validators & state machine', () => {
  it('validates named exits, targetExitId references, and sourceExitId node kind constraint', () => {
    const valid: WorkflowGraph = {
      nodes: [makeAgentNode('n_impl'), makeAgentNode('n_rev')],
      exits: [
        { id: 'exit_pass', label: '通过' },
        { id: 'exit_fail', label: '驳回' },
      ],
      edges: [
        { id: 'e_1', from: 'n_impl', to: 'n_rev', label: '送审', maxTraversals: 2, onLimitReached: 'auto_branch' },
        { id: 'e_pass', from: 'n_rev', to: null, targetExitId: 'exit_pass', label: '通过', maxTraversals: null, onLimitReached: 'pause' },
      ],
    };
    expect(validateWorkflowGraph(valid).ok).toBe(true);

    // sourceExitId rejected on agent node
    expect(
      validateWorkflowGraph({
        nodes: [makeAgentNode('n_a'), makeAgentNode('n_b')],
        edges: [
          {
            id: 'e_bad',
            from: 'n_a',
            sourceExitId: 'exit_pass',
            to: 'n_b',
            label: '',
            maxTraversals: null,
            onLimitReached: 'pause',
          },
        ],
      }).ok,
    ).toBe(false);

    // missing targetExitId rejected
    expect(
      validateWorkflowGraph({
        nodes: [makeAgentNode('n_a')],
        exits: [{ id: 'exit_pass', label: '通过' }],
        edges: [
          {
            id: 'e_missing_exit',
            from: 'n_a',
            to: null,
            targetExitId: 'exit_unknown',
            label: '',
            maxTraversals: null,
            onLimitReached: 'pause',
          },
        ],
      }).ok,
    ).toBe(false);
  });

  it('detects template cycles, enforces max depth 3, and locates template/exit references', () => {
    const leaf = makeTpl('wf_leaf', 'Leaf', {
      nodes: [makeAgentNode('n_l')],
      exits: [
        { id: 'exit_pass', label: '通过' },
        { id: 'exit_arch', label: '架构硬伤' },
      ],
      edges: [
        { id: 'e_p', from: 'n_l', to: null, targetExitId: 'exit_pass', label: '通过', maxTraversals: null, onLimitReached: 'pause' },
      ],
    });
    const mid = makeTpl('wf_mid', 'Mid', {
      nodes: [makeSubNode('n_m', 'wf_leaf'), makeAgentNode('n_done')],
      exits: [{ id: 'exit_ok', label: 'OK' }],
      edges: [
        { id: 'e_m', from: 'n_m', sourceExitId: 'exit_pass', to: 'n_done', label: 'pass', maxTraversals: null, onLimitReached: 'pause' },
      ],
    });
    const root = makeTpl('wf_root', 'Root', {
      nodes: [makeSubNode('n_r', 'wf_mid')],
      edges: [],
    });
    const templates = [leaf, mid, root];

    expect(computeTemplateMaxDepth(templates, root.graph, root.id)).toBe(3);
    expect(validateTemplateHierarchy(templates, root.graph, root.id).ok).toBe(true);

    // Adding a 4th level fails with WORKFLOW_MAX_DEPTH_EXCEEDED
    const level4Graph: WorkflowGraph = { nodes: [makeSubNode('n_4', 'wf_root')], edges: [] };
    const depthRes = validateTemplateHierarchy(templates, level4Graph, 'wf_4');
    expect(depthRes.ok).toBe(false);
    if (!depthRes.ok) expect(depthRes.code).toBe('WORKFLOW_MAX_DEPTH_EXCEEDED');

    // Cycle leaf -> root fails
    const cycleGraph: WorkflowGraph = { nodes: [makeSubNode('n_c', 'wf_root')], edges: [] };
    expect(wouldCreateTemplateCycle(templates, 'wf_leaf', cycleGraph)).toBe(true);
    const cycleRes = validateTemplateHierarchy(templates, cycleGraph, 'wf_leaf');
    expect(cycleRes.ok).toBe(false);
    if (!cycleRes.ok) expect(cycleRes.code).toBe('WORKFLOW_TEMPLATE_CYCLE');

    // Reference protection lookups
    expect(findReferencingTemplates(templates, 'wf_leaf')).toEqual([{ id: 'wf_mid', name: 'Mid' }]);
    expect(findReferencingTemplates(templates, 'wf_leaf', 'exit_pass')).toEqual([
      { id: 'wf_mid', name: 'Mid' },
    ]);
    expect(findReferencingTemplates(templates, 'wf_leaf', 'exit_arch')).toEqual([]);
  });

  it('routes exit transitions, auto_branch exits, suspend/clear wait, and reuse quota reset', () => {
    const graph: WorkflowGraph = {
      nodes: [makeAgentNode('n_dev'), makeAgentNode('n_rev')],
      exits: [{ id: 'exit_pass', label: '通过' }],
      edges: [
        { id: 'e_loop', from: 'n_rev', to: 'n_dev', label: '返工', maxTraversals: 1, onLimitReached: 'auto_branch' },
        { id: 'e_exit', from: 'n_rev', to: null, targetExitId: 'exit_pass', label: '通过', maxTraversals: null, onLimitReached: 'pause' },
      ],
    };
    let run = makeRun(graph);
    run = { ...run, currentNodeId: 'n_rev', edgeTraversals: { e_loop: 1, e_exit: 0 } };

    // When loop hits limit with auto_branch, exit edge is chosen as complete_exit
    const transition = resolveOutgoingTransition(run, 'n_rev', 'e_loop');
    expect(transition.kind).toBe('complete_exit');
    if (transition.kind !== 'complete_exit') return;
    expect(transition.exitId).toBe('exit_pass');
    expect(transition.autoBranchedFromEdgeId).toBe('e_loop');

    run = applyCompleteRunWithExit(run, 'n_rev', transition.edge, transition.exitId, transition.nextCount, 'done', ['art_1'], NOW + 5);
    expect(run.status).toBe('completed');
    expect(run.completedExitId).toBe('exit_pass');

    // Suspend and clear wait preserve dispatched history
    const suspended = applySuspendForSubworkflow(run, 'n_dev', 'wfr_sub_1', NOW + 10);
    expect(suspended.nodeStates.n_dev?.status).toBe('waiting_subworkflow');
    expect(suspended.nodeStates.n_dev?.waitingSubworkflowRunId).toBe('wfr_sub_1');
    expect(suspended.nodeStates.n_dev?.dispatchedChildRunIds).toEqual(['wfr_sub_1']);

    const cleared = applyClearSubworkflowWait(suspended, 'n_dev', NOW + 15);
    expect(cleared.nodeStates.n_dev?.status).toBe('running');
    expect(cleared.nodeStates.n_dev?.waitingSubworkflowRunId).toBeNull();

    // Reentry reset zeroes edgeTraversals, increments roundInParent, and preserves sessionIds
    const withSession: WorkflowRun = {
      ...run,
      roundInParent: 1,
      nodeStates: {
        ...run.nodeStates,
        n_dev: { status: 'done', round: 2, summary: 'prev', artifactIds: ['a1'], sessionIds: ['ses_dev'] },
      },
    };
    const reset = applySubworkflowReentryReset(withSession, 'UAT round 2', NOW + 20);
    expect(reset.status).toBe('running');
    expect(reset.goal).toBe('UAT round 2');
    expect(reset.roundInParent).toBe(2);
    expect(reset.completedExitId).toBeNull();
    expect(reset.completedAt).toBeNull();
    expect(reset.edgeTraversals).toEqual({ e_loop: 0, e_exit: 0 });
    expect(reset.nodeStates.n_dev?.status).toBe('pending');
    expect(reset.nodeStates.n_dev?.sessionIds).toEqual(['ses_dev']);
    expect(reset.nodeStates.n_dev?.round).toBe(2);
  });
});
