import type {
  DirtyLruConflictDetails,
  SendTurnResponse,
  Session,
  Turn,
  Workspace,
} from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE, reduceServerWsEvent } from '../entitiesSlice';
import { draftSideComposerKey, resolveSideComposerKey } from '../sideChatStoreSlice';
import { resolveActiveSideSessionId } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';

function makeWorkspace(id: string): Workspace {
  return {
    id,
    title: `WS ${id}`,
    kind: 'scratch',
    directoryId: null,
    sourcePath: `/tmp/${id}`,
    status: 'active',
    primarySessionId: 'ses_p1',
    activeSessionId: 'ses_p1',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    createdAt: 100,
    lastUsedAt: 100,
  };
}

function makeSession(
  id: string,
  kind: Session['kind'],
  updatedAt = 100,
  parentSessionId?: string,
): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind,
    ...(parentSessionId ? { parentSessionId } : {}),
    title: id,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: updatedAt,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeTurn(sessionId: string, id: string, userText: string): Turn {
  return {
    id,
    sessionId,
    seq: 1,
    userText,
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'running',
    items: [],
    createdAt: 200,
  };
}

describe('Side Chat composer draft text lifecycle', () => {
  const initialSnapshot = useWorkbenchStore.getState();

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: initialSnapshot.activeWorkspaceId,
      sideSessionIdsByParent: initialSnapshot.sideSessionIdsByParent,
      activeSideSessionByParent: initialSnapshot.activeSideSessionByParent,
      sideDraftQuotesByParent: initialSnapshot.sideDraftQuotesByParent,
      composerTextBySessionKey: initialSnapshot.composerTextBySessionKey,
      pendingDirtyLru: initialSnapshot.pendingDirtyLru,
    });
  });

  it('clears draft key on first send even when WS session_updated arrives before HTTP resolves', async () => {
    const ws = makeWorkspace('ws_1');
    const parent = makeSession('ses_p1', 'primary', 100);
    const side: Session = {
      ...makeSession('ses_s1', 'side', 200, 'ses_p1'),
      status: 'running',
    };
    const draftKey = draftSideComposerKey('ses_p1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_p1: parent },
      primarySessionIdsByWorkspace: { ws_1: ['ses_p1'] },
      activeSideSessionByParent: {},
      sideDraftQuotesByParent: {},
      composerTextBySessionKey: { [draftKey]: 'first side prompt' },
      pendingDirtyLru: null,
    });

    const deferred = Promise.withResolvers<SendTurnResponse>();
    vi.spyOn(daemonClient, 'createSideSession').mockReturnValueOnce(deferred.promise);

    const sendPromise = useWorkbenchStore
      .getState()
      .sendSideMessage('ws_1', 'ses_p1', 'first side prompt');

    // Simulate WS session_updated racing ahead of HTTP response
    useWorkbenchStore.setState((s) =>
      reduceServerWsEvent(s, { eventSeq: 1, type: 'session_updated', session: side }, ['ses_p1']),
    );

    const midState = useWorkbenchStore.getState();
    const resolvedMid = resolveActiveSideSessionId({
      parentSessionId: 'ses_p1',
      sessionsById: midState.sessionsById,
      sideSessionIdsByParent: midState.sideSessionIdsByParent,
      activeSideSessionByParent: midState.activeSideSessionByParent,
    });
    expect(resolvedMid).toBe('ses_s1');
    expect(
      midState.composerTextBySessionKey[resolveSideComposerKey('ses_p1', 'ses_s1')],
    ).toBeUndefined();

    deferred.resolve({
      workspace: ws,
      session: side,
      turn: makeTurn('ses_s1', 'trn_s1', 'first side prompt'),
    });
    const ok = await sendPromise;

    const finalState = useWorkbenchStore.getState();
    expect(ok).toBe(true);
    expect(finalState.activeSideSessionByParent['ses_p1']).toBe('ses_s1');
    expect(finalState.composerTextBySessionKey[draftKey]).toBeUndefined();
  });

  it('isolates drafts when switching side sessions mid-flight', async () => {
    const ws = makeWorkspace('ws_1');
    const parent = makeSession('ses_p1', 'primary', 100);
    const side1 = makeSession('ses_s1', 'side', 200, 'ses_p1');
    const side2 = makeSession('ses_s2', 'side', 300, 'ses_p1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_p1: parent, ses_s1: side1, ses_s2: side2 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_p1'] },
      sideSessionIdsByParent: { ses_p1: ['ses_s2', 'ses_s1'] },
      activeSideSessionByParent: { ses_p1: 'ses_s1' },
      sideDraftQuotesByParent: {},
      composerTextBySessionKey: { ses_s1: 'msg 1', ses_s2: 'keep msg 2' },
      pendingDirtyLru: null,
    });

    const deferred = Promise.withResolvers<SendTurnResponse>();
    vi.spyOn(daemonClient, 'sendTurn').mockReturnValueOnce(deferred.promise);
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });

    const sendPromise = useWorkbenchStore.getState().sendSideMessage('ws_1', 'ses_p1', 'msg 1');
    await useWorkbenchStore.getState().selectSideSession('ses_p1', 'ses_s2');
    useWorkbenchStore.getState().setComposerText('ses_s2', 'updated msg 2');

    deferred.resolve({
      workspace: ws,
      session: { ...side1, status: 'running' },
      turn: makeTurn('ses_s1', 'trn_s1', 'msg 1'),
    });
    const ok = await sendPromise;

    const finalState = useWorkbenchStore.getState();
    expect(ok).toBe(true);
    expect(finalState.composerTextBySessionKey['ses_s1']).toBeUndefined();
    expect(finalState.composerTextBySessionKey['ses_s2']).toBe('updated msg 2');
  });

  it('preserves draft on errors and clears it after dirty LRU retry succeeds', async () => {
    const ws = makeWorkspace('ws_1');
    const parent = makeSession('ses_p1', 'primary', 100);
    const side: Session = {
      ...makeSession('ses_s1', 'side', 200, 'ses_p1'),
      status: 'running',
    };
    const draftKey = draftSideComposerKey('ses_p1');
    const lruDetails: DirtyLruConflictDetails = {
      maxWorktrees: 15,
      dirtyCandidates: [
        {
          workspaceId: 'ws_evict',
          title: 'Old',
          lastUsedAt: 50,
          dirtyFiles: [],
          unreferencedCommits: 1,
        },
      ],
    };

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_p1: parent },
      primarySessionIdsByWorkspace: { ws_1: ['ses_p1'] },
      activeSideSessionByParent: {},
      sideDraftQuotesByParent: {},
      composerTextBySessionKey: { [draftKey]: 'retry prompt' },
      pendingDirtyLru: null,
    });

    const createSpy = vi
      .spyOn(daemonClient, 'createSideSession')
      .mockRejectedValueOnce(new Error('network error'))
      .mockRejectedValueOnce(
        new DaemonApiError(409, 'WORKTREE_LRU_DIRTY_BLOCKED', 'dirty', lruDetails),
      )
      .mockResolvedValueOnce({
        workspace: ws,
        session: side,
        turn: makeTurn('ses_s1', 'trn_s1', 'retry prompt'),
      });

    const failedGeneric = await useWorkbenchStore
      .getState()
      .sendSideMessage('ws_1', 'ses_p1', 'retry prompt');
    expect(failedGeneric).toBe(false);
    expect(useWorkbenchStore.getState().composerTextBySessionKey[draftKey]).toBe('retry prompt');

    const blocked = await useWorkbenchStore
      .getState()
      .sendSideMessage('ws_1', 'ses_p1', 'retry prompt');
    expect(blocked).toBe(false);
    expect(useWorkbenchStore.getState().pendingDirtyLru?.action.kind).toBe('side-send');
    expect(useWorkbenchStore.getState().composerTextBySessionKey[draftKey]).toBe('retry prompt');

    await useWorkbenchStore.getState().resolveDirtyLruByEvicting('ws_evict');
    const finalState = useWorkbenchStore.getState();
    expect(createSpy).toHaveBeenCalledTimes(3);
    expect(finalState.activeSideSessionByParent['ses_p1']).toBe('ses_s1');
    expect(finalState.composerTextBySessionKey[draftKey]).toBeUndefined();
    expect(finalState.pendingDirtyLru).toBeNull();
  });
});
