import type {
  BootstrapResponse,
  RecentSessionActivity,
  Session,
  Turn,
  Workspace,
} from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_ENTITIES_STATE,
  mergeSendTurnResult,
  reduceBootstrap,
  reduceServerWsEvent,
} from '../entitiesSlice';
import {
  alignActivityToToday,
  recordSessionTurnActivity,
  removeTodaySessionsFromActivity,
} from '../sessionActivityState';

function localMs(year: number, month1: number, day: number, hour = 12): number {
  return new Date(year, month1 - 1, day, hour, 0, 0, 0).getTime();
}

function makeWorkspace(id: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: id,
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

function makeSession(id: string, workspaceId: string): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: id,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'running',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeTurn(id: string, sessionId: string, seq: number, createdAt: number): Turn {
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
    createdAt,
  };
}

describe('sessionActivityState', () => {
  it('aligns activity window to today with zero-padding when null or rolled past midnight', () => {
    const now = localMs(2026, 12, 23);
    const empty = alignActivityToToday(null, now);
    expect(empty.map((d) => d.date)).toEqual([
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
    ]);
    expect(empty.every((d) => d.sessionCount === 0)).toBe(true);

    const stale: RecentSessionActivity = {
      days: [
        { date: '2026-12-16', sessionCount: 9 },
        { date: '2026-12-17', sessionCount: 2 },
        { date: '2026-12-18', sessionCount: 4 },
        { date: '2026-12-19', sessionCount: 1 },
        { date: '2026-12-20', sessionCount: 5 },
        { date: '2026-12-21', sessionCount: 3 },
        { date: '2026-12-22', sessionCount: 6 },
      ],
      todaySessionIds: ['ses_old'],
    };
    const aligned = alignActivityToToday(stale, now);
    expect(aligned.map((d) => d.sessionCount)).toEqual([2, 4, 1, 5, 3, 6, 0]);
  });

  it('records turns with same-day deduplication, rollover, and null initialization', () => {
    const init = recordSessionTurnActivity(null, 'ses_1', localMs(2026, 12, 23));
    expect(init.days).toHaveLength(7);
    expect(init.days[6]).toEqual({ date: '2026-12-23', sessionCount: 1 });
    expect(init.todaySessionIds).toEqual(['ses_1']);

    // Same session same day -> reference unchanged
    const deduped = recordSessionTurnActivity(init, 'ses_1', localMs(2026, 12, 23, 18));
    expect(deduped).toBe(init);

    // Distinct session same day -> increments
    const incremented = recordSessionTurnActivity(deduped, 'ses_2', localMs(2026, 12, 23, 19));
    expect(incremented.days[6]).toEqual({ date: '2026-12-23', sessionCount: 2 });
    expect(incremented.todaySessionIds).toEqual(['ses_1', 'ses_2']);

    // Older event before window end -> unchanged
    expect(recordSessionTurnActivity(incremented, 'ses_9', localMs(2026, 12, 22))).toBe(
      incremented,
    );

    // Rollover across midnight (+2 days) -> shifts window, keeps previous day count, resets today
    const rolled = recordSessionTurnActivity(incremented, 'ses_1', localMs(2026, 12, 25));
    expect(rolled.days.map((d) => d.date)).toEqual([
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ]);
    expect(rolled.days.map((d) => d.sessionCount)).toEqual([0, 0, 0, 0, 2, 0, 1]);
    expect(rolled.todaySessionIds).toEqual(['ses_1']);
  });

  it('removes deleted today sessions without going negative', () => {
    const activity: RecentSessionActivity = {
      days: [{ date: '2026-12-23', sessionCount: 2 }],
      todaySessionIds: ['ses_1', 'ses_2'],
    };
    expect(removeTodaySessionsFromActivity(activity, new Set(['ses_missing']))).toBe(activity);
    const updated = removeTodaySessionsFromActivity(activity, new Set(['ses_1']));
    expect(updated?.days[0]?.sessionCount).toBe(1);
    expect(updated?.todaySessionIds).toEqual(['ses_2']);
  });

  it('integrates with reduceBootstrap, turn_started (including uncached seq > 1), mergeSendTurnResult, and workspace_deleted', () => {
    const seeded: RecentSessionActivity = {
      days: [
        { date: '2026-12-17', sessionCount: 1 },
        { date: '2026-12-18', sessionCount: 2 },
        { date: '2026-12-19', sessionCount: 3 },
        { date: '2026-12-20', sessionCount: 2 },
        { date: '2026-12-21', sessionCount: 4 },
        { date: '2026-12-22', sessionCount: 1 },
        { date: '2026-12-23', sessionCount: 1 },
      ],
      todaySessionIds: ['ses_existing'],
    };

    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [makeWorkspace('ws_1'), makeWorkspace('ws_2')],
      sessions: [makeSession('ses_existing', 'ws_1'), makeSession('ses_new', 'ws_2')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
      recentSessionActivity: seeded,
    };

    const hydrated = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);
    expect(hydrated.recentSessionActivity).toEqual(seeded);

    // Uncached session with seq > 1 must still increment today's count
    const afterUncachedTurn = reduceServerWsEvent(
      hydrated,
      {
        eventSeq: 1,
        type: 'turn_started',
        sessionId: 'ses_new',
        turn: makeTurn('trn_2', 'ses_new', 2, localMs(2026, 12, 23, 14)),
      },
      null,
    );
    expect(afterUncachedTurn.recentSessionActivity?.days[6]?.sessionCount).toBe(2);
    expect(afterUncachedTurn.recentSessionActivity?.todaySessionIds).toEqual([
      'ses_existing',
      'ses_new',
    ]);

    // mergeSendTurnResult with a third session increments once
    const afterSend = mergeSendTurnResult(afterUncachedTurn, 'ses_ws_3', {
      workspace: makeWorkspace('ws_3'),
      session: makeSession('ses_ws_3', 'ws_3'),
      turn: makeTurn('trn_3', 'ses_ws_3', 1, localMs(2026, 12, 23, 15)),
    });
    expect(afterSend.recentSessionActivity?.days[6]?.sessionCount).toBe(3);

    // Deleting ws_2 removes ses_new from today's count
    const afterDelete = reduceServerWsEvent(
      afterSend,
      { eventSeq: 2, type: 'workspace_deleted', workspaceId: 'ws_2' },
      null,
    );
    expect(afterDelete.recentSessionActivity?.days[6]?.sessionCount).toBe(2);
    expect(afterDelete.recentSessionActivity?.todaySessionIds).toEqual([
      'ses_existing',
      'ses_ws_3',
    ]);
  });
});
