import { describe, expect, it } from 'vitest';
import type { WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import {
  applyWorkflowWsEvent,
  hydrateWorkflowsState,
  upsertWorkflowRunState,
} from '../workflowEntitiesReducer';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

function makeTemplate(id: string, name: string, updatedAt: number): WorkflowTemplate {
  return {
    id,
    name,
    description: `${name} desc`,
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [],
    },
    createdAt: 100,
    updatedAt,
  };
}

function makeRun(
  id: string,
  workspaceId: string,
  tabOpen: boolean,
  updatedAt: number,
): WorkflowRun {
  return {
    id,
    workspaceId,
    templateId: 'wf_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `Run ${id}`,
    goal: 'Goal',
    status: 'running',
    currentNodeId: 'n1',
    graph: makeTemplate('wf_1', 'T1', 100).graph,
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen,
    createdAt: 100,
    updatedAt,
    completedAt: null,
  };
}

describe('workflowEntitiesReducer', () => {
  it('hydrates templates and runs sorted by updatedAt descending and tracks tabOpen', () => {
    const hydrated = hydrateWorkflowsState(
      [makeTemplate('wf_old', 'Old', 10), makeTemplate('wf_new', 'New', 20)],
      [
        makeRun('wfr_closed', 'ws_1', false, 30),
        makeRun('wfr_open_1', 'ws_1', true, 10),
        makeRun('wfr_open_2', 'ws_1', true, 20),
      ],
    );

    expect(hydrated.workflowOrder).toEqual(['wf_new', 'wf_old']);
    expect(hydrated.activeWorkflowTemplateId).toBe('wf_new');
    expect(hydrated.workflowRunIdsByWorkspace.ws_1).toEqual([
      'wfr_closed',
      'wfr_open_2',
      'wfr_open_1',
    ]);
    expect(hydrated.openWorkflowRunTabsByWorkspace.ws_1).toEqual(['wfr_open_2', 'wfr_open_1']);
  });

  it('handles all 4 workflow WS events and workspace_deleted pruning', () => {
    const base = {
      ...INITIAL_WORKFLOW_STORE_STATE,
      ...hydrateWorkflowsState(
        [makeTemplate('wf_1', 'Alpha', 100)],
        [makeRun('wfr_1', 'ws_1', true, 100), makeRun('wfr_2', 'ws_2', true, 100)],
      ),
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_1', ws_2: 'wfr_2' },
    };

    const tplUpserted = {
      ...base,
      ...applyWorkflowWsEvent(base, {
        eventSeq: 1,
        type: 'workflow_template_upserted',
        template: makeTemplate('wf_2', 'Beta', 200),
      }),
    };
    expect(tplUpserted.workflowOrder).toEqual(['wf_2', 'wf_1']);

    const tplDeleted = {
      ...tplUpserted,
      ...applyWorkflowWsEvent(tplUpserted, {
        eventSeq: 2,
        type: 'workflow_template_deleted',
        templateId: 'wf_1',
      }),
    };
    expect(tplDeleted.workflowOrder).toEqual(['wf_2']);
    expect(tplDeleted.activeWorkflowTemplateId).toBe('wf_2');

    // Closing tabOpen on active run updates open tabs and clears active selection
    const runClosed = {
      ...tplDeleted,
      ...applyWorkflowWsEvent(tplDeleted, {
        eventSeq: 3,
        type: 'workflow_run_upserted',
        run: makeRun('wfr_1', 'ws_1', false, 200),
      }),
    };
    expect(runClosed.openWorkflowRunTabsByWorkspace.ws_1).toBeUndefined();
    expect(runClosed.activeWorkflowRunIdByWorkspace.ws_1).toBeNull();

    const runDeleted = {
      ...runClosed,
      ...applyWorkflowWsEvent(runClosed, {
        eventSeq: 4,
        type: 'workflow_run_deleted',
        runId: 'wfr_1',
        workspaceId: 'ws_1',
      }),
    };
    expect(runDeleted.workflowRunsById.wfr_1).toBeUndefined();

    const wsDeleted = {
      ...runDeleted,
      ...applyWorkflowWsEvent(runDeleted, {
        eventSeq: 5,
        type: 'workspace_deleted',
        workspaceId: 'ws_2',
      }),
    };
    expect(wsDeleted.workflowRunsById.wfr_2).toBeUndefined();
    expect(wsDeleted.openWorkflowRunTabsByWorkspace.ws_2).toBeUndefined();
    expect(wsDeleted.activeWorkflowRunIdByWorkspace.ws_2).toBeUndefined();
  });

  it('ignores stale run snapshots with older updatedAt unless force is set', () => {
    const newerRun: WorkflowRun = {
      ...makeRun('wfr_1', 'ws_1', true, 500),
      status: 'completed',
    };
    const base = {
      ...INITIAL_WORKFLOW_STORE_STATE,
      ...hydrateWorkflowsState([], [newerRun]),
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_1' },
    };

    const staleRun: WorkflowRun = {
      ...makeRun('wfr_1', 'ws_1', true, 499),
      status: 'running',
    };
    const ignored = upsertWorkflowRunState(base, staleRun);
    expect(ignored.workflowRunsById.wfr_1?.status).toBe('completed');
    expect(ignored.workflowRunsById.wfr_1?.updatedAt).toBe(500);

    const forced = upsertWorkflowRunState(base, staleRun, { force: true });
    expect(forced.workflowRunsById.wfr_1?.status).toBe('running');
    expect(forced.workflowRunsById.wfr_1?.updatedAt).toBe(499);
  });

  it('excludes child runs from open tabs and applies workflow_runs_batch_upserted atomically', () => {
    const root = makeRun('wfr_root', 'ws_1', true, 100);
    const child: WorkflowRun = {
      ...makeRun('wfr_child', 'ws_1', true, 150),
      parentRunId: 'wfr_root',
      parentNodeId: 'n1',
      depth: 1,
    };
    const base = {
      ...INITIAL_WORKFLOW_STORE_STATE,
      ...hydrateWorkflowsState([], [root, child]),
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_root' },
    };

    expect(base.openWorkflowRunTabsByWorkspace.ws_1).toEqual(['wfr_root']);
    expect(base.workflowRunsById.wfr_child).toBeDefined();

    const pausedBatch = {
      ...base,
      ...applyWorkflowWsEvent(base, {
        eventSeq: 10,
        type: 'workflow_runs_batch_upserted',
        runs: [
          { ...root, status: 'paused', updatedAt: 200 },
          { ...child, status: 'paused', updatedAt: 200 },
        ],
      }),
    };
    expect(pausedBatch.workflowRunsById.wfr_root?.status).toBe('paused');
    expect(pausedBatch.workflowRunsById.wfr_child?.status).toBe('paused');
    expect(pausedBatch.openWorkflowRunTabsByWorkspace.ws_1).toEqual(['wfr_root']);
    expect(pausedBatch.activeWorkflowRunIdByWorkspace.ws_1).toBe('wfr_root');
  });

  it('prunes run and template drill-in stacks on delete, resync, and resolveDisplayedWorkflowRunId', async () => {
    const { pruneWorkflowRunStacks, pruneWorkflowTemplateStack, resolveDisplayedWorkflowRunId } =
      await import('../workflowEntitiesReducer');
    const root = makeRun('wfr_root', 'ws_1', true, 100);
    const child: WorkflowRun = {
      ...makeRun('wfr_child', 'ws_1', false, 150),
      parentRunId: 'wfr_root',
      parentNodeId: 'n1',
      depth: 1,
    };
    const base = {
      ...INITIAL_WORKFLOW_STORE_STATE,
      ...hydrateWorkflowsState(
        [makeTemplate('wf_a', 'A', 100), makeTemplate('wf_b', 'B', 110)],
        [root, child],
      ),
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_root' },
      workflowRunStackByWorkspace: { ws_1: ['wfr_root', 'wfr_child'] },
      workflowTemplateStack: ['wf_a', 'wf_b'],
      activeWorkflowTemplateId: 'wf_b',
    };

    expect(resolveDisplayedWorkflowRunId(base, 'ws_1')).toBe('wfr_child');

    // Deleting child trims ws_1 stack back to root
    const afterChildDelete = {
      ...base,
      ...applyWorkflowWsEvent(base, {
        eventSeq: 20,
        type: 'workflow_run_deleted',
        runId: 'wfr_child',
        workspaceId: 'ws_1',
      }),
    };
    expect(afterChildDelete.workflowRunStackByWorkspace.ws_1).toEqual(['wfr_root']);
    expect(resolveDisplayedWorkflowRunId(afterChildDelete, 'ws_1')).toBe('wfr_root');

    // Deleting active template removes it from templateStack and moves active back
    const afterTplDelete = {
      ...afterChildDelete,
      ...applyWorkflowWsEvent(afterChildDelete, {
        eventSeq: 21,
        type: 'workflow_template_deleted',
        templateId: 'wf_b',
      }),
    };
    expect(afterTplDelete.workflowTemplateStack).toEqual(['wf_a']);
    expect(afterTplDelete.activeWorkflowTemplateId).toBe('wf_a');

    // Deleting workspace deletes its run stack entry
    const afterWsDelete = {
      ...afterTplDelete,
      ...applyWorkflowWsEvent(afterTplDelete, {
        eventSeq: 22,
        type: 'workspace_deleted',
        workspaceId: 'ws_1',
      }),
    };
    expect(afterWsDelete.workflowRunStackByWorkspace.ws_1).toBeUndefined();

    // Resync helpers truncate missing ancestors cleanly
    expect(
      pruneWorkflowRunStacks(
        { ws_1: ['wfr_root', 'wfr_gone', 'wfr_child'] },
        { wfr_root: root, wfr_child: child },
      ),
    ).toEqual({ ws_1: ['wfr_root'] });
    expect(
      pruneWorkflowTemplateStack(['wf_a', 'wf_gone'], { wf_a: makeTemplate('wf_a', 'A', 1) }),
    ).toEqual(['wf_a']);
  });
});
