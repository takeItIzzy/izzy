import { describe, expect, it } from 'vitest';
import type { ArtifactMeta, WorkflowRun } from '@izzy/shared';
import {
  findRootRunId,
  resolveDeepAttention,
  selectNodeArtifactsNewestFirst,
  selectRunAncestryPath,
  selectSubworkflowRuntimeSummary,
} from '../workflowHierarchySelectors';

function makeAgentNode(id: string, title: string) {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode: 'auto' as const,
    reentry: 'reuse' as const,
    provider: 'codex' as const,
    modelId: 'gpt-5-codex',
    thinkingLevel: 'high' as const,
    sop: '',
  };
}

function makeSubNode(id: string, title: string, subTemplateId: string) {
  return {
    id,
    kind: 'subworkflow' as const,
    title,
    reentry: 'reuse' as const,
    subTemplateId,
  };
}

function makeRun(overrides: Partial<WorkflowRun> & Pick<WorkflowRun, 'id' | 'name'>): WorkflowRun {
  return {
    workspaceId: 'ws_1',
    templateId: 'wf_tpl',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    goal: 'Goal',
    status: 'running',
    currentNodeId: 'n1',
    graph: { nodes: [makeAgentNode('n1', 'Step 1')], edges: [] },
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
    ...overrides,
  };
}

describe('workflowHierarchySelectors', () => {
  it('traces 3-level ancestry path and protects against parent cycles', () => {
    const root = makeRun({ id: 'r0', name: 'Root', depth: 0 });
    const mid = makeRun({
      id: 'r1',
      name: 'Mid',
      parentRunId: 'r0',
      parentNodeId: 'n_sub',
      depth: 1,
      tabOpen: false,
    });
    const leaf = makeRun({
      id: 'r2',
      name: 'Leaf',
      parentRunId: 'r1',
      parentNodeId: 'n_fe',
      depth: 2,
      tabOpen: false,
    });

    const runsById = { r0: root, r1: mid, r2: leaf };
    expect(selectRunAncestryPath(runsById, 'r2')).toEqual(['r0', 'r1', 'r2']);
    expect(findRootRunId(runsById, 'r2')).toBe('r0');

    // Cycle safety guard
    const cyclic = {
      a: makeRun({ id: 'a', name: 'A', parentRunId: 'b' }),
      b: makeRun({ id: 'b', name: 'B', parentRunId: 'a' }),
    };
    expect(selectRunAncestryPath(cyclic, 'a').length).toBeLessThanOrEqual(2);
  });

  it('bubbles deepest highest-priority attention (error > paused_limit > waiting_input)', () => {
    const subNode = makeSubNode('n_sub', 'Dev & Review', 'wf_mid');
    const feNode = makeSubNode('n_fe', 'Frontend', 'wf_fe');

    const root = makeRun({
      id: 'r0',
      name: 'Delivery',
      currentNodeId: 'n_sub',
      graph: { nodes: [subNode], edges: [] },
      nodeStates: {
        n_sub: {
          status: 'running',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['r1'],
        },
      },
    });

    const mid = makeRun({
      id: 'r1',
      name: 'Dev & Review',
      parentRunId: 'r0',
      parentNodeId: 'n_sub',
      depth: 1,
      status: 'paused_limit',
      currentNodeId: 'n_fe',
      limitEdgeId: 'e_loop',
      edgeTraversals: { e_loop: 4 },
      tabOpen: false,
      graph: {
        nodes: [feNode, makeAgentNode('n_rev', 'Review')],
        edges: [
          {
            id: 'e_loop',
            from: 'n_fe',
            to: 'n_rev',
            label: '打回',
            maxTraversals: 4,
            onLimitReached: 'pause',
          },
        ],
      },
      nodeStates: {
        n_fe: {
          status: 'running',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['r2'],
        },
      },
    });

    const leaf = makeRun({
      id: 'r2',
      name: 'Frontend',
      parentRunId: 'r1',
      parentNodeId: 'n_fe',
      depth: 2,
      status: 'running',
      currentNodeId: 'n_ui',
      errorMessage: 'Build crashed',
      tabOpen: false,
      graph: { nodes: [makeAgentNode('n_ui', 'UI'), makeAgentNode('n_logic', 'Logic')], edges: [] },
      nodeStates: {
        n_ui: {
          status: 'error',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [],
        },
      },
    });

    const summary = selectSubworkflowRuntimeSummary(root, subNode, { r0: root, r1: mid, r2: leaf });
    expect(summary?.status).toBe('error');
    expect(summary?.bubbledAttention?.kind).toBe('error');
    expect(summary?.bubbledAttention?.deepRunId).toBe('r2');
    expect(summary?.bubbledAttention?.deepRunPath).toEqual(['r0', 'r1', 'r2']);
    expect(summary?.bubbledAttention?.deepNodeId).toBe('n_ui');
  });

  it('summarizes completed child exit label and step counts', () => {
    const subNode = makeSubNode('n_sub', 'Dev Kernel', 'wf_mid');
    const root = makeRun({
      id: 'r0',
      name: 'Root',
      currentNodeId: 'n_next',
      graph: { nodes: [subNode, makeAgentNode('n_next', 'Deploy')], edges: [] },
      nodeStates: {
        n_sub: {
          status: 'done',
          round: 1,
          summary: 'All green',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['r1'],
          completedExitId: 'exit_pass',
        },
      },
    });
    const child = makeRun({
      id: 'r1',
      name: 'Dev Kernel',
      parentRunId: 'r0',
      parentNodeId: 'n_sub',
      depth: 1,
      status: 'completed',
      completedExitId: 'exit_pass',
      currentNodeId: null,
      tabOpen: false,
      graph: {
        nodes: [makeAgentNode('a', 'Dev'), makeAgentNode('b', 'Review')],
        edges: [],
        exits: [{ id: 'exit_pass', label: '审查通过' }],
      },
      nodeStates: {
        a: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: [] },
        b: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
    });

    const summary = selectSubworkflowRuntimeSummary(root, subNode, { r0: root, r1: child });
    expect(summary?.status).toBe('done');
    expect(summary?.completedCount).toBe(2);
    expect(summary?.totalCount).toBe(2);
    expect(summary?.completedExitLabel).toBe('审查通过');
    expect(summary?.bubbledAttention).toBeNull();
  });

  it('stops bubbling errored Form A child once wait is cleared or parent node is done, while still bubbling active wait', () => {
    const devNode = makeAgentNode('n_dev', 'Dev');
    const failedChild = makeRun({
      id: 'c_err',
      name: 'Dynamic Child',
      parentRunId: 'r0',
      parentNodeId: 'n_dev',
      parentSessionId: 'ses_dev',
      depth: 1,
      status: 'error',
      errorMessage: 'Transient crash',
      nodeStates: {
        n1: { status: 'error', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
    });

    const waitingRoot = makeRun({
      id: 'r0',
      name: 'Main',
      currentNodeId: 'n_dev',
      graph: { nodes: [devNode, makeAgentNode('n_next', 'Ship')], edges: [] },
      nodeStates: {
        n_dev: {
          status: 'waiting_subworkflow',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_dev'],
          waitingSubworkflowRunId: 'c_err',
          dispatchedChildRunIds: ['c_err'],
        },
      },
    });
    expect(resolveDeepAttention(waitingRoot, { r0: waitingRoot, c_err: failedChild })?.kind).toBe(
      'error',
    );
    expect(
      selectSubworkflowRuntimeSummary(waitingRoot, devNode, { r0: waitingRoot, c_err: failedChild })
        ?.bubbledAttention?.kind,
    ).toBe('error');

    // Wait cleared after wakeup, parent Agent still running/fixing
    const clearedRoot = makeRun({
      ...waitingRoot,
      nodeStates: {
        n_dev: {
          ...waitingRoot.nodeStates.n_dev!,
          status: 'running',
          waitingSubworkflowRunId: null,
        },
      },
    });
    expect(resolveDeepAttention(clearedRoot, { r0: clearedRoot, c_err: failedChild })).toBeNull();
    expect(
      selectSubworkflowRuntimeSummary(clearedRoot, devNode, { r0: clearedRoot, c_err: failedChild })
        ?.bubbledAttention,
    ).toBeNull();

    // Parent node completed and moved downstream
    const doneRoot = makeRun({
      ...waitingRoot,
      currentNodeId: 'n_next',
      nodeStates: {
        n_dev: {
          ...waitingRoot.nodeStates.n_dev!,
          status: 'done',
          waitingSubworkflowRunId: null,
        },
        n_next: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
    });
    expect(resolveDeepAttention(doneRoot, { r0: doneRoot, c_err: failedChild })).toBeNull();
    expect(
      selectSubworkflowRuntimeSummary(doneRoot, devNode, { r0: doneRoot, c_err: failedChild })
        ?.bubbledAttention,
    ).toBeNull();
  });

  it('sorts node artifacts newest-to-oldest by updatedAt then createdAt, deduplicating and skipping missing items', () => {
    const base: ArtifactMeta = {
      id: 'base',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      turnId: 'turn_1',
      kind: 'markdown',
      title: 'doc.md',
      sourcePath: 'doc.md',
      mimeType: 'text/markdown',
      sizeBytes: 64,
      latestVersionId: 'ver_1',
      rawUrl: '/api/artifacts/base/raw',
      createdAt: 100,
      updatedAt: 100,
    };
    const artifactsById: Record<string, ArtifactMeta> = {
      art_old: { ...base, id: 'art_old', createdAt: 100, updatedAt: 100 },
      art_tie_older: { ...base, id: 'art_tie_older', createdAt: 150, updatedAt: 200 },
      art_tie_newer: { ...base, id: 'art_tie_newer', createdAt: 180, updatedAt: 200 },
      art_newest: { ...base, id: 'art_newest', createdAt: 120, updatedAt: 300 },
    };

    const sorted = selectNodeArtifactsNewestFirst(
      ['art_old', 'missing', 'art_tie_older', 'art_newest', 'art_tie_newer', 'art_newest'],
      artifactsById,
    );

    expect(sorted.map((a) => a.id)).toEqual([
      'art_newest',
      'art_tie_newer',
      'art_tie_older',
      'art_old',
    ]);
    expect(selectNodeArtifactsNewestFirst(undefined, artifactsById)).toEqual([]);
  });
});
