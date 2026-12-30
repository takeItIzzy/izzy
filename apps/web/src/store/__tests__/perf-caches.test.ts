import type { Session, Turn } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_ENTITIES_STATE,
  type NormalizedEntitiesState,
  reduceTurnsPage,
} from '../entitiesSlice';
import {
  cacheArtifactContentWithLru,
  enforceTurnLru,
  MAX_CACHED_ARTIFACT_CONTENTS,
  MAX_CACHED_SESSIONS,
  touchLruKey,
} from '../turnLruCache';

function makeTurn(sessionId: string, seq: number): Turn {
  return {
    id: `trn_${sessionId}_${seq}`,
    sessionId,
    seq,
    userText: `prompt ${seq}`,
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    items: [],
    createdAt: seq * 1000,
  };
}

function makeSession(id: string, status: Session['status'] = 'idle'): Session {
  return {
    id,
    workspaceId: `ws_${id}`,
    kind: 'primary',
    title: id,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status,
    turnCount: 1,
    openedAt: 1000,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('Client performance bounds & cursor pagination', () => {
  it('bounds cached sessions to 16 while pinning active and running sessions', () => {
    let turnsBySession: Record<string, Turn[]> = {};
    let hasMoreBySession: Record<string, boolean> = {};
    let order: string[] = [];

    for (let i = 0; i < 18; i++) {
      const sid = `ses_${i}`;
      turnsBySession[sid] = [makeTurn(sid, 1)];
      hasMoreBySession[sid] = false;
      order = touchLruKey(order, sid);
    }

    const pinned = new Set(['ses_0', 'ses_1']);
    const result = enforceTurnLru(turnsBySession, hasMoreBySession, order, pinned);
    expect(MAX_CACHED_SESSIONS).toBe(16);
    expect(Object.keys(result.turnsBySession)).toHaveLength(16);
    expect(result.turnsBySession['ses_0']).toBeDefined();
    expect(result.turnsBySession['ses_1']).toBeDefined();
    // Oldest non-pinned ses_2 & ses_3 evicted
    expect(result.turnsBySession['ses_2']).toBeUndefined();
    expect(result.turnsBySession['ses_3']).toBeUndefined();
    expect(result.turnsBySession['ses_17']).toBeDefined();
  });

  it('bounds artifact text content cache to 20 entries in LRU order', () => {
    let contentById: Record<string, string> = {};
    let order: string[] = [];

    for (let i = 0; i < 20; i++) {
      const next = cacheArtifactContentWithLru(contentById, order, `art_${i}`, `body ${i}`);
      contentById = next.contentById;
      order = next.order;
    }
    expect(MAX_CACHED_ARTIFACT_CONTENTS).toBe(20);

    // Touch art_0 so art_1 becomes oldest
    const touched = cacheArtifactContentWithLru(contentById, order, 'art_0', 'body 0 updated');
    const pushed = cacheArtifactContentWithLru(
      touched.contentById,
      touched.order,
      'art_20',
      'body 20',
    );
    expect(Object.keys(pushed.contentById)).toHaveLength(20);
    expect(pushed.contentById['art_0']).toBe('body 0 updated');
    expect(pushed.contentById['art_1']).toBeUndefined();
    expect(pushed.contentById['art_20']).toBe('body 20');
  });

  it('prepends older cursor pages chronologically without duplicate turns', () => {
    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      sessionsById: { ses_p: makeSession('ses_p') },
    };

    state = reduceTurnsPage(
      state,
      'ses_p',
      [makeTurn('ses_p', 3), makeTurn('ses_p', 4)],
      true,
      false,
      'ses_p',
    );
    state = reduceTurnsPage(
      state,
      'ses_p',
      [makeTurn('ses_p', 1), makeTurn('ses_p', 2), makeTurn('ses_p', 3)],
      false,
      true,
      'ses_p',
    );

    expect(state.turnsBySession['ses_p']?.map((t) => t.seq)).toEqual([1, 2, 3, 4]);
    expect(state.hasMoreTurnsBySession['ses_p']).toBe(false);
  });

  it('pins sessions that have pending user input against turn LRU eviction', () => {
    let state: NormalizedEntitiesState = {
      ...INITIAL_ENTITIES_STATE,
      pendingUserInputsBySession: {
        ses_wait: {
          requestId: 'req_wait',
          sessionId: 'ses_wait',
          turnId: 'trn_ses_wait_1',
          provider: 'codex',
          origin: 'codex_async_questions',
          questions: [
            {
              id: 'q1',
              question: 'Continue?',
              kind: 'text',
              required: true,
              allowCustomInput: true,
              options: [],
            },
          ],
          createdAt: 100,
        },
      },
    };
    for (let i = 0; i < 18; i += 1) {
      const sid = i === 0 ? 'ses_wait' : `ses_${i}`;
      state = {
        ...state,
        sessionsById: { ...state.sessionsById, [sid]: makeSession(sid, 'idle') },
      };
      state = reduceTurnsPage(state, sid, [makeTurn(sid, 1)], false, false, null);
    }

    expect(Object.keys(state.turnsBySession)).toHaveLength(16);
    expect(state.turnsBySession['ses_wait']).toBeDefined();
  });
});
