import { renderToStaticMarkup } from 'react-dom/server';
import type { Session, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { ChatView } from '../ChatView';

const ws: Workspace = {
  id: 'ws_load',
  directoryId: null,
  primarySessionId: 'ses_load',
  activeSessionId: 'ses_load',
  title: 'Loading Test WS',
  kind: 'scratch',
  status: 'active',
  sourcePath: '/tmp/ws_load',
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 1,
  createdAt: 1,
};

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'ses_load',
    workspaceId: 'ws_load',
    kind: 'primary',
    title: 'Loading Session',
    provider: 'antigravity',
    providerLocked: true,
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount: 16,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('ChatView loading & error states', () => {
  const initialState = useWorkbenchStore.getState();

  afterEach(() => {
    useWorkbenchStore.setState(initialState, true);
  });

  it('renders flex-1 ConversationLoadingStage when an existing session is waiting for turns', () => {
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { ses_load: makeSession() },
      primarySessionIdsByWorkspace: { [ws.id]: ['ses_load'] },
      activeSessionIdByWorkspace: { [ws.id]: 'ses_load' },
      turnsBySession: {},
      loadingTurnsBySession: {},
      turnLoadErrorBySession: {},
    });

    const html = renderToStaticMarkup(<ChatView />);
    expect(html).toContain('flex-1');
    expect(html).toContain('data-loading-stage="session"');
    expect(html).not.toBe('');
  });

  it('renders flex-1 retry button when loading turns failed', () => {
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { ses_load: makeSession() },
      primarySessionIdsByWorkspace: { [ws.id]: ['ses_load'] },
      activeSessionIdByWorkspace: { [ws.id]: 'ses_load' },
      turnsBySession: {},
      loadingTurnsBySession: {},
      turnLoadErrorBySession: { ses_load: 'network timeout' },
    });

    const html = renderToStaticMarkup(<ChatView />);
    expect(html).toContain('flex-1');
    expect(html).toContain('重试');
    expect(html).not.toContain('data-loading-stage');
  });

  it('returns null for brand-new draft sessions so the Composer remains centered', () => {
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { ses_load: makeSession({ providerLocked: false, turnCount: 0 }) },
      primarySessionIdsByWorkspace: { [ws.id]: ['ses_load'] },
      activeSessionIdByWorkspace: { [ws.id]: 'ses_load' },
      turnsBySession: {},
      loadingTurnsBySession: {},
      turnLoadErrorBySession: {},
    });

    const html = renderToStaticMarkup(<ChatView />);
    expect(html).toBe('');
  });
});
