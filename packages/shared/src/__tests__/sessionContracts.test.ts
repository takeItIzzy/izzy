import { describe, expect, it } from 'vitest';
import {
  BootstrapResponseSchema,
  CloseSessionRequestSchema,
  CloseSessionResponseSchema,
  CreatePrimarySessionRequestSchema,
  CreateSideSessionRequestSchema,
  DailySessionActivityPointSchema,
  PatchSessionRequestSchema,
  PatchWorkspaceRequestSchema,
  RecentSessionActivitySchema,
  ReopenSessionResponseSchema,
  ServerWsEventSchema,
  SessionSchema,
  TurnItemSchema,
  WorkspaceSchema,
} from '../index';

describe('@izzy/shared multi-session contracts', () => {
  const now = 1_760_000_000_000;
  const sampleWorkspace = {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Main WS',
    kind: 'scratch' as const,
    status: 'active' as const,
    sourcePath: '/tmp/ws_1',
    worktreeState: 'none' as const,
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  };

  const sampleSession = {
    id: 'ses_1',
    workspaceId: 'ws_1',
    kind: 'primary' as const,
    title: 'Tab 1',
    provider: 'codex' as const,
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle' as const,
    turnCount: 1,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  it('validates nullable workspace activeSessionId and session openedAt/closedAt lifecycle fields', () => {
    expect(WorkspaceSchema.parse({ ...sampleWorkspace, activeSessionId: null }).activeSessionId).toBeNull();
    expect(SessionSchema.parse({ ...sampleSession, closedAt: now + 50 }).closedAt).toBe(now + 50);
    expect(SessionSchema.safeParse({ ...sampleSession, openedAt: -1 }).success).toBe(false);
  });

  it('validates session HTTP CRUD, close scopes, reopen, and parent-bound side session contracts', () => {
    const createPrimary = CreatePrimarySessionRequestSchema.parse({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      text: 'Hello second tab',
    });
    expect(createPrimary.attachmentIds).toEqual([]);

    expect(PatchSessionRequestSchema.parse({ title: '  Investigate bug  ' }).title).toBe(
      'Investigate bug',
    );
    expect(PatchSessionRequestSchema.safeParse({ title: '   ' }).success).toBe(false);

    expect(CloseSessionRequestSchema.parse({}).scope).toBe('single');
    expect(CloseSessionRequestSchema.parse({ scope: 'others' }).scope).toBe('others');
    expect(CloseSessionRequestSchema.parse({ scope: 'right' }).scope).toBe('right');
    expect(CloseSessionRequestSchema.parse({ scope: 'all' }).scope).toBe('all');
    expect(CloseSessionRequestSchema.safeParse({ scope: 'left' }).success).toBe(false);

    const closeRes = CloseSessionResponseSchema.parse({
      workspace: { ...sampleWorkspace, activeSessionId: null },
      closedSessions: [{ ...sampleSession, closedAt: now + 10 }],
    });
    expect(closeRes.closedSessions).toHaveLength(1);

    const reopenRes = ReopenSessionResponseSchema.parse({
      workspace: sampleWorkspace,
      session: { ...sampleSession, openedAt: now + 20 },
    });
    expect(reopenRes.session.closedAt).toBeUndefined();

    expect(PatchWorkspaceRequestSchema.parse({ activeSessionId: null }).activeSessionId).toBeNull();

    expect(
      CreateSideSessionRequestSchema.safeParse({
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        text: 'Ask advisor',
      }).success,
    ).toBe(false);
    expect(
      CreateSideSessionRequestSchema.parse({
        parentSessionId: 'ses_2',
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        text: 'Ask advisor',
      }).parentSessionId,
    ).toBe('ses_2');
  });

  it('validates sessions_batch_updated WS events', () => {
    const evt = ServerWsEventSchema.parse({
      eventSeq: 12,
      type: 'sessions_batch_updated',
      sessions: [{ ...sampleSession, closedAt: now + 5 }],
    });
    expect(evt.type).toBe('sessions_batch_updated');
    expect(
      ServerWsEventSchema.safeParse({
        eventSeq: 13,
        type: 'sessions_batch_updated',
        sessions: [],
      }).success,
    ).toBe(false);
  });

  it('validates daily session activity points, recent activity window, and bootstrap field', () => {
    const point = DailySessionActivityPointSchema.parse({ date: '2026-12-23', sessionCount: 4 });
    expect(point.sessionCount).toBe(4);
    expect(
      DailySessionActivityPointSchema.safeParse({ date: '2026/12/23', sessionCount: 1 }).success,
    ).toBe(false);
    expect(
      DailySessionActivityPointSchema.safeParse({ date: '2026-12-23', sessionCount: -1 }).success,
    ).toBe(false);

    const activity = RecentSessionActivitySchema.parse({
      days: [
        { date: '2026-12-22', sessionCount: 2 },
        { date: '2026-12-23', sessionCount: 3 },
      ],
      todaySessionIds: ['ses_1', 'ses_2', 'ses_3'],
    });
    expect(activity.days).toHaveLength(2);
    expect(
      RecentSessionActivitySchema.safeParse({ days: [], todaySessionIds: [] }).success,
    ).toBe(false);
    expect(
      RecentSessionActivitySchema.safeParse({
        days: [{ date: '2026-12-23', sessionCount: 1 }],
        todaySessionIds: ['   '],
      }).success,
    ).toBe(false);

    const boot = BootstrapResponseSchema.parse({
      directories: [],
      workspaces: [sampleWorkspace],
      sessions: [sampleSession],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
      recentSessionActivity: activity,
    });
    expect(boot.recentSessionActivity?.days[1]?.sessionCount).toBe(3);
  });

  it('validates session_ref turn item variant inside TurnItemSchema', () => {
    const parsed = TurnItemSchema.parse({
      id: 'sref_1',
      seq: 3,
      type: 'session_ref',
      sessionId: 'ses_target',
    });
    expect(parsed.type).toBe('session_ref');
    if (parsed.type === 'session_ref') {
      expect(parsed.sessionId).toBe('ses_target');
    }
    expect(
      TurnItemSchema.safeParse({
        id: 'sref_2',
        seq: 4,
        type: 'session_ref',
        sessionId: '   ',
      }).success,
    ).toBe(false);
  });
});
