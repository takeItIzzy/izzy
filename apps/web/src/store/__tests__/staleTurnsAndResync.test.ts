import type { BootstrapResponse, Session, Turn, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_ENTITIES_STATE,
  mergeSendTurnResult,
  reduceBootstrap,
  reduceServerWsEvent,
  reduceTurnsPage,
  type NormalizedEntitiesState,
} from '../entitiesSlice';
import { reconcileCachesOnResync } from '../resyncReconciler';
import type { WorkbenchState } from '../storeTypes';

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

function makeSession(id: string, workspaceId: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount: 2,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeTurn(sessionId: string, seq: number, status: Turn['status'] = 'completed'): Turn {
  return {
    id: `${sessionId}_t${seq}`,
    sessionId,
    seq,
    userText: `msg ${seq}`,
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status,
    items: [],
    createdAt: seq * 100,
    ...(status === 'completed' ? { completedAt: seq * 100 + 10 } : {}),
  };
}

describe('stale turns invalidation and incremental resync reconciliation', () => {
  it('marks cached non-pinned sessions stale on background lifecycle updates and clears on fresh page fetch', () => {
    const sesBg = makeSession('ses_bg', 'ws_1', { turnCount: 1 });
    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      sessionsById: { ses_bg: sesBg },
      turnsBySession: { ses_bg: [makeTurn('ses_bg', 1)] },
      hasMoreTurnsBySession: { ses_bg: false },
      turnLruOrder: ['ses_bg'],
    };

    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'session_updated', session: { ...sesBg, status: 'running' } },
      'ses_active',
    );
    expect(state.staleTurnsBySession['ses_bg']).toBe(true);

    // Prepending older pages must NOT clear stale flag
    state = reduceTurnsPage(state, 'ses_bg', [], false, true, 'ses_active');
    expect(state.staleTurnsBySession['ses_bg']).toBe(true);

    // Refreshing latest page clears stale flag
    state = reduceTurnsPage(state, 'ses_bg', [makeTurn('ses_bg', 1)], false, false, 'ses_bg');
    expect(state.staleTurnsBySession['ses_bg']).toBeUndefined();

    // Background turn_finished marks cached session stale
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_finished',
        sessionId: 'ses_bg',
        turnId: 'ses_bg_t1',
        status: 'completed',
        completedAt: 200,
      },
      'ses_active',
    );
    expect(state.staleTurnsBySession['ses_bg']).toBe(true);
  });

  it('keeps unchanged idle cached sessions on resync while evicting modified, running, or stale sessions', () => {
    const ws1 = makeWorkspace('ws_1', 'ses_active');
    const ws2 = makeWorkspace('ws_2', 'ses_same');
    const sesActive = makeSession('ses_active', 'ws_1', { updatedAt: 100 });
    const sesSame = makeSession('ses_same', 'ws_2', { updatedAt: 200, turnCount: 3 });
    const sesChanged = makeSession('ses_changed', 'ws_2', { updatedAt: 200, turnCount: 3 });
    const sesRunning = makeSession('ses_running', 'ws_2', { status: 'running', updatedAt: 200 });
    const sesStale = makeSession('ses_stale', 'ws_2', { updatedAt: 200, turnCount: 2 });

    const prevBase = {
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: {
        ses_active: sesActive,
        ses_same: sesSame,
        ses_changed: sesChanged,
        ses_running: sesRunning,
        ses_stale: sesStale,
      },
      primarySessionIdsByWorkspace: {
        ws_1: ['ses_active'],
        ws_2: ['ses_same', 'ses_changed', 'ses_running', 'ses_stale'],
      },
      turnsBySession: {
        ses_active: [makeTurn('ses_active', 1)],
        ses_same: [makeTurn('ses_same', 1)],
        ses_changed: [makeTurn('ses_changed', 1)],
        ses_running: [makeTurn('ses_running', 1)],
        ses_stale: [makeTurn('ses_stale', 1)],
      },
      hasMoreTurnsBySession: {
        ses_active: false,
        ses_same: false,
        ses_changed: false,
        ses_running: false,
        ses_stale: false,
      },
      staleTurnsBySession: { ses_stale: true as const },
      turnLruOrder: ['ses_active', 'ses_same', 'ses_changed', 'ses_running', 'ses_stale'],
    };

    const prev = {
      ...prevBase,
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_active' },
      sideChatOpenBySession: {},
      activeSideSessionByParent: {},
    } as unknown as WorkbenchState;

    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [ws1, ws2],
      sessions: [
        sesActive,
        sesSame,
        { ...sesChanged, updatedAt: 999, turnCount: 4 },
        sesRunning,
        sesStale,
      ],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };

    const nextBase = reduceBootstrap(prevBase, boot);
    const reconciled = reconcileCachesOnResync(prev, nextBase, boot, 'ws_1');
    expect(reconciled.turnsBySession ? Object.keys(reconciled.turnsBySession).sort() : []).toEqual([
      'ses_active',
      'ses_same',
    ]);
    expect(reconciled.staleTurnsBySession).toEqual({});
    expect(reconciled.turnLruOrder).toEqual(['ses_active', 'ses_same']);
  });

  it('marks unpinned newly started seq=1 session stale and preserves stale flag across mergeSendTurnResult until hydrated', () => {
    const ws1 = makeWorkspace('ws_1', 'ses_1');
    const sesNew = makeSession('ses_new', 'ws_1', { status: 'running', turnCount: 1 });
    const turn1 = makeTurn('ses_new', 1, 'running');

    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_new: sesNew },
      primarySessionIdsByWorkspace: { ws_1: ['ses_new'] },
    };

    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'turn_started', sessionId: 'ses_new', turn: turn1 },
      ['ses_1'],
    );
    expect(state.staleTurnsBySession['ses_new']).toBe(true);

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'turn_finished',
        sessionId: 'ses_new',
        turnId: turn1.id,
        status: 'completed',
        completedAt: 200,
      },
      ['ses_1'],
    );
    expect(state.staleTurnsBySession['ses_new']).toBe(true);

    state = mergeSendTurnResult(
      state,
      'ses_new',
      { workspace: ws1, session: sesNew, turn: turn1 },
      ['ses_new'],
    );
    expect(state.staleTurnsBySession['ses_new']).toBe(true);

    state = reduceTurnsPage(state, 'ses_new', [turn1], false, false, ['ses_new']);
    expect(state.staleTurnsBySession['ses_new']).toBeUndefined();
  });
});
