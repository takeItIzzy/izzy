import type { BootstrapResponse, Session, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { resolveUserInputKeyboardOwner } from '@/features/chat/SessionUserInputDock';
import { INITIAL_ENTITIES_STATE, reduceBootstrap, reduceServerWsEvent } from '../entitiesSlice';

function makeWorkspace(id: string, sesId: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: sesId,
    activeSessionId: sesId,
    title: `WS ${id}`,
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

function makeSession(id: string, wsId: string): Session {
  return {
    id,
    workspaceId: wsId,
    kind: 'primary',
    title: `WS ${wsId}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

describe('userInput entities reducer', () => {
  it('hydrates pending user input from bootstrap, updates via WS, and prunes stale drafts', () => {
    const req1 = {
      requestId: 'req_s1',
      sessionId: 'ses_1',
      turnId: 'trn_1',
      provider: 'codex' as const,
      origin: 'codex_request_user_input' as const,
      questions: [
        {
          id: 'q1',
          question: 'Pick one',
          kind: 'single_select' as const,
          required: true,
          allowCustomInput: true,
          options: [{ id: 'a', label: 'A' }],
        },
      ],
      createdAt: 100,
    };

    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [makeWorkspace('ws_1', 'ses_1')],
      sessions: [makeSession('ses_1', 'ws_1')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      pendingUserInputsBySession: { ses_1: req1 },
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };

    let state = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);
    expect(state.pendingUserInputsBySession['ses_1']?.requestId).toBe('req_s1');

    state = {
      ...state,
      userInputDraftsByRequestId: {
        req_s1: { q1: { selectedOptionIds: ['a'], customText: '' } },
      },
    };

    const req2 = { ...req1, requestId: 'req_s2', createdAt: 200 };
    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'user_input_updated', sessionId: 'ses_1', pending: req2 },
      'ses_1',
    );
    expect(state.pendingUserInputsBySession['ses_1']?.requestId).toBe('req_s2');
    expect(state.userInputDraftsByRequestId['req_s1']).toBeUndefined();

    state = reduceServerWsEvent(
      state,
      { eventSeq: 2, type: 'user_input_updated', sessionId: 'ses_1', pending: null },
      'ses_1',
    );
    expect(state.pendingUserInputsBySession['ses_1']).toBeUndefined();
  });

  it('arbitrates keyboard shortcut ownership between primary session and open per-tab SideChat panel', () => {
    const reqPrimary = {
      requestId: 'req_p',
      sessionId: 'ses_p',
      turnId: 'trn_p',
      provider: 'codex' as const,
      origin: 'codex_request_user_input' as const,
      questions: [
        {
          id: 'q1',
          question: 'P',
          kind: 'text' as const,
          required: true,
          allowCustomInput: true,
          options: [],
        },
      ],
      createdAt: 100,
    };
    const reqSide = { ...reqPrimary, requestId: 'req_s', sessionId: 'ses_s' };

    expect(
      resolveUserInputKeyboardOwner({
        sideChatOpen: true,
        primarySessionId: 'ses_p',
        sideSessionId: 'ses_s',
        pendingUserInputsBySession: { ses_p: reqPrimary, ses_s: reqSide },
      }),
    ).toBe('side');

    expect(
      resolveUserInputKeyboardOwner({
        sideChatOpen: false,
        primarySessionId: 'ses_p',
        sideSessionId: 'ses_s',
        pendingUserInputsBySession: { ses_p: reqPrimary, ses_s: reqSide },
      }),
    ).toBe('primary');

    expect(
      resolveUserInputKeyboardOwner({
        sideChatOpen: true,
        primarySessionId: 'ses_p',
        sideSessionId: 'ses_s',
        pendingUserInputsBySession: { ses_p: reqPrimary },
      }),
    ).toBe('primary');
  });
});
