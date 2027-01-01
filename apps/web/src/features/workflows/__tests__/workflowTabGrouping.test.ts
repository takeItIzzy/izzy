import type { Session, WorkflowRun } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { resolveNodeTabLabel, selectGroupedWorkspaceTabs } from '../workflowTabGrouping';

function makeRun(id: string, createdAt: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `Run ${id}`,
    goal: '',
    status: 'paused',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
    ...overrides,
  };
}

function makeSession(id: string, openedAt: number, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt,
    createdAt: openedAt,
    updatedAt: openedAt,
    ...overrides,
  };
}

describe('workflowTabGrouping', () => {
  it('orders root workflow groups by createdAt ASC, id ASC and keeps subworkflows out of top-level groups', () => {
    const rootB = makeRun('wf_b', 200);
    const rootA2 = makeRun('wf_a2', 100);
    const rootA1 = makeRun('wf_a1', 100);
    const childL1 = makeRun('wf_child', 50, { parentRunId: 'wf_a1', depth: 1 });
    const free1 = makeSession('ses_free_1', 300);
    const free2 = makeSession('ses_free_2', 100);

    const grouped = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: { [free1.id]: free1, [free2.id]: free2 },
      primarySessionIds: [free1.id, free2.id],
      workflowRunsById: {
        [rootB.id]: rootB,
        [rootA2.id]: rootA2,
        [rootA1.id]: rootA1,
        [childL1.id]: childL1,
      },
      openWorkflowRunIds: [rootB.id, rootA2.id, rootA1.id, childL1.id],
      activeWorkflowRunId: rootA1.id,
      activeMainSessionId: null,
    });

    expect(grouped.workflowGroups.map((g) => g.rootRun.id)).toEqual(['wf_a1', 'wf_a2', 'wf_b']);
    expect(grouped.freeSessions.map((s) => s.id)).toEqual(['ses_free_1', 'ses_free_2']);
    expect(grouped.totalVisibleTopLevelCount).toBe(5);
    expect(grouped.activeRootRunId).toBe('wf_a1');
    expect(grouped.activeMainSessionId).toBeNull();
  });

  it('attributes nested L0->L1->L2 node sessions to root, sorts pinned by openedAt ASC, and deduplicates preview', () => {
    const root = makeRun('wf_root', 100);
    const l1 = makeRun('wf_l1', 120, { parentRunId: 'wf_root', depth: 1 });
    const l2 = makeRun('wf_l2', 140, { parentRunId: 'wf_l1', depth: 2 });
    const sesLate = makeSession('ses_l2', 300, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_l2:n1',
    });
    const sesEarly = makeSession('ses_l0', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_root:n0',
    });
    const sesPreview = makeSession('ses_preview', 50, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_l1:n2',
      closedAt: 400,
    });
    const sessionsById = {
      [sesLate.id]: sesLate,
      [sesEarly.id]: sesEarly,
      [sesPreview.id]: sesPreview,
    };
    const runsById = { [root.id]: root, [l1.id]: l1, [l2.id]: l2 };

    const withPreview = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById,
      workflowRunsById: runsById,
      openWorkflowRunIds: ['wf_root'],
      workflowTabGroupByRoot: { wf_root: { previewSessionId: 'ses_preview' } },
      activeWorkflowRunId: null,
      activeMainSessionId: 'ses_preview',
    });
    const group = withPreview.workflowGroups[0]!;
    expect(group.pinnedSessions.map((s) => s.id)).toEqual(['ses_l0', 'ses_l2']);
    expect(group.previewSession?.id).toBe('ses_preview');
    expect(group.orderedChildSessions.map((s) => s.id)).toEqual([
      'ses_l0',
      'ses_l2',
      'ses_preview',
    ]);
    expect(group.isGroupActive).toBe(true);
    expect(group.isRootTabActive).toBe(false);
    expect(group.isExpanded).toBe(true);

    // When previewSessionId points to an already pinned session, mutual exclusion keeps previewSession null
    const duplicatePreview = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById,
      workflowRunsById: runsById,
      openWorkflowRunIds: ['wf_root'],
      workflowTabGroupByRoot: { wf_root: { previewSessionId: 'ses_l0' } },
      activeWorkflowRunId: 'wf_l2',
      activeMainSessionId: 'ses_l0',
    });
    const dupGroup = duplicatePreview.workflowGroups[0]!;
    expect(dupGroup.previewSession).toBeNull();
    expect(dupGroup.orderedChildSessions.map((s) => s.id)).toEqual(['ses_l0', 'ses_l2']);
    expect(dupGroup.isRootTabActive).toBe(true);
    expect(duplicatePreview.activeMainSessionId).toBeNull();
  });

  it('creates temporary group for open node under closed root and degrades orphan node to freeSessions', () => {
    const closedRoot = makeRun('wf_closed', 100, { tabOpen: false });
    const tempNode = makeSession('ses_temp', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_closed:n1',
    });
    const orphanNode = makeSession('ses_orphan', 200, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_missing:n1',
    });

    const grouped = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: { [tempNode.id]: tempNode, [orphanNode.id]: orphanNode },
      workflowRunsById: { [closedRoot.id]: closedRoot },
      openWorkflowRunIds: [],
      activeWorkflowRunId: null,
      activeMainSessionId: tempNode.id,
    });

    expect(grouped.workflowGroups.map((g) => g.rootRun.id)).toEqual(['wf_closed']);
    expect(grouped.workflowGroups[0]?.orderedChildSessions.map((s) => s.id)).toEqual(['ses_temp']);
    expect(grouped.workflowGroups[0]?.isExpanded).toBe(true);
    expect(grouped.freeSessions.map((s) => s.id)).toEqual(['ses_orphan']);
  });

  it('applies aggregateAttention precedence waiting > running > unread > null including deep children', () => {
    const rootWaitingChild = makeRun('wf_wait', 100, {
      status: 'running',
      graph: {
        nodes: [
          {
            id: 'sub',
            kind: 'subworkflow',
            title: 'Sub',
            reentry: 'new',
            subTemplateId: 'tpl_sub',
          },
        ],
        edges: [],
      },
      nodeStates: {
        sub: {
          status: 'waiting_subworkflow',
          round: 1,
          sessionIds: [],
          artifactIds: [],
          summary: '',
          childRunIds: ['wf_child_wait'],
        },
      },
    });
    const childWaiting = makeRun('wf_child_wait', 110, {
      parentRunId: 'wf_wait',
      parentNodeId: 'sub',
      depth: 1,
      status: 'waiting_input',
      currentNodeId: 'cn1',
      graph: {
        nodes: [
          {
            id: 'cn1',
            kind: 'agent',
            title: 'Approve',
            mode: 'manual',
            reentry: 'reuse',
            provider: 'codex',
            modelId: 'gpt-6.3-astra',
            thinkingLevel: 'high',
            sop: '',
          },
        ],
        edges: [],
      },
      nodeStates: {
        cn1: { status: 'waiting_input', round: 1, sessionIds: [], artifactIds: [], summary: '' },
      },
    });
    const rootRunning = makeRun('wf_run', 200, { status: 'paused' });
    const sesRunning = makeSession('ses_run', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_run:n1',
      status: 'running',
    });
    const rootUnread = makeRun('wf_unread', 300, { status: 'paused' });
    const sesUnread = makeSession('ses_unread', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_unread:n1',
    });
    const rootIdle = makeRun('wf_idle', 400, { status: 'completed' });

    const grouped = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: { [sesRunning.id]: sesRunning, [sesUnread.id]: sesUnread },
      workflowRunsById: {
        [rootWaitingChild.id]: rootWaitingChild,
        [childWaiting.id]: childWaiting,
        [rootRunning.id]: rootRunning,
        [rootUnread.id]: rootUnread,
        [rootIdle.id]: rootIdle,
      },
      openWorkflowRunIds: ['wf_wait', 'wf_run', 'wf_unread', 'wf_idle'],
      unreadCompletedSessionIds: { ses_run: true, ses_unread: true },
      activeWorkflowRunId: null,
      activeMainSessionId: null,
    });

    expect(grouped.workflowGroups.map((g) => [g.rootRun.id, g.aggregateAttention])).toEqual([
      ['wf_wait', 'waiting'],
      ['wf_run', 'running'],
      ['wf_unread', 'unread'],
      ['wf_idle', null],
    ]);

    const pendingOverride = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: { [sesRunning.id]: sesRunning },
      workflowRunsById: { [rootRunning.id]: rootRunning },
      openWorkflowRunIds: ['wf_run'],
      pendingUserInputsBySession: { ses_run: { requestId: 'req_1' } },
      activeWorkflowRunId: null,
      activeMainSessionId: null,
    });
    expect(pendingOverride.workflowGroups[0]?.aggregateAttention).toBe('waiting');
  });

  it('resolves node tab labels with subworkflow prefix stripping and node/id fallbacks', () => {
    const root = makeRun('wf_root', 100, {
      depth: 0,
      graph: {
        nodes: [
          {
            id: 'n0',
            kind: 'agent',
            title: '方案讨论',
            mode: 'manual',
            reentry: 'reuse',
            provider: 'codex',
            modelId: 'gpt-6.3-astra',
            thinkingLevel: 'high',
            sop: '',
          },
        ],
        edges: [],
      },
    });
    const child = makeRun('wf_sub', 120, {
      parentRunId: 'wf_root',
      depth: 1,
      name: '全链路性能压测与验证',
    });
    const childSuffix = makeRun('wf_sub2', 130, {
      parentRunId: 'wf_root',
      depth: 1,
      name: '部署子流',
    });
    const runsById = { [root.id]: root, [child.id]: child, [childSuffix.id]: childSuffix };

    expect(
      resolveNodeTabLabel({ id: 's1', title: '', workflowNodeRunId: 'wf_root:n0' }, runsById),
    ).toEqual({ prefix: null, title: '方案讨论' });
    expect(
      resolveNodeTabLabel(
        { id: 's2', title: '压测执行', workflowNodeRunId: 'wf_sub:n1' },
        runsById,
      ),
    ).toEqual({ prefix: '全链路性能压', title: '压测执行' });
    expect(
      resolveNodeTabLabel({ id: 's3', title: '', workflowNodeRunId: 'wf_sub2:missing' }, runsById),
    ).toEqual({ prefix: '部署', title: 's3' });
  });
});
