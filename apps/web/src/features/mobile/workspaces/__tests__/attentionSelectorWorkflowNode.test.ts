import type { PendingUserInputRequest, Session, WorkflowRun, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  getWorkspaceAttentionInfo,
  selectAttentionItems,
  selectRunningAttentionItems,
} from '../attentionSelector';

function makeWs(id = 'ws_adopted'): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: 'ses_node',
    activeSessionId: 'ses_node',
    title: 'Adopted WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeAdoptedNode(overrides: Partial<Session> = {}): Session {
  return {
    id: 'ses_node',
    workspaceId: 'ws_adopted',
    kind: 'workflow_node',
    workflowNodeRunId: 'wfr_1:n1',
    title: 'Adopted Node Session',
    provider: 'codex',
    providerLocked: true,
    modelId: 'm1',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 2,
    openedAt: 10,
    createdAt: 10,
    updatedAt: 20,
    ...overrides,
  };
}

describe('attentionSelector with adopted workflow_node tabs', () => {
  it('counts open workflow_node sessions for idle preview, pending input, and unread state', () => {
    const ws = makeWs();
    const ses = makeAdoptedNode();

    const idle = getWorkspaceAttentionInfo(ws.id, {
      sessionsById: { [ses.id]: ses },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
    });
    expect(idle.sessionCount).toBe(1);
    expect(idle.targetSessionId).toBe(ses.id);
    expect(idle.preview).toBe(ses.title);

    const req: PendingUserInputRequest = {
      requestId: 'req_1',
      sessionId: ses.id,
      turnId: 't_1',
      provider: 'codex',
      origin: 'codex_request_user_input',
      title: 'Confirm',
      questions: [
        {
          id: 'q1',
          kind: 'text',
          question: 'Proceed?',
          options: [],
          required: true,
          allowCustomInput: true,
        },
      ],
      createdAt: 10,
    };
    const waiting = selectAttentionItems({
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [ses.id]: ses },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: { [ses.id]: req },
      unreadCompletedSessionIds: {},
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
    });
    expect(waiting[0]?.info.level).toBe('waiting');
    expect(waiting[0]?.targetSessionId).toBe(ses.id);

    const unread = selectAttentionItems({
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [ses.id]: ses },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: { [ses.id]: true },
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
    });
    expect(unread[0]?.info.level).toBe('unread');
    expect(unread[0]?.targetSessionId).toBe(ses.id);
  });

  it('decouples selectRunningAttentionItems from waiting/error/unread and detects post-workflow, closed, and side running sessions', () => {
    const wsMixed: Workspace = { ...makeWs('ws_mixed'), lastUsedAt: 400 };
    const wsSide: Workspace = { ...makeWs('ws_side'), lastUsedAt: 300 };
    const wsClosed: Workspace = { ...makeWs('ws_closed'), lastUsedAt: 200 };
    const wsDone: Workspace = { ...makeWs('ws_done'), lastUsedAt: 100 };

    const sesWfPost = makeAdoptedNode({
      id: 'ses_wf_post',
      workspaceId: wsMixed.id,
      workflowNodeRunId: 'r_done:n1',
      status: 'running',
    });
    const sesUnread = makeAdoptedNode({
      id: 'ses_unread',
      workspaceId: wsMixed.id,
      kind: 'primary',
      workflowNodeRunId: undefined,
    });
    const sesParent = makeAdoptedNode({
      id: 'ses_parent',
      workspaceId: wsSide.id,
      kind: 'primary',
      workflowNodeRunId: undefined,
    });
    const sesSide = makeAdoptedNode({
      id: 'ses_side',
      workspaceId: wsSide.id,
      kind: 'side',
      parentSessionId: sesParent.id,
      workflowNodeRunId: undefined,
      status: 'running',
    });
    const sesClosed = makeAdoptedNode({
      id: 'ses_closed',
      workspaceId: wsClosed.id,
      kind: 'primary',
      workflowNodeRunId: undefined,
      status: 'running',
      closedAt: 10,
    });
    const sesIdle = makeAdoptedNode({
      id: 'ses_idle',
      workspaceId: wsDone.id,
      kind: 'primary',
      workflowNodeRunId: undefined,
    });

    const completedRun: WorkflowRun = {
      id: 'r_done',
      workspaceId: wsMixed.id,
      templateId: null,
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'Done Run',
      goal: '',
      status: 'completed',
      currentNodeId: null,
      graph: { nodes: [], edges: [] },
      nodeStates: {
        n1: {
          status: 'done',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [sesWfPost.id],
        },
      },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 1,
      updatedAt: 2,
      completedAt: 3,
    };

    const input = {
      workspaceOrder: [wsMixed.id, wsSide.id, wsClosed.id, wsDone.id],
      workspacesById: {
        [wsMixed.id]: wsMixed,
        [wsSide.id]: wsSide,
        [wsClosed.id]: wsClosed,
        [wsDone.id]: wsDone,
      },
      sessionsById: {
        [sesWfPost.id]: sesWfPost,
        [sesUnread.id]: sesUnread,
        [sesParent.id]: sesParent,
        [sesSide.id]: sesSide,
        [sesClosed.id]: sesClosed,
        [sesIdle.id]: sesIdle,
      },
      sessionIdsByWorkspace: {
        [wsMixed.id]: [sesWfPost.id, sesUnread.id],
        [wsSide.id]: [sesParent.id, sesSide.id],
        [wsClosed.id]: [sesClosed.id],
        [wsDone.id]: [sesIdle.id],
      },
      primarySessionIdsByWorkspace: {
        [wsMixed.id]: [sesUnread.id],
        [wsSide.id]: [sesParent.id],
        [wsClosed.id]: [sesClosed.id],
        [wsDone.id]: [sesIdle.id],
      },
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: { [sesUnread.id]: true as const },
      workflowRunsById: { [completedRun.id]: completedRun },
      workflowRunIdsByWorkspace: { [wsMixed.id]: [completedRun.id] },
    };

    const primary = selectAttentionItems(input);
    expect(primary.find((it) => it.workspace.id === wsMixed.id)?.info.level).toBe('unread');

    const running = selectRunningAttentionItems(input);
    expect(running.map((it) => it.workspace.id)).toEqual([wsMixed.id, wsSide.id, wsClosed.id]);
    expect(running[0]).toMatchObject({
      info: { level: 'running', rank: 4, label: '运行中' },
      targetSessionId: sesWfPost.id,
      targetWorkflowRunId: null,
    });
    expect(running[1]?.targetSessionId).toBe(sesParent.id);
    expect(running[2]?.targetSessionId).toBe(sesClosed.id);
  });

  it('deduplicates runningCount when an active workflow_node session belongs to a running root run', () => {
    const ws = makeWs('ws_dedup');
    const sesNode = makeAdoptedNode({
      id: 'ses_node_active',
      workspaceId: ws.id,
      workflowNodeRunId: 'r_live:n1',
      status: 'running',
    });
    const liveRun: WorkflowRun = {
      id: 'r_live',
      workspaceId: ws.id,
      templateId: null,
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'Live Run',
      goal: '',
      status: 'running',
      currentNodeId: 'n1',
      graph: {
        nodes: [
          {
            id: 'n1',
            kind: 'agent',
            title: 'Build',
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
          status: 'running',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [sesNode.id],
        },
      },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 1,
      updatedAt: 2,
      completedAt: null,
    };
    const running = selectRunningAttentionItems({
      workspaceOrder: [ws.id],
      workspacesById: { [ws.id]: ws },
      sessionsById: { [sesNode.id]: sesNode },
      sessionIdsByWorkspace: { [ws.id]: [sesNode.id] },
      primarySessionIdsByWorkspace: {},
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      workflowRunsById: { [liveRun.id]: liveRun },
      workflowRunIdsByWorkspace: { [ws.id]: [liveRun.id] },
    });
    expect(running).toHaveLength(1);
    expect(running[0]?.targetWorkflowRunId).toBe(liveRun.id);
    expect(running[0]?.targetSessionId).toBe(sesNode.id);
    expect(running[0]?.preview).toBe('Build · 0/1');
  });
});
