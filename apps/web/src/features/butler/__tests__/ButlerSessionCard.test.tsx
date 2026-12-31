import type { ModelDescriptor, Session, WorkflowRun, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  resolveButlerSessionCardModel,
  type ButlerSessionCardStoreSlice,
} from '../ButlerSessionCard';

const model: ModelDescriptor = {
  id: 'm1',
  provider: 'codex',
  label: 'M1',
  familyLabel: 'Codex',
  thinkingOptions: [{ id: 'high', label: 'High' }],
  defaultThinking: 'high',
  supportsVision: false,
};

function makeState(
  sessions: Session[],
  overrides: Partial<ButlerSessionCardStoreSlice> = {},
): ButlerSessionCardStoreSlice {
  const ws: Workspace = {
    id: 'ws_b',
    directoryId: null,
    primarySessionId: sessions[0]?.id ?? 'ses_1',
    activeSessionId: sessions[0]?.id ?? 'ses_1',
    title: 'Butler WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
  };
  const sessionsById: Record<string, Session> = {};
  const primaryIds: string[] = [];
  const allIds: string[] = [];
  for (const s of sessions) {
    sessionsById[s.id] = s;
    allIds.push(s.id);
    if (s.kind === 'primary') primaryIds.push(s.id);
  }
  return {
    workspacesById: { ws_b: ws },
    directoriesById: {},
    sessionsById,
    sessionIdsByWorkspace: { ws_b: allIds },
    primarySessionIdsByWorkspace: primaryIds.length > 0 ? { ws_b: primaryIds } : {},
    pendingUserInputsBySession: {},
    unreadCompletedSessionIds: {},
    workflowRunsById: {},
    workflowRunIdsByWorkspace: {},
    models: [model],
    ...overrides,
  };
}

describe('resolveButlerSessionCardModel for workflow_node workspaces', () => {
  it('surfaces running post-workflow workflow_node and prioritizes unread over running', () => {
    const wfRunning: Session = {
      id: 'ses_wf_run',
      workspaceId: 'ws_b',
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_done:n1',
      title: 'Follow-up Deploy',
      provider: 'codex',
      providerLocked: false,
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 2,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const completedRun: WorkflowRun = {
      id: 'wfr_done',
      workspaceId: 'ws_b',
      templateId: null,
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'Deploy Flow',
      goal: '',
      status: 'completed',
      currentNodeId: null,
      graph: { nodes: [], edges: [] },
      nodeStates: {},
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
    const entity = { kind: 'workspace' as const, id: 'ws_b', title: 'Butler WS', subtitle: '' };

    const runningVm = resolveButlerSessionCardModel(
      entity,
      makeState([wfRunning], {
        workflowRunsById: { [completedRun.id]: completedRun },
        workflowRunIdsByWorkspace: { ws_b: [completedRun.id] },
      }),
    );
    expect(runningVm.status).toBe('running');
    expect(runningVm.statusLabel).toBe('运行中');
    expect(runningVm.preview).toBe('Follow-up Deploy');
    expect(runningVm.footerMeta).toBe('1 会话');

    const wfUnread: Session = { ...wfRunning, id: 'ses_wf_done', title: 'Review', status: 'idle' };
    const unreadVm = resolveButlerSessionCardModel(
      entity,
      makeState([wfRunning, wfUnread], {
        unreadCompletedSessionIds: { ses_wf_done: true },
        workflowRunsById: { [completedRun.id]: completedRun },
        workflowRunIdsByWorkspace: { ws_b: [completedRun.id] },
      }),
    );
    expect(unreadVm.status).toBe('done');
    expect(unreadVm.statusLabel).toBe('已完成');
    expect(unreadVm.preview).toBe('Review');
  });
});
