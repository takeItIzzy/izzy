import type { Session, Turn, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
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

function makeSession(id: string, workspaceId: string, turnCount: number): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'antigravity',
    providerLocked: true,
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeTurn(sessionId: string, seq: number): Turn {
  return {
    id: `trn_${sessionId}_${seq}`,
    sessionId,
    seq,
    userText: `prompt ${seq}`,
    userAttachments: [],
    provider: 'antigravity',
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'default',
    status: 'completed',
    items: [],
    createdAt: seq * 100,
    completedAt: seq * 100 + 50,
  };
}

describe('loadMoreTurns deduplication and result status', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deduplicates concurrent calls for the same session and returns true on success', async () => {
    const ws = makeWorkspace('ws_lm', 'ses_lm');
    const ses = makeSession('ses_lm', 'ws_lm', 25);
    const initialTurns = [21, 22, 23, 24, 25].map((seq) => makeTurn('ses_lm', seq));
    const olderTurns = [16, 17, 18, 19, 20].map((seq) => makeTurn('ses_lm', seq));

    let resolveFetch!: (val: { turns: Turn[]; hasMore: boolean }) => void;
    const fetchPromise = new Promise<{ turns: Turn[]; hasMore: boolean }>((resolve) => {
      resolveFetch = resolve;
    });
    const listTurnsSpy = vi.spyOn(daemonClient, 'listTurns').mockReturnValue(fetchPromise);

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: 'ws_lm',
      workspacesById: { ws_lm: ws },
      workspaceOrder: ['ws_lm'],
      sessionsById: { ses_lm: ses },
      primarySessionIdsByWorkspace: { ws_lm: ['ses_lm'] },
      activeSessionIdByWorkspace: { ws_lm: 'ses_lm' },
      turnsBySession: { ses_lm: initialTurns },
      hasMoreTurnsBySession: { ses_lm: true },
    });

    const p1 = useWorkbenchStore.getState().loadMoreTurns('ses_lm');
    const p2 = useWorkbenchStore.getState().loadMoreTurns('ses_lm');
    expect(p1).toBe(p2);
    expect(listTurnsSpy).toHaveBeenCalledTimes(1);

    resolveFetch({ turns: olderTurns, hasMore: true });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(true);
    expect(r2).toBe(true);
    expect(useWorkbenchStore.getState().turnsBySession['ses_lm']?.map((t) => t.seq)).toEqual([
      16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
    ]);
  });

  it('returns false on request failure and clears in-flight entry so retry works', async () => {
    const ws = makeWorkspace('ws_lm_err', 'ses_lm_err');
    const ses = makeSession('ses_lm_err', 'ws_lm_err', 10);
    const initialTurns = [6, 7, 8, 9, 10].map((seq) => makeTurn('ses_lm_err', seq));
    const olderTurns = [1, 2, 3, 4, 5].map((seq) => makeTurn('ses_lm_err', seq));

    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ turns: olderTurns, hasMore: false });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: 'ws_lm_err',
      workspacesById: { ws_lm_err: ws },
      workspaceOrder: ['ws_lm_err'],
      sessionsById: { ses_lm_err: ses },
      primarySessionIdsByWorkspace: { ws_lm_err: ['ses_lm_err'] },
      activeSessionIdByWorkspace: { ws_lm_err: 'ses_lm_err' },
      turnsBySession: { ses_lm_err: initialTurns },
      hasMoreTurnsBySession: { ses_lm_err: true },
    });

    const firstResult = await useWorkbenchStore.getState().loadMoreTurns('ses_lm_err');
    expect(firstResult).toBe(false);
    expect(useWorkbenchStore.getState().hasMoreTurnsBySession['ses_lm_err']).toBe(true);

    const secondResult = await useWorkbenchStore.getState().loadMoreTurns('ses_lm_err');
    expect(secondResult).toBe(true);
    expect(listTurnsSpy).toHaveBeenCalledTimes(2);
    expect(useWorkbenchStore.getState().hasMoreTurnsBySession['ses_lm_err']).toBe(false);
    expect(useWorkbenchStore.getState().turnsBySession['ses_lm_err']?.map((t) => t.seq)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it('returns true immediately when already at turn 1', async () => {
    const listTurnsSpy = vi.spyOn(daemonClient, 'listTurns');
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      turnsBySession: { ses_top: [makeTurn('ses_top', 1)] },
      hasMoreTurnsBySession: { ses_top: false },
    });

    const result = await useWorkbenchStore.getState().loadMoreTurns('ses_top');
    expect(result).toBe(true);
    expect(listTurnsSpy).not.toHaveBeenCalled();
  });
});
