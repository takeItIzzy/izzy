import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PendingUserInputRequest, Session, WorkflowRun, Workspace } from '@izzy/shared';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkspaceRow } from '../WorkspaceRow';

const initialState = useWorkbenchStore.getState();

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_row',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Row WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
    ...overrides,
  };
}

function makeSes(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_row',
    kind: 'primary',
    title: id,
    provider: 'codex',
    providerLocked: false,
    modelId: 'm1',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function makeRun(status: WorkflowRun['status'], overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 'wfr_1',
    workspaceId: 'ws_row',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Run',
    goal: '',
    status,
    currentNodeId: status === 'completed' ? null : 'n1',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: 'Step',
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
        status: status === 'completed' ? 'done' : status === 'error' ? 'error' : 'running',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_wf'],
      },
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    limitEdgeId: null,
    errorMessage: status === 'error' ? 'boom' : null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 1,
    updatedAt: 2,
    completedAt: status === 'completed' ? 3 : null,
    ...overrides,
  };
}

function renderRow(ws = makeWs()): string {
  return renderToStaticMarkup(
    <WorkspaceRow workspace={ws} isSelected={false} onSelect={vi.fn()} />,
  );
}

function seedSessions(
  sessions: Session[],
  extra: Partial<ReturnType<typeof useWorkbenchStore.getState>> = {},
) {
  const sessionsById: Record<string, Session> = {};
  const primaryIds: string[] = [];
  const allIds: string[] = [];
  for (const s of sessions) {
    sessionsById[s.id] = s;
    allIds.push(s.id);
    if (s.kind === 'primary') primaryIds.push(s.id);
  }
  useWorkbenchStore.setState({
    workspacesById: { ws_row: makeWs() },
    sessionsById,
    sessionIdsByWorkspace: { ws_row: allIds },
    primarySessionIdsByWorkspace: primaryIds.length > 0 ? { ws_row: primaryIds } : {},
    pendingUserInputsBySession: {},
    unreadCompletedSessionIds: {},
    workflowRunsById: {},
    workflowRunIdsByWorkspace: {},
    workspaceCreationJob: null,
    ...extra,
  });
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('WorkspaceRow', () => {
  it('shows blue pulse for post-workflow running workflow_node and side sessions', () => {
    const wfPost = makeSes('ses_wf', {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_1:n1',
      status: 'running',
    });
    const completedRun = makeRun('completed');
    seedSessions([wfPost], {
      workflowRunsById: { [completedRun.id]: completedRun },
      workflowRunIdsByWorkspace: { ws_row: [completedRun.id] },
    });
    expect(renderRow()).toContain('bg-primary');
    expect(renderRow()).toContain('animate-pulse');

    const wfParent = makeSes('ses_wf', { kind: 'workflow_node', status: 'idle' });
    const sideRun = makeSes('ses_side', {
      kind: 'side',
      parentSessionId: 'ses_wf',
      status: 'running',
    });
    seedSessions([wfParent, sideRun]);
    expect(renderRow()).toContain('bg-primary');
  });

  it('shows green dot for unread workflow_node and ranks waiting > error > unread > running > idle', () => {
    const wfDone = makeSes('ses_wf', { kind: 'workflow_node', status: 'idle' });
    const running = makeSes('ses_run', { status: 'running' });
    const errored = makeSes('ses_err', { status: 'error' });
    const pendingReq: PendingUserInputRequest = {
      requestId: 'req_1',
      sessionId: 'ses_run',
      turnId: 't_1',
      provider: 'codex',
      origin: 'codex_request_user_input',
      createdAt: 1,
      questions: [
        {
          id: 'q1',
          kind: 'text',
          question: 'Need input?',
          options: [],
          required: true,
          allowCustomInput: true,
        },
      ],
    };

    // Unread > running
    seedSessions([wfDone, running], {
      unreadCompletedSessionIds: { ses_wf: true },
    });
    expect(renderRow()).toContain('bg-success');

    // Error > unread > running
    seedSessions([wfDone, running, errored], {
      unreadCompletedSessionIds: { ses_wf: true },
    });
    expect(renderRow()).toContain('bg-destructive');

    // Waiting > error > unread > running
    seedSessions([wfDone, running, errored], {
      unreadCompletedSessionIds: { ses_wf: true },
      pendingUserInputsBySession: { ses_run: pendingReq },
    });
    expect(renderRow()).toContain('bg-warning');

    // Idle
    seedSessions([wfDone]);
    expect(renderRow()).not.toContain('rounded-full bg-');
  });

  it('maps stopped_without_handoff and paused_limit to yellow dot and hides dots for archived workspaces', () => {
    const wfRunStopped = makeRun('stopped_without_handoff');
    seedSessions([], {
      workflowRunsById: { [wfRunStopped.id]: wfRunStopped },
      workflowRunIdsByWorkspace: { ws_row: [wfRunStopped.id] },
    });
    expect(renderRow()).toContain('bg-warning');

    const wfRunLimit = makeRun('paused_limit');
    seedSessions([], {
      workflowRunsById: { [wfRunLimit.id]: wfRunLimit },
      workflowRunIdsByWorkspace: { ws_row: [wfRunLimit.id] },
    });
    expect(renderRow()).toContain('bg-warning');

    const archivedWs = makeWs({ status: 'archived' });
    useWorkbenchStore.setState({ workspacesById: { ws_row: archivedWs } });
    expect(renderRow(archivedWs)).not.toContain('rounded-full bg-');
  });
});
