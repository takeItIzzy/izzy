import type { PendingUserInputRequest, Session, WorkflowRun, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { resolveWorkflowRunSessionId, selectAttentionItems } from '../attentionSelector';

function makeWs(
  id: string,
  lastUsedAt: number,
  status: 'active' | 'archived' = 'active',
): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: id,
    kind: 'scratch',
    status,
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt,
    createdAt: lastUsedAt,
  };
}

function makeSes(id: string, wsId: string, status: Session['status']): Session {
  return {
    id,
    workspaceId: wsId,
    kind: 'primary',
    title: `title_${id}`,
    provider: 'codex',
    providerLocked: false,
    modelId: 'm1',
    thinkingLevel: 'high',
    status,
    turnCount: 1,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeRun(
  id: string,
  wsId: string,
  status: WorkflowRun['status'],
  opts: {
    currentNodeId?: string | null;
    n1Sessions?: string[];
    n2Sessions?: string[];
    pendingQuestionPrompt?: string | null;
    errorMessage?: string | null;
  } = {},
): WorkflowRun {
  return {
    id,
    workspaceId: wsId,
    templateId: null,
    seedSessionId: 'ses_seed',
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `run_${id}`,
    goal: '',
    status,
    currentNodeId: opts.currentNodeId === undefined ? 'n2' : opts.currentNodeId,
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'm1',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n2',
          kind: 'agent',
          title: 'Exec',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'm1',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [],
    },
    nodeStates: {
      n1: {
        status: 'done',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: opts.n1Sessions ?? [],
      },
      n2: {
        status: status === 'error' ? 'error' : 'running',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: opts.n2Sessions ?? [],
      },
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    limitEdgeId: null,
    errorMessage: opts.errorMessage ?? null,
    pendingQuestionPrompt: opts.pendingQuestionPrompt ?? null,
    tabOpen: true,
    createdAt: 1,
    updatedAt: 2,
    completedAt: null,
  };
}

describe('resolveWorkflowRunSessionId', () => {
  it('prefers latest existing session on currentNodeId, falls back to earlier node, and returns null if none', () => {
    const sessionsById: Record<string, Session> = {
      ses_n1: makeSes('ses_n1', 'ws1', 'idle'),
      ses_n2_old: makeSes('ses_n2_old', 'ws1', 'idle'),
      ses_n2_new: makeSes('ses_n2_new', 'ws1', 'running'),
    };

    const currentRun = makeRun('r1', 'ws1', 'running', {
      currentNodeId: 'n2',
      n1Sessions: ['ses_n1'],
      n2Sessions: ['ses_n2_old', 'ses_n2_new', 'ses_missing'],
    });
    expect(resolveWorkflowRunSessionId(currentRun, sessionsById)).toBe('ses_n2_new');

    const fallbackRun = makeRun('r2', 'ws1', 'running', {
      currentNodeId: 'n2',
      n1Sessions: ['ses_n1'],
      n2Sessions: [],
    });
    expect(resolveWorkflowRunSessionId(fallbackRun, sessionsById)).toBe('ses_n1');

    const emptyRun = makeRun('r3', 'ws1', 'draft', {
      currentNodeId: null,
      n1Sessions: [],
      n2Sessions: [],
    });
    expect(resolveWorkflowRunSessionId(emptyRun, sessionsById)).toBeNull();
  });
});

describe('selectAttentionItems', () => {
  it('ranks waiting (UserInput/paused_limit) > error > unread completed > running and excludes idle/archived', () => {
    const workspacesById = {
      idle: makeWs('idle', 500),
      archived: makeWs('archived', 600, 'archived'),
      unread: makeWs('unread', 100),
      running: makeWs('running', 200),
      err: makeWs('err', 300),
      waiting: makeWs('waiting', 50),
    };
    const sessionsById = {
      ses_idle: makeSes('ses_idle', 'idle', 'idle'),
      ses_archived: makeSes('ses_archived', 'archived', 'running'),
      ses_unread: makeSes('ses_unread', 'unread', 'idle'),
      ses_running: makeSes('ses_running', 'running', 'running'),
      ses_err: makeSes('ses_err', 'err', 'error'),
      ses_waiting: makeSes('ses_waiting', 'waiting', 'running'),
    };
    const pendingUserInputsBySession: Record<string, PendingUserInputRequest> = {
      ses_waiting: {
        requestId: 'req_1',
        sessionId: 'ses_waiting',
        turnId: 'turn_1',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: 1,
        questions: [
          {
            id: 'q1',
            question: 'Confirm migration?',
            kind: 'text',
            required: true,
            allowCustomInput: true,
            options: [],
          },
        ],
      },
    };
    const workflowRunsById: Record<string, WorkflowRun> = {};

    const items = selectAttentionItems({
      workspaceOrder: ['idle', 'archived', 'unread', 'running', 'err', 'waiting'],
      workspacesById,
      sessionsById,
      primarySessionIdsByWorkspace: {
        idle: ['ses_idle'],
        archived: ['ses_archived'],
        unread: ['ses_unread'],
        running: ['ses_running'],
        err: ['ses_err'],
        waiting: ['ses_waiting'],
      },
      pendingUserInputsBySession,
      unreadCompletedSessionIds: { ses_unread: true },
      workflowRunsById,
      workflowRunIdsByWorkspace: {},
    });

    expect(items.map((it) => it.workspace.id)).toEqual(['waiting', 'err', 'unread', 'running']);
    expect(items[0]?.preview).toBe('Confirm migration?');
  });

  it('includes both targetWorkflowRunId and resolved targetSessionId for workflow runs', () => {
    const workspacesById = {
      ws_wait: makeWs('ws_wait', 400),
      ws_err: makeWs('ws_err', 300),
      ws_limit: makeWs('ws_limit', 200),
      ws_run: makeWs('ws_run', 100),
    };
    const sessionsById: Record<string, Session> = {
      ses_wait: {
        ...makeSes('ses_wait', 'ws_wait', 'idle'),
        kind: 'workflow_node',
        workflowNodeRunId: 'r_wait:n2',
      },
      ses_err: {
        ...makeSes('ses_err', 'ws_err', 'error'),
        kind: 'workflow_node',
        workflowNodeRunId: 'r_err:n2',
      },
      ses_limit: {
        ...makeSes('ses_limit', 'ws_limit', 'idle'),
        kind: 'workflow_node',
        workflowNodeRunId: 'r_limit:n1',
      },
      ses_run: {
        ...makeSes('ses_run', 'ws_run', 'running'),
        kind: 'workflow_node',
        workflowNodeRunId: 'r_run:n2',
      },
      ses_primary_wait: makeSes('ses_primary_wait', 'ws_wait', 'idle'),
    };
    const workflowRunsById: Record<string, WorkflowRun> = {
      r_wait: makeRun('r_wait', 'ws_wait', 'waiting_input', {
        n2Sessions: ['ses_wait'],
        pendingQuestionPrompt: 'Approve?',
      }),
      r_err: makeRun('r_err', 'ws_err', 'error', {
        n2Sessions: ['ses_err'],
        errorMessage: 'Boom',
      }),
      r_limit: makeRun('r_limit', 'ws_limit', 'paused_limit', {
        n1Sessions: ['ses_limit'],
      }),
      r_run: makeRun('r_run', 'ws_run', 'running', {
        n2Sessions: ['ses_run'],
      }),
    };

    const items = selectAttentionItems({
      workspaceOrder: ['ws_wait', 'ws_err', 'ws_limit', 'ws_run'],
      workspacesById,
      sessionsById,
      primarySessionIdsByWorkspace: {
        ws_wait: ['ses_primary_wait'],
      },
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById,
      workflowRunIdsByWorkspace: {
        ws_wait: ['r_wait'],
        ws_err: ['r_err'],
        ws_limit: ['r_limit'],
        ws_run: ['r_run'],
      },
    });

    expect(
      items.map((it) => ({
        ws: it.workspace.id,
        runId: it.targetWorkflowRunId,
        sesId: it.targetSessionId,
      })),
    ).toEqual([
      { ws: 'ws_wait', runId: 'r_wait', sesId: 'ses_wait' },
      { ws: 'ws_limit', runId: 'r_limit', sesId: 'ses_limit' },
      { ws: 'ws_err', runId: 'r_err', sesId: 'ses_err' },
      { ws: 'ws_run', runId: 'r_run', sesId: 'ses_run' },
    ]);
    expect(items.find((it) => it.workspace.id === 'ws_run')?.preview).toBe('Exec · 1/2');
  });

  it('surfaces workspaceCreationJob provisioning as running and setup error as error', () => {
    const ws = makeWs('ws_setup', 300);
    const ses = makeSes('ses_setup', 'ws_setup', 'idle');
    const baseInput = {
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [ses.id]: ses },
      primarySessionIdsByWorkspace: { [ws.id]: [ses.id] },
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
    };

    const provisioningItems = selectAttentionItems({
      ...baseInput,
      workspaceCreationJob: { workspaceId: ws.id, phase: 'provisioning' },
    });
    expect(provisioningItems).toHaveLength(1);
    expect(provisioningItems[0]?.info).toEqual({ level: 'running', rank: 4, label: '运行中' });
    expect(provisioningItems[0]?.preview).toBe('正在准备新工作区');

    const errorItems = selectAttentionItems({
      ...baseInput,
      workspaceCreationJob: { workspaceId: ws.id, phase: 'error' },
    });
    expect(errorItems).toHaveLength(1);
    expect(errorItems[0]?.info).toEqual({ level: 'error', rank: 2, label: '异常' });
    expect(errorItems[0]?.preview).toBe('创建工作区失败');
  });

  it('bubbles deep child attention, surfaces stopped_without_handoff, and ignores stale failed historical children', () => {
    const ws = makeWs('ws_deep', 400);
    const sesDeep = { ...makeSes('ses_deep', 'ws_deep', 'idle'), kind: 'workflow_node' as const };
    const staleFailedChild: WorkflowRun = {
      ...makeRun('r_stale_fail', 'ws_deep', 'error', { errorMessage: 'old fail' }),
      parentRunId: 'r_root',
      parentNodeId: 'n_sub',
      depth: 1,
    };
    const activeChild: WorkflowRun = {
      ...makeRun('r_child_live', 'ws_deep', 'stopped_without_handoff', {
        currentNodeId: 'n2',
        n2Sessions: ['ses_deep'],
      }),
      parentRunId: 'r_root',
      parentNodeId: 'n_sub',
      depth: 1,
    };
    const root: WorkflowRun = {
      ...makeRun('r_root', 'ws_deep', 'running', { currentNodeId: 'n_sub' }),
      graph: {
        nodes: [
          {
            id: 'n_sub',
            kind: 'subworkflow',
            title: 'Sub',
            reentry: 'new',
            subTemplateId: 'tpl_sub',
          },
        ],
        edges: [],
      },
      nodeStates: {
        n_sub: {
          status: 'running',
          round: 2,
          summary: '',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['r_stale_fail', 'r_child_live'],
        },
      },
    };

    const items = selectAttentionItems({
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [sesDeep.id]: sesDeep },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: {
        [root.id]: root,
        [staleFailedChild.id]: staleFailedChild,
        [activeChild.id]: activeChild,
      },
      workflowRunIdsByWorkspace: { [ws.id]: [staleFailedChild.id, root.id, activeChild.id] },
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.info).toEqual({ level: 'waiting', rank: 1, label: '待推进' });
    expect(items[0]?.targetWorkflowRunId).toBe('r_child_live');
    expect(items[0]?.targetSessionId).toBe('ses_deep');
    expect(
      resolveWorkflowRunSessionId(
        root,
        { [sesDeep.id]: sesDeep },
        { [root.id]: root, [activeChild.id]: activeChild },
      ),
    ).toBe('ses_deep');
  });

  it('does not flag workspace as error after a Form A failed child wakes parent and parent finishes the node', () => {
    const ws = makeWs('ws_recovered', 500);
    const sesDev = {
      ...makeSes('ses_dev', 'ws_recovered', 'idle'),
      kind: 'workflow_node' as const,
    };
    const failedChild: WorkflowRun = {
      ...makeRun('c_fail', 'ws_recovered', 'error', { errorMessage: 'old boom' }),
      parentRunId: 'r_main',
      parentNodeId: 'n1',
      parentSessionId: 'ses_dev',
      depth: 1,
    };
    const root: WorkflowRun = {
      ...makeRun('r_main', 'ws_recovered', 'running', { currentNodeId: 'n2' }),
      nodeStates: {
        n1: {
          status: 'done',
          round: 1,
          summary: 'Parent recovered and finished',
          artifactIds: [],
          sessionIds: ['ses_dev'],
          waitingSubworkflowRunId: null,
          dispatchedChildRunIds: ['c_fail'],
        },
        n2: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
    };
    const items = selectAttentionItems({
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [sesDev.id]: sesDev },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: { [root.id]: root, [failedChild.id]: failedChild },
      workflowRunIdsByWorkspace: { [ws.id]: [root.id, failedChild.id] },
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.info).toEqual({ level: 'running', rank: 4, label: '运行中' });
    expect(items[0]?.targetWorkflowRunId).toBe('r_main');
  });

  it('descends into running child subworkflow for preview and falls back for empty graphs', () => {
    const wsSub = makeWs('ws_sub', 500);
    const wsEmpty = makeWs('ws_empty', 400);
    const ns = {
      status: 'running' as const,
      round: 1,
      summary: '',
      artifactIds: [],
      sessionIds: [],
    };
    const base = makeRun('r_parent', 'ws_sub', 'running', { currentNodeId: 'n_sub' });
    const childRun: WorkflowRun = {
      ...base,
      id: 'c_live',
      parentRunId: 'r_parent',
      parentNodeId: 'n_sub',
      depth: 1,
      currentNodeId: 'cn2',
      graph: { nodes: [{ ...base.graph.nodes[1]!, id: 'cn2', title: 'ChildExec' }], edges: [] },
      nodeStates: { cn2: ns },
    };
    const parentRun: WorkflowRun = {
      ...base,
      graph: {
        nodes: [
          base.graph.nodes[0]!,
          { id: 'n_sub', kind: 'subworkflow', title: 'Sub', reentry: 'new', subTemplateId: 't' },
        ],
        edges: [],
      },
      nodeStates: { n1: { ...ns, status: 'done' }, n_sub: { ...ns, childRunIds: ['c_live'] } },
    };
    const emptyRun: WorkflowRun = {
      ...makeRun('r_empty', 'ws_empty', 'running', { currentNodeId: null }),
      graph: { nodes: [], edges: [] },
      nodeStates: {},
    };
    const items = selectAttentionItems({
      workspaceOrder: [wsSub.id, wsEmpty.id],
      workspacesById: { [wsSub.id]: wsSub, [wsEmpty.id]: wsEmpty },
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: { r_parent: parentRun, c_live: childRun, r_empty: emptyRun },
      workflowRunIdsByWorkspace: { ws_sub: ['r_parent', 'c_live'], ws_empty: ['r_empty'] },
    });
    expect(items.find((it) => it.workspace.id === 'ws_sub')?.preview).toBe('ChildExec · 1/2');
    expect(items.find((it) => it.workspace.id === 'ws_empty')?.preview).toBe('run_r_empty');
  });
});
