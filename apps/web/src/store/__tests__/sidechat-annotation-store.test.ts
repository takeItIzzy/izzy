import type { Annotation, Session, Turn, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_ENTITIES_STATE,
  mergeSendTurnResult,
  reduceServerWsEvent,
  reduceTurnsPage,
} from '../entitiesSlice';
import { resolveActiveSideSessionId } from '../storeTypes';

function makeSession(
  id: string,
  workspaceId: string,
  kind: Session['kind'] = 'primary',
  updatedAt = 100,
  parentSessionId?: string,
): Session {
  return {
    id,
    workspaceId,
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

function makeTurn(sessionId: string, id: string, seq: number): Turn {
  return {
    id,
    sessionId,
    seq,
    userText: 'hello',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'running',
    items: [],
    createdAt: 100,
  };
}

function makeAnnotation(id: string, turnId: string, createdAt: number): Annotation {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_p1',
    anchor: {
      turnId,
      itemId: `it_${turnId}`,
      quote: 'quoted span',
      prefix: '',
      suffix: '',
      startOffset: 0,
      endOffset: 11,
    },
    comment: 'note',
    status: 'pending',
    createdAt,
    updatedAt: createdAt,
  };
}

describe('Annotations & Side Chat store reducers', () => {
  it('updates only affected turn buckets on annotation WS events so unaffected turns keep referential identity', () => {
    const ann1 = makeAnnotation('ann_1', 'trn_1', 100);
    const ann2 = makeAnnotation('ann_2', 'trn_2', 200);

    let state = reduceServerWsEvent(
      INITIAL_ENTITIES_STATE,
      { eventSeq: 1, type: 'annotation_upserted', annotation: ann1 },
      ['ses_p1'],
    );
    state = reduceServerWsEvent(
      state,
      { eventSeq: 2, type: 'annotation_upserted', annotation: ann2 },
      ['ses_p1'],
    );

    const trn1RefBefore = state.annotationsByTurn['trn_1'];
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 3,
        type: 'annotation_upserted',
        annotation: { ...ann2, comment: 'edited note', updatedAt: 300 },
      },
      ['ses_p1'],
    );
    expect(state.annotationsByTurn['trn_1']).toBe(trn1RefBefore);
    expect(state.annotationsByTurn['trn_2']?.[0]?.comment).toBe('edited note');

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 4,
        type: 'annotations_batch_updated',
        sessionId: 'ses_p1',
        annotations: [{ ...ann1, status: 'submitted', submittedTurnId: 'trn_3', updatedAt: 400 }],
      },
      ['ses_p1'],
    );
    expect(state.annotationsById['ann_1']?.status).toBe('submitted');

    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 5,
        type: 'annotations_deleted',
        sessionId: 'ses_p1',
        annotationIds: ['ann_2'],
      },
      ['ses_p1'],
    );
    expect(state.annotationsById['ann_2']).toBeUndefined();
    expect(state.annotationsByTurn['trn_2']).toBeUndefined();
    expect(state.annotationIdsBySession['ses_p1']).toEqual(['ann_1']);
  });

  it('resolves per-tab active side session cleanly with complete isolation between sibling main tabs', () => {
    const sessionsById: Record<string, Session> = {
      ses_p1: makeSession('ses_p1', 'ws_1', 'primary', 100),
      ses_p2: makeSession('ses_p2', 'ws_1', 'primary', 150),
      ses_s1: makeSession('ses_s1', 'ws_1', 'side', 200, 'ses_p1'),
      ses_s2: makeSession('ses_s2', 'ws_1', 'side', 500, 'ses_p1'),
      ses_p2_s1: makeSession('ses_p2_s1', 'ws_1', 'side', 600, 'ses_p2'),
    };
    const sideSessionIdsByParent = {
      ses_p1: ['ses_s2', 'ses_s1'],
      ses_p2: ['ses_p2_s1'],
    };

    expect(
      resolveActiveSideSessionId({
        parentSessionId: 'ses_p1',
        sessionsById: {},
        sideSessionIdsByParent: {},
        activeSideSessionByParent: {},
      }),
    ).toBeNull();
    // Defaults to most recently updated side session for that parent tab only (ignores sibling ses_p2_s1)
    expect(
      resolveActiveSideSessionId({
        parentSessionId: 'ses_p1',
        sessionsById,
        sideSessionIdsByParent,
        activeSideSessionByParent: {},
      }),
    ).toBe('ses_s2');
    expect(
      resolveActiveSideSessionId({
        parentSessionId: 'ses_p2',
        sessionsById,
        sideSessionIdsByParent,
        activeSideSessionByParent: {},
      }),
    ).toBe('ses_p2_s1');
    // Explicit null (+ 新建) stays an uninstantiated draft only for that parent tab
    expect(
      resolveActiveSideSessionId({
        parentSessionId: 'ses_p1',
        sessionsById,
        sideSessionIdsByParent,
        activeSideSessionByParent: { ses_p1: null },
      }),
    ).toBeNull();
    // Explicit session selection works and ignores sibling side sessions
    expect(
      resolveActiveSideSessionId({
        parentSessionId: 'ses_p1',
        sessionsById,
        sideSessionIdsByParent,
        activeSideSessionByParent: { ses_p1: 'ses_s1' },
      }),
    ).toBe('ses_s1');
  });

  it('pins both primary and side sessions in LRU and ignores side-chat completions for primary unread badges', () => {
    const sessionsById: Record<string, Session> = {
      ses_p1: makeSession('ses_p1', 'ws_1', 'primary', 100),
      ses_s1: makeSession('ses_s1', 'ws_1', 'side', 200, 'ses_p1'),
    };
    for (let i = 2; i <= 19; i++) {
      sessionsById[`ses_other_${i}`] = makeSession(`ses_other_${i}`, `ws_${i}`, 'primary', i);
    }

    let state = {
      ...INITIAL_ENTITIES_STATE,
      sessionsById,
    };

    const pinned = ['ses_p1', 'ses_s1'];
    state = reduceTurnsPage(
      state,
      'ses_p1',
      [makeTurn('ses_p1', 'trn_p', 1)],
      false,
      false,
      pinned,
    );
    state = reduceTurnsPage(
      state,
      'ses_s1',
      [makeTurn('ses_s1', 'trn_s', 1)],
      false,
      false,
      pinned,
    );
    for (let i = 2; i <= 19; i++) {
      state = reduceTurnsPage(
        state,
        `ses_other_${i}`,
        [makeTurn(`ses_other_${i}`, `trn_${i}`, 1)],
        false,
        false,
        pinned,
      );
    }

    expect(state.turnLruOrder).toHaveLength(16);
    expect(state.turnsBySession['ses_p1']).toBeDefined();
    expect(state.turnsBySession['ses_s1']).toBeDefined();

    // Background side-session completion must NOT mark primary unread badges
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 10,
        type: 'turn_finished',
        sessionId: 'ses_s1',
        turnId: 'trn_s',
        status: 'completed',
        completedAt: 999,
      },
      ['ses_other_19'],
    );
    expect(state.unreadCompletedSessionIds['ses_s1']).toBeUndefined();
    expect(state.unreadCompletedSessionIds['ses_p1']).toBeUndefined();
  });

  it('does not let stale HTTP mergeSendTurnResult overwrite WS completed/idle status on fast turns', () => {
    const workspace: Workspace = {
      id: 'ws_1',
      title: 'Main WS',
      kind: 'scratch',
      directoryId: null,
      sourcePath: '/tmp/ws_1',
      status: 'active',
      primarySessionId: 'ses_p1',
      activeSessionId: 'ses_p1',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      createdAt: 100,
      lastUsedAt: 100,
    };
    const staleRunningSes: Session = {
      ...makeSession('ses_s1', 'ws_1', 'side', 500),
      parentSessionId: 'ses_p1',
      status: 'running',
    };
    const staleRunningTurn = makeTurn('ses_s1', 'trn_s1', 1);

    let state = reduceServerWsEvent(
      INITIAL_ENTITIES_STATE,
      { eventSeq: 1, type: 'session_updated', session: staleRunningSes },
      ['ses_p1', 'ses_s1'],
    );
    state = reduceServerWsEvent(
      state,
      { eventSeq: 2, type: 'turn_started', sessionId: 'ses_s1', turn: staleRunningTurn },
      ['ses_p1', 'ses_s1'],
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 3,
        type: 'turn_finished',
        sessionId: 'ses_s1',
        turnId: 'trn_s1',
        status: 'completed',
        completedAt: 500,
      },
      ['ses_p1', 'ses_s1'],
    );
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 4,
        type: 'session_updated',
        session: { ...staleRunningSes, status: 'idle', updatedAt: 500 },
      },
      ['ses_p1', 'ses_s1'],
    );

    const merged = mergeSendTurnResult(
      state,
      'ses_s1',
      { workspace, session: staleRunningSes, turn: staleRunningTurn },
      ['ses_p1', 'ses_s1'],
    );
    expect(merged.sessionsById['ses_s1']?.status).toBe('idle');
    expect(merged.turnsBySession['ses_s1']?.[0]?.status).toBe('completed');
  });
});
