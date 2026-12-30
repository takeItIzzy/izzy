import type { Session, Turn, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import {
  hasCompleteTurnsCache,
  INITIAL_ENTITIES_STATE,
  mergeSendTurnResult,
  type NormalizedEntitiesState,
  reduceServerWsEvent,
  reduceTurnsPage,
} from '../entitiesSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';

function makeWorkspace(id: string, activeSessionId: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: activeSessionId,
    activeSessionId,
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

function makeSession(id: string, workspaceId: string, turnCount = 16): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'antigravity',
    providerLocked: true,
    modelId: 'gemini-2.5-pro-orch',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeTurn(sessionId: string, seq: number, status: Turn['status'] = 'completed'): Turn {
  return {
    id: `trn_${seq}`,
    sessionId,
    seq,
    userText: `prompt ${seq}`,
    userAttachments: [],
    provider: 'antigravity',
    modelId: 'gemini-2.5-pro-orch',
    thinkingLevel: 'default',
    status,
    items: [],
    createdAt: seq * 100,
    ...(status === 'completed' ? { completedAt: seq * 100 + 50 } : {}),
  };
}

describe('Turns cache hydration guards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('ignores background turn_started (seq > 1) on unhydrated sessions while keeping unread tracking and full hydration on tab switch', async () => {
    const ws = makeWorkspace('ws_1', 'ses_other');
    const sesBg = makeSession('ses_bg', 'ws_1', 15);
    const sesOther = makeSession('ses_other', 'ws_1', 1);
    const allTurns = Array.from({ length: 16 }, (_, idx) => makeTurn('ses_bg', idx + 1));

    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_bg: sesBg, ses_other: sesOther },
      primarySessionIdsByWorkspace: { ws_1: ['ses_bg', 'ses_other'] },
      unreadCompletedSessionIds: { ses_bg: true as const },
    };

    const turn16 = makeTurn('ses_bg', 16, 'running');
    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'turn_started', sessionId: 'ses_bg', turn: turn16 },
      'ses_other',
    );
    expect(state.unreadCompletedSessionIds['ses_bg']).toBeUndefined();
    expect(state.turnsBySession['ses_bg']).toBeUndefined();

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_item_delta',
        sessionId: 'ses_bg',
        turnId: turn16.id,
        itemId: 'it_1',
        itemType: 'assistant_text',
        seq: 1,
        textDelta: 'streaming chunk',
      },
      'ses_other',
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 3,
        type: 'turn_item_upsert',
        sessionId: 'ses_bg',
        turnId: turn16.id,
        item: { id: 'it_2', seq: 2, type: 'assistant_text', text: 'final text' },
      },
      'ses_other',
    );
    expect(state.turnsBySession['ses_bg']).toBeUndefined();

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 4,
        type: 'turn_finished',
        sessionId: 'ses_bg',
        turnId: turn16.id,
        status: 'completed',
        completedAt: 2000,
      },
      'ses_other',
    );
    expect(state.turnsBySession['ses_bg']).toBeUndefined();
    expect(state.unreadCompletedSessionIds['ses_bg']).toBe(true);

    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: allTurns, hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: { ...ws, activeSessionId: 'ses_bg' },
    });

    useWorkbenchStore.setState({
      ...state,
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_other' },
    });

    await useWorkbenchStore.getState().selectSessionTab('ws_1', 'ses_bg');
    expect(listTurnsSpy).toHaveBeenCalledWith('ses_bg', undefined, 20, {
      mode: 'summary',
      signal: expect.any(AbortSignal),
    });
    expect(useWorkbenchStore.getState().turnsBySession['ses_bg']?.map((t) => t.seq)).toEqual(
      Array.from({ length: 16 }, (_, idx) => idx + 1),
    );
    expect(useWorkbenchStore.getState().hasMoreTurnsBySession['ses_bg']).toBe(false);
    expect(useWorkbenchStore.getState().unreadCompletedSessionIds['ses_bg']).toBeUndefined();
  });

  it('initializes turns cache for brand-new session turn_started (seq === 1) and accepts streaming events', () => {
    const turn1 = makeTurn('ses_new', 1, 'running');
    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      sessionsById: { ses_new: makeSession('ses_new', 'ws_1', 1) },
    };

    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'turn_started', sessionId: 'ses_new', turn: turn1 },
      'ses_new',
    );
    expect(state.turnsBySession['ses_new']?.map((t) => t.seq)).toEqual([1]);
    expect(state.hasMoreTurnsBySession['ses_new']).toBe(false);

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_item_delta',
        sessionId: 'ses_new',
        turnId: turn1.id,
        itemId: 'it_msg',
        itemType: 'assistant_text',
        seq: 1,
        textDelta: 'hi',
      },
      'ses_new',
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 3,
        type: 'turn_finished',
        sessionId: 'ses_new',
        turnId: turn1.id,
        status: 'completed',
        completedAt: 500,
      },
      'ses_new',
    );

    const stored = state.turnsBySession['ses_new']?.[0];
    expect(stored?.status).toBe('completed');
    expect(stored?.items[0]).toEqual({
      id: 'it_msg',
      seq: 1,
      type: 'assistant_text',
      text: 'hi',
    });
  });

  it('appends turn_started (seq > 1) normally when the session is already hydrated', () => {
    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      sessionsById: { ses_1: makeSession('ses_1', 'ws_1', 2) },
    };
    state = reduceTurnsPage(state, 'ses_1', [makeTurn('ses_1', 1)], false, false, 'ses_1');
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_started',
        sessionId: 'ses_1',
        turn: makeTurn('ses_1', 2, 'running'),
      },
      'ses_1',
    );

    expect(state.turnsBySession['ses_1']?.map((t) => t.seq)).toEqual([1, 2]);
    expect(state.hasMoreTurnsBySession['ses_1']).toBe(false);
  });

  it('detects incomplete turns caches via hasCompleteTurnsCache and re-hydrates on selectSessionTab', async () => {
    const ws = makeWorkspace('ws_1', 'ses_other');
    const sesPartial = makeSession('ses_partial', 'ws_1', 16);
    const sesOther = makeSession('ses_other', 'ws_1', 1);

    expect(hasCompleteTurnsCache(INITIAL_ENTITIES_STATE, 'ses_missing')).toBe(false);
    expect(
      hasCompleteTurnsCache(
        { turnsBySession: { ses_empty: [] }, hasMoreTurnsBySession: {} },
        'ses_empty',
      ),
    ).toBe(true);
    expect(
      hasCompleteTurnsCache(
        { turnsBySession: { ses_ok: [makeTurn('ses_ok', 1)] }, hasMoreTurnsBySession: {} },
        'ses_ok',
      ),
    ).toBe(true);
    expect(
      hasCompleteTurnsCache(
        {
          turnsBySession: { ses_paged: [makeTurn('ses_paged', 16)] },
          hasMoreTurnsBySession: { ses_paged: true },
        },
        'ses_paged',
      ),
    ).toBe(true);
    expect(
      hasCompleteTurnsCache(
        {
          turnsBySession: { ses_partial: [makeTurn('ses_partial', 16)] },
          hasMoreTurnsBySession: { ses_partial: false },
        },
        'ses_partial',
      ),
    ).toBe(false);

    const fullTurns = Array.from({ length: 16 }, (_, idx) => makeTurn('ses_partial', idx + 1));
    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: fullTurns, hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: { ...ws, activeSessionId: 'ses_partial' },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_partial: sesPartial, ses_other: sesOther },
      primarySessionIdsByWorkspace: { ws_1: ['ses_partial', 'ses_other'] },
      turnsBySession: { ses_partial: [makeTurn('ses_partial', 16)] },
      hasMoreTurnsBySession: { ses_partial: false },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_other' },
    });

    await useWorkbenchStore.getState().selectSessionTab('ws_1', 'ses_partial');
    expect(listTurnsSpy).toHaveBeenCalledWith('ses_partial', undefined, 20, {
      mode: 'summary',
      signal: expect.any(AbortSignal),
    });
    expect(useWorkbenchStore.getState().turnsBySession['ses_partial']?.map((t) => t.seq)).toEqual(
      Array.from({ length: 16 }, (_, idx) => idx + 1),
    );
  });

  it('marks hasMore on unhydrated mergeSendTurnResult (seq > 1) and auto-backfills older turns in sendMessage', async () => {
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses = makeSession('ses_1', 'ws_1', 16);
    const turn1 = makeTurn('ses_1', 1, 'running');
    const turn16 = makeTurn('ses_1', 16, 'running');

    const freshMerged = mergeSendTurnResult(INITIAL_ENTITIES_STATE, 'ses_1', {
      workspace: ws,
      session: { ...ses, turnCount: 1 },
      turn: turn1,
    });
    expect(freshMerged.hasMoreTurnsBySession['ses_1']).toBe(false);

    const multiTurnMerged = mergeSendTurnResult(INITIAL_ENTITIES_STATE, 'ses_1', {
      workspace: ws,
      session: ses,
      turn: turn16,
    });
    expect(multiTurnMerged.hasMoreTurnsBySession['ses_1']).toBe(true);

    const earlierTurns = Array.from({ length: 15 }, (_, idx) => makeTurn('ses_1', idx + 1));
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      workspace: ws,
      session: ses,
      turn: turn16,
    });
    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: earlierTurns, hasMore: false });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
    });

    const ok = await useWorkbenchStore.getState().sendMessage('ses_1', 'prompt 16');
    expect(ok).toBe(true);
    await vi.waitFor(() => {
      expect(listTurnsSpy).toHaveBeenCalledWith('ses_1', 16, 20, { mode: 'summary' });
      expect(useWorkbenchStore.getState().turnsBySession['ses_1']?.map((t) => t.seq)).toEqual(
        Array.from({ length: 16 }, (_, idx) => idx + 1),
      );
      expect(useWorkbenchStore.getState().hasMoreTurnsBySession['ses_1']).toBe(false);
    });
  });

  it('tracks loadingTurnsBySession while pending, records turnLoadErrorBySession on failure, and clears on retry', async () => {
    const ws = makeWorkspace('ws_err', 'ses_err');
    const ses = makeSession('ses_err', 'ws_err', 5);
    const firstDeferred = Promise.withResolvers<{ turns: Turn[]; hasMore: boolean }>();

    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockReturnValueOnce(firstDeferred.promise)
      .mockResolvedValueOnce({ turns: [makeTurn('ses_err', 1)], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: ws });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_err: ws },
      workspaceOrder: ['ws_err'],
      sessionsById: { ses_err: ses },
      primarySessionIdsByWorkspace: { ws_err: ['ses_err'] },
      activeWorkspaceId: 'ws_err',
      activeSessionIdByWorkspace: { ws_err: 'ses_err' },
    });

    const selectPromise = useWorkbenchStore.getState().selectSessionTab('ws_err', 'ses_err');
    expect(useWorkbenchStore.getState().loadingTurnsBySession['ses_err']).toBe(true);

    firstDeferred.reject(new Error('network offline'));
    await selectPromise;

    expect(useWorkbenchStore.getState().loadingTurnsBySession['ses_err']).toBeUndefined();
    expect(useWorkbenchStore.getState().turnLoadErrorBySession['ses_err']).toBe('network offline');

    await useWorkbenchStore.getState().retrySessionTurns('ses_err');
    expect(listTurnsSpy).toHaveBeenCalledTimes(2);
    expect(useWorkbenchStore.getState().loadingTurnsBySession['ses_err']).toBeUndefined();
    expect(useWorkbenchStore.getState().turnLoadErrorBySession['ses_err']).toBeUndefined();
    expect(useWorkbenchStore.getState().turnsBySession['ses_err']?.map((t) => t.seq)).toEqual([1]);
  });

  it('aborts a stuck in-flight request on force retry without surfacing the superseded abort error', async () => {
    const ws = makeWorkspace('ws_abort', 'ses_abort');
    const ses = makeSession('ses_abort', 'ws_abort', 3);
    let capturedFirstSignal: AbortSignal | undefined;

    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockImplementationOnce((_sid, _before, _limit, options) => {
        capturedFirstSignal = options?.signal;
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      })
      .mockResolvedValueOnce({ turns: [makeTurn('ses_abort', 1)], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_abort: ws },
      workspaceOrder: ['ws_abort'],
      sessionsById: { ses_abort: ses },
      primarySessionIdsByWorkspace: { ws_abort: ['ses_abort'] },
      activeWorkspaceId: 'ws_abort',
      activeSessionIdByWorkspace: { ws_abort: 'ses_abort' },
    });

    const firstReq = useWorkbenchStore.getState().ensureSessionHydrated('ses_abort');
    expect(capturedFirstSignal?.aborted).toBe(false);

    await useWorkbenchStore.getState().retrySessionTurns('ses_abort');
    await firstReq;

    expect(capturedFirstSignal?.aborted).toBe(true);
    expect(listTurnsSpy).toHaveBeenCalledTimes(2);
    expect(useWorkbenchStore.getState().turnLoadErrorBySession['ses_abort']).toBeUndefined();
    expect(useWorkbenchStore.getState().loadingTurnsBySession['ses_abort']).toBeUndefined();
    expect(useWorkbenchStore.getState().turnsBySession['ses_abort']?.map((t) => t.seq)).toEqual([
      1,
    ]);
  });

  it('hydrates single-turn collapsed items on demand and clears collapsedTrace', async () => {
    const summaryTurn: Turn = {
      ...makeTurn('ses_lazy', 1, 'completed'),
      items: [{ id: 'a1', seq: 2, type: 'assistant_text', text: 'Final answer' }],
      collapsedTrace: {
        stepCount: 1,
        toolCallCount: 1,
        reasoningCount: 0,
        userInputCount: 0,
        intermediateAssistantCount: 0,
        hasError: false,
        onlyTrace: true,
      },
    };
    const fullItems: Turn['items'] = [
      {
        id: 't1',
        seq: 1,
        type: 'tool_call',
        tool: { id: 'tc1', name: 'read', summary: 'README.md', status: 'done' },
      },
      { id: 'a1', seq: 2, type: 'assistant_text', text: 'Final answer' },
    ];
    const getItemsSpy = vi
      .spyOn(daemonClient, 'getTurnItems')
      .mockResolvedValue({ turnId: 'trn_1', items: fullItems });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      turnsBySession: { ses_lazy: [summaryTurn] },
    });

    const ok = await useWorkbenchStore.getState().hydrateTurnItems('ses_lazy', 'trn_1');
    expect(ok).toBe(true);
    expect(getItemsSpy).toHaveBeenCalledWith('trn_1');
    const updated = useWorkbenchStore.getState().turnsBySession['ses_lazy']?.[0];
    expect(updated?.collapsedTrace).toBeUndefined();
    expect(updated?.items).toEqual(fullItems);

    // Subsequent call is a no-op since collapsedTrace is cleared
    await useWorkbenchStore.getState().hydrateTurnItems('ses_lazy', 'trn_1');
    expect(getItemsSpy).toHaveBeenCalledTimes(1);
  });
});
