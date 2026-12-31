import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor, Session, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { InlineSessionCard, navigateToReferencedSession } from '../InlineSessionCard';

const MODEL: ModelDescriptor = {
  id: 'gpt-6.3-astra',
  provider: 'codex',
  label: 'GPT-6.3 Astra',
  familyLabel: 'Codex',
  defaultThinking: 'high',
  thinkingOptions: [{ id: 'high', label: 'High' }],
  supportsVision: false,
};

function makeWorkspace(id: string, title: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(
  id: string,
  workspaceId: string,
  status: Session['status'],
  overrides: Partial<Session> = {},
): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: `Title ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status,
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  };
}

describe('InlineSessionCard', () => {
  const initialState = useWorkbenchStore.getState();

  beforeEach(() => {
    const ws1 = makeWorkspace('ws_1', 'Alpha');
    const ws2 = makeWorkspace('ws_2', 'Beta');
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: 'ws_1',
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: {
        ses_running: makeSession('ses_running', 'ws_1', 'running'),
        ses_waiting: makeSession('ses_waiting', 'ws_1', 'running'),
        ses_done: makeSession('ses_done', 'ws_1', 'idle'),
        ses_error: makeSession('ses_error', 'ws_2', 'error'),
        ses_closed: makeSession('ses_closed', 'ws_2', 'idle', { closedAt: 150 }),
        ses_node: makeSession('ses_node', 'ws_2', 'idle', { kind: 'workflow_node' }),
      },
      primarySessionIdsByWorkspace: {
        ws_1: ['ses_running', 'ses_waiting', 'ses_done'],
        ws_2: ['ses_error', 'ses_closed'],
      },
      pendingUserInputsBySession: {
        ses_waiting: {
          requestId: 'req_1',
          sessionId: 'ses_waiting',
          turnId: 'trn_1',
          provider: 'codex',
          origin: 'codex_request_user_input',
          questions: [
            {
              id: 'q1',
              question: '确认继续吗？',
              kind: 'single_select',
              required: true,
              allowCustomInput: false,
              options: [{ id: 'yes', label: '继续' }],
            },
          ],
          createdAt: 100,
        },
      },
      models: [MODEL],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState(initialState, true);
  });

  it('renders live SessionStatusCard states with desktop width cap and mobile compact full width', () => {
    const runningHtml = renderToStaticMarkup(<InlineSessionCard sessionId="ses_running" />);
    expect(runningHtml).toContain('data-inline-session-card="ses_running"');
    expect(runningHtml).toContain('data-session-status-card="running"');
    expect(runningHtml).toContain('max-w-[min(92%,420px)]');
    expect(runningHtml).toContain('GPT-6.3 Astra');

    const waitingHtml = renderToStaticMarkup(<InlineSessionCard sessionId="ses_waiting" compact />);
    expect(waitingHtml).toContain('data-session-status-card="waiting"');
    expect(waitingHtml).toContain('确认继续吗？');
    expect(waitingHtml).toContain('max-w-full');
    expect(waitingHtml).not.toContain('max-w-[min(92%,420px)]');

    const doneHtml = renderToStaticMarkup(<InlineSessionCard sessionId="ses_done" />);
    expect(doneHtml).toContain('data-session-status-card="done"');

    const errorHtml = renderToStaticMarkup(<InlineSessionCard sessionId="ses_error" />);
    expect(errorHtml).toContain('data-session-status-card="error"');
  });

  it('renders deleted fallback pill when referenced session does not exist', () => {
    const html = renderToStaticMarkup(<InlineSessionCard sessionId="ses_deleted" />);
    expect(html).toContain('data-session-ref-deleted="ses_deleted"');
    expect(html).toContain('会话已不存在');
    expect(html).not.toContain('data-session-status-card');
  });

  it('routes navigation across side, workflow_node, mobile onOpenSession, and desktop primary sessions', async () => {
    const ws2 = useWorkbenchStore.getState().workspacesById.ws_2!;
    const sesClosed = useWorkbenchStore.getState().sessionsById.ses_closed!;
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws2 });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: ws2 });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: ws2,
      session: { ...sesClosed, closedAt: undefined },
    });

    const onOpenOrigin = vi.fn();
    const onOpenSession = vi.fn();
    const openNodeSpy = vi.spyOn(useWorkbenchStore.getState(), 'openWorkflowNodeSession');
    const selectWsSpy = vi.spyOn(useWorkbenchStore.getState(), 'selectWorkspace');

    // Side session -> onOpenOriginSession
    await navigateToReferencedSession({
      sessionId: 'ses_side',
      workspaceId: 'ws_1',
      kind: 'side',
      onOpenOriginSession: onOpenOrigin,
      onOpenSession,
    });
    expect(onOpenOrigin).toHaveBeenCalledWith('ses_side');
    expect(onOpenSession).not.toHaveBeenCalled();

    // Workflow node mobile -> onOpenSession
    await navigateToReferencedSession({
      sessionId: 'ses_node',
      workspaceId: 'ws_2',
      kind: 'workflow_node',
      onOpenSession,
    });
    expect(onOpenSession).toHaveBeenCalledWith('ws_2', 'ses_node');

    // Workflow node desktop -> openWorkflowNodeSession
    await navigateToReferencedSession({
      sessionId: 'ses_node',
      workspaceId: 'ws_2',
      kind: 'workflow_node',
    });
    expect(openNodeSpy).toHaveBeenCalledWith('ses_node');

    // Primary mobile -> onOpenSession
    onOpenSession.mockClear();
    await navigateToReferencedSession({
      sessionId: 'ses_error',
      workspaceId: 'ws_2',
      kind: 'primary',
      onOpenSession,
    });
    expect(onOpenSession).toHaveBeenCalledWith('ws_2', 'ses_error');

    // Primary desktop same workspace open -> direct selectSessionTab without selectWorkspace
    selectWsSpy.mockClear();
    useWorkbenchStore.setState({ mainView: 'workspace', activeWorkspaceId: 'ws_1' });
    await navigateToReferencedSession({
      sessionId: 'ses_done',
      workspaceId: 'ws_1',
      kind: 'primary',
    });
    expect(selectWsSpy).not.toHaveBeenCalled();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace.ws_1).toBe('ses_done');

    // Primary desktop cross-workspace closed -> selectWorkspace then reopenSessionTab
    selectWsSpy.mockClear();
    await navigateToReferencedSession({
      sessionId: 'ses_closed',
      workspaceId: 'ws_2',
      kind: 'primary',
    });
    expect(selectWsSpy).toHaveBeenCalledWith('ws_2');
    expect(reopenSpy).toHaveBeenCalledWith('ses_closed');
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBe('ws_2');
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace.ws_2).toBe('ses_closed');
  });
});
