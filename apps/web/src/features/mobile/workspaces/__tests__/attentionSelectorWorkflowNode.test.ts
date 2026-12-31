import type { PendingUserInputRequest, Session, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { getWorkspaceAttentionInfo, selectAttentionItems } from '../attentionSelector';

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
});
