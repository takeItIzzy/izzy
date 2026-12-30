import type { BootstrapResponse, ButlerEntry, Session, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonWsClient } from '@/api/wsClient';
import {
  INITIAL_BUTLER_STATE,
  reduceButlerBootstrap,
  reduceButlerSummary,
  reduceButlerViewingChange,
  reduceButlerWsEvent,
} from '../butlerWsReducer';
import {
  INITIAL_ENTITIES_STATE,
  reduceBootstrap,
  reduceServerWsEvent,
  upsertSessionsIntoState,
} from '../entitiesSlice';
import { createForegroundDwellController } from '../useReadSync';

function makeWorkspace(id: string, primarySessionId: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId,
    activeSessionId: primarySessionId,
    title: id,
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
  };
}

function makeSession(id: string, workspaceId: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: id,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 100,
    ...overrides,
  };
}

function makeBootstrap(workspaces: Workspace[], sessions: Session[]): BootstrapResponse {
  return {
    directories: [],
    workspaces,
    sessions,
    providers: [],
    models: [],
    activeWorktreeCount: 0,
    maxWorktrees: 15,
    tasks: [],
    workflowTemplates: [],
    workflowRuns: [],
  };
}

const BASE_BUTLER_CONFIG = {
  provider: 'codex' as const,
  modelId: 'gpt-6.3-astra',
  thinkingLevel: 'high' as const,
};

function makeAssistantEntry(
  id: string,
  seq: number,
  text = 'done',
): Extract<ButlerEntry, { role: 'assistant' }> {
  return {
    id,
    seq,
    role: 'assistant',
    segmentId: 'seg_1',
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    bubbles: [{ id: `b_${seq}`, text }],
    steps: [],
    entityRefs: [],
    confirmations: [],
    createdAt: seq * 100,
  };
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((evt: { data: string }) => void) | null = null;
  onclose: ((evt: { code: number }) => void) | null = null;

  constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code: 1000 });
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('Cross-device read-state sync (web)', () => {
  afterEach(() => {
    FakeWebSocket.instances = [];
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('recovers unread sessions from bootstrap and applies session_read_updated without mutating sessionsById', () => {
    const ws1 = makeWorkspace('ws_1', 'ses_1');
    const ws2 = makeWorkspace('ws_2', 'ses_2');
    const ses1 = makeSession('ses_1', 'ws_1', { lastCompletedTurnSeq: 2, lastReadTurnSeq: 0 });
    const ses2 = makeSession('ses_2', 'ws_2', { lastCompletedTurnSeq: 3, lastReadTurnSeq: 3 });

    let state = reduceBootstrap(INITIAL_ENTITIES_STATE, makeBootstrap([ws1, ws2], [ses1, ses2]));
    expect(state.unreadCompletedSessionIds).toEqual({ ses_1: true });
    expect(state.sessionLastCompletedSeqById).toEqual({ ses_1: 2, ses_2: 3 });
    expect(state.sessionLastReadSeqById).toEqual({ ses_1: 0, ses_2: 3 });

    const prevSessionsRef = state.sessionsById;
    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'session_read_updated', sessionId: 'ses_1', lastReadTurnSeq: 2 },
      null,
    );
    expect(state.sessionsById).toBe(prevSessionsRef);
    expect(state.unreadCompletedSessionIds['ses_1']).toBeUndefined();
    expect(state.sessionLastReadSeqById['ses_1']).toBe(2);

    // Duplicate event returns exact same state reference (zero re-render)
    const noopState = reduceServerWsEvent(
      state,
      { eventSeq: 2, type: 'session_read_updated', sessionId: 'ses_1', lastReadTurnSeq: 2 },
      null,
    );
    expect(noopState).toBe(state);

    // Authoritative server rollback (future mark-unread) re-marks unread
    const rolledBack = reduceServerWsEvent(
      state,
      { eventSeq: 3, type: 'session_read_updated', sessionId: 'ses_1', lastReadTurnSeq: 1 },
      null,
    );
    expect(rolledBack.sessionLastReadSeqById['ses_1']).toBe(1);
    expect(rolledBack.unreadCompletedSessionIds['ses_1']).toBe(true);
    expect(rolledBack.sessionsById).toBe(prevSessionsRef);

    // Trailing session_updated with stale lastReadTurnSeq must not regress local read
    const readAgain = reduceServerWsEvent(
      rolledBack,
      { eventSeq: 4, type: 'session_read_updated', sessionId: 'ses_1', lastReadTurnSeq: 2 },
      null,
    );
    const afterStaleSession = upsertSessionsIntoState(readAgain, [
      makeSession('ses_1', 'ws_1', { lastCompletedTurnSeq: 2, lastReadTurnSeq: 0 }),
    ]);
    expect(afterStaleSession.sessionLastReadSeqById['ses_1']).toBe(2);
  });

  it('tracks Butler unread from bootstrap summary, resolves cold-start divider on hydrate, and handles butler_read_updated', () => {
    let state = reduceButlerSummary(INITIAL_BUTLER_STATE, {
      config: BASE_BUTLER_CONFIG,
      isRunning: false,
      activeEntryId: null,
      pendingConfirmationCount: 0,
      memoryCount: 0,
      latestSeq: 5,
      latestNotifiableSeq: 5,
      lastReadEntrySeq: 2,
    });
    expect(state.hasUnread).toBe(true);

    // Cross-device read clears badge; duplicate event is referentially identical
    state = reduceButlerWsEvent(state, {
      eventSeq: 1,
      type: 'butler_read_updated',
      lastReadEntrySeq: 5,
    });
    expect(state.hasUnread).toBe(false);
    const noop = reduceButlerWsEvent(state, {
      eventSeq: 2,
      type: 'butler_read_updated',
      lastReadEntrySeq: 5,
    });
    expect(noop).toBe(state);

    // Rollback while away marks unread again
    state = reduceButlerWsEvent(state, {
      eventSeq: 3,
      type: 'butler_read_updated',
      lastReadEntrySeq: 2,
    });
    expect(state.hasUnread).toBe(true);

    // Entering before hydration records unreadDividerAfterSeq, then bootstrap resolves it
    state = reduceButlerViewingChange(state, true);
    expect(state.hasUnread).toBe(false);
    expect(state.unreadDividerAfterSeq).toBe(2);
    expect(state.sessionUnreadDividerEntryId).toBeNull();

    state = reduceButlerBootstrap(state, {
      state: {
        config: BASE_BUTLER_CONFIG,
        isRunning: false,
        activeEntryId: null,
        pendingConfirmationCount: 0,
        memoryCount: 0,
        latestSeq: 5,
        latestNotifiableSeq: 5,
        lastReadEntrySeq: 2,
      },
      entries: [
        makeAssistantEntry('a_2', 2, 'old'),
        { id: 'u_3', seq: 3, role: 'user', text: 'q', createdAt: 300 },
        makeAssistantEntry('a_4', 4, 'first new'),
        makeAssistantEntry('a_5', 5, 'second new'),
      ],
      hasMore: false,
      memories: [],
    });
    expect(state.sessionUnreadDividerEntryId).toBe('a_4');
    expect(state.unreadDividerAfterSeq).toBeNull();
  });

  it('queues mark_read while disconnected, deduplicates, flushes on open, and accepts server rollback', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      location: { origin: 'http://127.0.0.1:41931' },
    });

    const client = new DaemonWsClient(() => {});
    client.sendMarkSessionRead('ses_1', 2);
    client.sendMarkSessionRead('ses_1', 5);
    client.sendMarkSessionRead('ses_1', 3); // lower than pending max
    client.sendMarkButlerRead(4);
    client.sendMarkButlerRead(7);

    client.connect({ baseUrl: 'http://127.0.0.1:41931', token: 'tok' });
    const ws = FakeWebSocket.instances[0]!;
    ws.open();

    expect(ws.sent.map((s) => JSON.parse(s))).toEqual([
      { type: 'mark_session_read', sessionId: 'ses_1', upToTurnSeq: 5 },
      { type: 'mark_butler_read', upToEntrySeq: 7 },
    ]);

    // Duplicate send while open is suppressed
    client.sendMarkSessionRead('ses_1', 5);
    client.sendMarkButlerRead(7);
    expect(ws.sent).toHaveLength(2);

    // Server rollback resets dedup watermark so reading again sends cleanly
    ws.receive({
      eventSeq: 1,
      type: 'session_read_updated',
      sessionId: 'ses_1',
      lastReadTurnSeq: 2,
    });
    ws.receive({ eventSeq: 2, type: 'butler_read_updated', lastReadEntrySeq: 3 });
    client.sendMarkSessionRead('ses_1', 5);
    client.sendMarkButlerRead(7);
    expect(ws.sent.slice(2).map((s) => JSON.parse(s))).toEqual([
      { type: 'mark_session_read', sessionId: 'ses_1', upToTurnSeq: 5 },
      { type: 'mark_butler_read', upToEntrySeq: 7 },
    ]);

    client.disconnect();
  });

  it('drops foreground immediately on blur and cancels fleeting focus passes under dwellMs', () => {
    vi.useFakeTimers();
    let visibilityState: 'visible' | 'hidden' = 'visible';
    let focused = false;
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      hasFocus: () => focused,
    });

    const changes: boolean[] = [];
    const ctrl = createForegroundDwellController({
      requireFocus: true,
      dwellMs: 150,
      onChange: (active) => changes.push(active),
    });
    expect(ctrl.isActive()).toBe(false);

    // Brief focus < 150ms must not activate
    focused = true;
    ctrl.onGain();
    vi.advanceTimersByTime(100);
    focused = false;
    ctrl.onLoss();
    vi.advanceTimersByTime(200);
    expect(changes).toEqual([]);
    expect(ctrl.isActive()).toBe(false);

    // Dwell >= 150ms activates
    focused = true;
    ctrl.onGain();
    vi.advanceTimersByTime(150);
    expect(changes).toEqual([true]);
    expect(ctrl.isActive()).toBe(true);

    // Hide drops immediately (0ms)
    visibilityState = 'hidden';
    ctrl.onLoss();
    expect(changes).toEqual([true, false]);
    expect(ctrl.isActive()).toBe(false);
    ctrl.dispose();
  });
});
