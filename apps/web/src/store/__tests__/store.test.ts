import type {
  BootstrapResponse,
  ModelDescriptor,
  Session,
  Turn,
  WorkDirectory,
  Workspace,
} from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import {
  clearSessionUnread,
  INITIAL_ENTITIES_STATE,
  reduceBootstrap,
  reduceServerWsEvent,
  reduceTurnsPage,
} from '../entitiesSlice';
import { DEFAULT_DRAFT_COMPOSER, resolveDraftModel } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';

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

describe('Normalized entities store & WS reducer', () => {
  it('hydrates bootstrap state and applies streaming WS events in order', () => {
    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [makeWorkspace('ws_1', 'ses_1')],
      sessions: [makeSession('ses_1', 'ws_1')],
      providers: [{ provider: 'codex', available: true, authenticated: true }],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };

    let state = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);
    expect(state.workspaceOrder).toEqual(['ws_1']);

    const turn: Turn = {
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: 'hello',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: 100,
    };

    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'turn_started', sessionId: 'ses_1', turn },
      'ses_1',
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_item_delta',
        sessionId: 'ses_1',
        turnId: 'trn_1',
        itemId: 'it_msg',
        itemType: 'assistant_text',
        seq: 1,
        textDelta: 'Hello ',
      },
      'ses_1',
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 3,
        type: 'turn_item_delta',
        sessionId: 'ses_1',
        turnId: 'trn_1',
        itemId: 'it_msg',
        itemType: 'assistant_text',
        seq: 1,
        textDelta: 'Izzy!',
      },
      'ses_1',
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 4,
        type: 'turn_finished',
        sessionId: 'ses_1',
        turnId: 'trn_1',
        status: 'completed',
        completedAt: 200,
      },
      'ses_1',
    );

    const storedTurn = state.turnsBySession['ses_1']?.[0];
    expect(storedTurn?.status).toBe('completed');
    expect(storedTurn?.items[0]?.type).toBe('assistant_text');
    if (storedTurn?.items[0]?.type === 'assistant_text') {
      expect(storedTurn.items[0].text).toBe('Hello Izzy!');
    }
  });

  it('evicts inactive cached sessions beyond the 16-session LRU cap', () => {
    let state = INITIAL_ENTITIES_STATE;
    const sessions: Record<string, Session> = {};
    for (let i = 1; i <= 18; i++) {
      sessions[`ses_${i}`] = makeSession(`ses_${i}`, `ws_${i}`);
    }
    state = { ...state, sessionsById: sessions };

    for (let i = 1; i <= 18; i++) {
      state = reduceTurnsPage(state, `ses_${i}`, [], false, false, 'ses_1');
    }

    expect(state.turnLruOrder).toHaveLength(16);
    expect(state.turnsBySession['ses_1']).toBeDefined(); // Pinned active session
    expect(state.turnsBySession['ses_2']).toBeUndefined(); // Evicted oldest inactive
    expect(state.turnsBySession['ses_3']).toBeUndefined();
  });

  it('resolves draft model fallback & validation and keeps workspaces empty until send', () => {
    const models: ModelDescriptor[] = [
      {
        id: 'gemini-2.5-flash',
        provider: 'antigravity',
        label: 'Gemini 2.5 Flash',
        familyLabel: 'Antigravity',
        thinkingOptions: [{ id: 'medium', label: 'Medium' }],
        defaultThinking: 'medium',
        supportsVision: true,
      },
      {
        id: 'gemini-2.5-pro-orch',
        provider: 'antigravity',
        label: 'Gemini Orchestrator',
        familyLabel: 'Antigravity',
        thinkingOptions: [],
        defaultThinking: 'default',
        supportsVision: true,
      },
      {
        id: 'gpt-6.3-astra',
        provider: 'codex',
        label: 'GPT-6.3-Astra',
        familyLabel: 'ChatGPT / Codex',
        thinkingOptions: [
          { id: 'low', label: 'Low' },
          { id: 'high', label: 'High' },
        ],
        defaultThinking: 'high',
        supportsVision: true,
      },
    ];

    expect(
      resolveDraftModel([], {
        provider: 'antigravity',
        modelId: 'custom-model',
        thinkingLevel: 'low',
      }),
    ).toEqual({
      provider: 'antigravity',
      modelId: 'custom-model',
      thinkingLevel: 'low',
    });

    expect(
      resolveDraftModel(models, {
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'low',
      }),
    ).toEqual({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'low',
    });

    expect(
      resolveDraftModel(models, {
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'xhigh',
      }),
    ).toEqual({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });

    expect(
      resolveDraftModel(models, {
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro-orch',
        thinkingLevel: 'high',
      }),
    ).toEqual({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro-orch',
      thinkingLevel: 'default',
    });

    expect(
      resolveDraftModel(models, {
        provider: 'codex',
        modelId: 'missing-model',
        thinkingLevel: 'high',
      }),
    ).toEqual({
      provider: 'antigravity',
      modelId: 'gemini-2.5-flash',
      thinkingLevel: 'medium',
    });

    expect(resolveDraftModel([])).toEqual({
      provider: DEFAULT_DRAFT_COMPOSER.provider,
      modelId: DEFAULT_DRAFT_COMPOSER.modelId,
      thinkingLevel: DEFAULT_DRAFT_COMPOSER.thinkingLevel,
    });

    const dir: WorkDirectory = {
      id: 'dir_1',
      name: 'demo-repo',
      path: '/tmp/demo-repo',
      kind: 'git',
      collapsed: false,
      createdAt: 100,
    };

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      directoriesById: { dir_1: dir },
      directoryOrder: ['dir_1'],
      models,
      activeWorkspaceId: null,
      lastSelectedModel: null,
      draftComposer: DEFAULT_DRAFT_COMPOSER,
    });
    expect(useWorkbenchStore.getState().directoriesById['dir_1']).toEqual(dir);
    useWorkbenchStore.getState().openDraftComposer('dir_1');
    let next = useWorkbenchStore.getState();
    expect(next.activeWorkspaceId).toBeNull();
    expect(next.workspacesById).toEqual({});
    expect(next.workspaceOrder).toEqual([]);
    expect(next.draftComposer).toEqual({
      directoryId: 'dir_1',
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });

    useWorkbenchStore.getState().openDraftComposer(null);
    next = useWorkbenchStore.getState();
    expect(next.activeWorkspaceId).toBeNull();
    expect(next.workspacesById).toEqual({});
    expect(next.workspaceOrder).toEqual([]);
    expect(next.draftComposer.directoryId).toBeNull();

    // Opening a draft from an existing persisted workspace clears activeWorkspaceId without creating another workspace
    const ws = { ...makeWorkspace('ws_1', 'ses_1'), directoryId: 'dir_1', kind: 'git' as const };
    const ses = {
      ...makeSession('ses_1', 'ws_1'),
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-flash',
      thinkingLevel: 'medium',
    };
    useWorkbenchStore.setState({
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses },
      activeWorkspaceId: 'ws_1',
    });

    useWorkbenchStore.getState().openDraftComposer();
    next = useWorkbenchStore.getState();
    expect(next.activeWorkspaceId).toBeNull();
    expect(next.workspaceOrder).toEqual(['ws_1']);
    expect(next.draftComposer).toEqual({
      directoryId: 'dir_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-flash',
      thinkingLevel: 'medium',
    });

    // Explicit lastSelectedModel overrides the currently viewed workspace's model
    useWorkbenchStore.getState().setDraftComposerModel('codex', 'gpt-6.3-astra', 'low');
    useWorkbenchStore.setState({ activeWorkspaceId: 'ws_1' });
    useWorkbenchStore.getState().openDraftComposer();
    next = useWorkbenchStore.getState();
    expect(next.lastSelectedModel).toEqual({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'low',
    });
    expect(next.draftComposer).toEqual({
      directoryId: 'dir_1',
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'low',
    });
  });

  it('hydrates queuesBySession from bootstrap and handles queue_updated WS events', () => {
    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [makeWorkspace('ws_1', 'ses_1')],
      sessions: [makeSession('ses_1', 'ws_1')],
      queuesBySession: {
        ses_1: {
          batches: [
            {
              id: 'qb_1',
              messages: [{ id: 'qm_1', text: 'first', attachments: [], createdAt: 100 }],
            },
          ],
          paused: false,
        },
      },
      providers: [{ provider: 'codex', available: true, authenticated: true }],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };

    let state = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);
    expect(state.queuesBySession['ses_1']?.paused).toBe(false);
    expect(state.queuesBySession['ses_1']?.batches).toHaveLength(1);

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 10,
        type: 'queue_updated',
        sessionId: 'ses_1',
        batches: [
          {
            id: 'qb_grp',
            messages: [
              { id: 'qm_1', text: 'first', attachments: [], createdAt: 100 },
              { id: 'qm_2', text: 'second', attachments: [], createdAt: 101 },
            ],
          },
        ],
        paused: true,
      },
      'ses_1',
    );
    expect(state.queuesBySession['ses_1']?.paused).toBe(true);
    expect(state.queuesBySession['ses_1']?.batches[0]?.messages).toHaveLength(2);
  });

  it('tracks unread completion green dot per session for background sessions and clears on open/start/archive', () => {
    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [makeWorkspace('ws_1', 'ses_1'), makeWorkspace('ws_2', 'ses_2')],
      sessions: [makeSession('ses_1', 'ws_1'), makeSession('ses_2', 'ws_2')],
      providers: [{ provider: 'codex', available: true, authenticated: true }],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };
    const finish = (
      seq: number,
      sessionId: string,
      status: Exclude<Turn['status'], 'running'>,
    ) => ({
      eventSeq: seq,
      type: 'turn_finished' as const,
      sessionId,
      turnId: `trn_${seq}`,
      status,
      completedAt: 200 + seq,
    });

    let state = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);

    state = reduceServerWsEvent(state, finish(1, 'ses_1', 'completed'), 'ses_1');
    expect(state.unreadCompletedSessionIds['ses_1']).toBeUndefined();

    state = reduceServerWsEvent(state, finish(2, 'ses_2', 'interrupted'), 'ses_1');
    state = reduceServerWsEvent(state, finish(3, 'ses_2', 'failed'), 'ses_1');
    expect(state.unreadCompletedSessionIds['ses_2']).toBeUndefined();

    state = reduceServerWsEvent(state, finish(4, 'ses_2', 'completed'), 'ses_1');
    expect(state.unreadCompletedSessionIds['ses_2']).toBe(true);

    state = reduceBootstrap(state, boot);
    expect(state.unreadCompletedSessionIds['ses_2']).toBe(true);

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 5,
        type: 'turn_started',
        sessionId: 'ses_2',
        turn: {
          id: 'trn_5',
          sessionId: 'ses_2',
          seq: 2,
          userText: 'next',
          userAttachments: [],
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          status: 'running',
          items: [],
          createdAt: 210,
        },
      },
      'ses_1',
    );
    expect(state.unreadCompletedSessionIds['ses_2']).toBeUndefined();

    state = reduceServerWsEvent(state, finish(6, 'ses_2', 'completed'), 'ses_1');
    expect(state.unreadCompletedSessionIds['ses_2']).toBe(true);
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 7,
        type: 'workspace_updated',
        workspace: { ...makeWorkspace('ws_2', 'ses_2'), status: 'archived' },
      },
      'ses_1',
    );
    expect(state.unreadCompletedSessionIds['ses_2']).toBeUndefined();

    state = reduceServerWsEvent(state, finish(8, 'ses_1', 'completed'), null);
    expect(state.unreadCompletedSessionIds['ses_1']).toBe(true);
    state = clearSessionUnread(state, 'ses_1');
    expect(state.unreadCompletedSessionIds['ses_1']).toBeUndefined();
  });

  it('returns queued, dispatched, or failed from enqueueMessage', async () => {
    const spy = vi.spyOn(daemonClient, 'enqueueMessage');
    spy.mockResolvedValueOnce({
      sessionId: 'ses_q',
      batches: [
        { id: 'qb_1', messages: [{ id: 'qm_1', text: 'a', attachments: [], createdAt: 1 }] },
      ],
      paused: false,
    });
    expect(await useWorkbenchStore.getState().enqueueMessage('ses_q', 'a')).toBe('queued');
    spy.mockResolvedValueOnce({ sessionId: 'ses_q', batches: [], paused: false });
    expect(await useWorkbenchStore.getState().enqueueMessage('ses_q', 'b')).toBe('dispatched');
    spy.mockRejectedValueOnce(new Error('network fail'));
    expect(await useWorkbenchStore.getState().enqueueMessage('ses_q', 'c')).toBe('failed');
    spy.mockRestore();
  });
});
