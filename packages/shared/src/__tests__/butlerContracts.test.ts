import { describe, expect, it } from 'vitest';
import {
  ApiErrorCodeSchema,
  BootstrapResponseSchema,
  ButlerEntrySchema,
  ButlerEntityRefSchema,
  ButlerMemorySchema,
  ButlerStateSnapshotSchema,
  ButlerWatchModeSchema,
  ButlerWatchTargetKindSchema,
  ClientWsMessageSchema,
  CreateButlerMemoryRequestSchema,
  ListButlerEntriesQuerySchema,
  PatchButlerDispatchModelRequestSchema,
  PatchButlerDispatchModelResponseSchema,
  SendButlerMessageRequestSchema,
  SendButlerMessageResponseSchema,
  ServerWsEventSchema,
} from '../index';

describe('Butler shared contracts', () => {
  it('validates user and assistant ButlerEntry discriminated union shapes', () => {
    const user = ButlerEntrySchema.parse({
      id: 'bmsg_u1',
      seq: 1,
      role: 'user',
      text: '帮我创建一个排查登录超时的任务',
      createdAt: 1000,
    });
    expect(user.role).toBe('user');

    const assistant = ButlerEntrySchema.parse({
      id: 'bmsg_a1',
      seq: 2,
      role: 'assistant',
      segmentId: 'bseg_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'running',
      bubbles: [{ id: 'bub_1', text: '好，我先查一下任务列表。' }],
      steps: [
        {
          id: 'stp_1',
          toolName: 'izzy_query',
          label: '查看任务列表',
          status: 'done',
          startedAt: 1001,
          completedAt: 1010,
        },
      ],
      entityRefs: [
        {
          kind: 'session',
          id: 'ses_1',
          title: '登录排查会话',
          subtitle: '工作区 · 登录修复',
          workspaceId: 'ws_1',
        },
      ],
      confirmations: [
        {
          id: 'bcf_1',
          entryId: 'bmsg_a1',
          title: '创建回归检查工作流草稿',
          summary: '包含 3 个顺序节点',
          confirmLabel: '确认执行',
          cancelLabel: '先不处理',
          status: 'pending',
          createdAt: 1020,
        },
      ],
      liveStatus: '正在创建任务…',
      createdAt: 1000,
    });
    expect(assistant.role).toBe('assistant');
    if (assistant.role === 'assistant') {
      expect(assistant.confirmations[0]?.status).toBe('pending');
      expect(assistant.entityRefs[0]?.workspaceId).toBe('ws_1');
    }
  });

  it('rejects empty messages, oversized memories, and out-of-range pagination limits', () => {
    expect(SendButlerMessageRequestSchema.safeParse({ text: '   ' }).success).toBe(false);
    expect(
      CreateButlerMemoryRequestSchema.safeParse({ content: 'a'.repeat(501) }).success,
    ).toBe(false);
    expect(ListButlerEntriesQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(ListButlerEntriesQuerySchema.parse({ limit: '25' }).limit).toBe(25);
    expect(
      ButlerMemorySchema.parse({
        id: 'bmem_1',
        content: '默认先确认再执行破坏性操作',
        source: 'user',
        createdAt: 1,
        updatedAt: 1,
      }).source,
    ).toBe('user');

    const userEntry = { id: 'bmsg_u2', seq: 2, role: 'user', text: '补充一下', createdAt: 2 };
    const assistantEntry = {
      id: 'bmsg_a2',
      seq: 3,
      role: 'assistant',
      segmentId: 'bseg_1',
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      bubbles: [],
      steps: [],
      entityRefs: [],
      confirmations: [],
      createdAt: 2,
    };
    expect(
      SendButlerMessageResponseSchema.parse({
        userEntry,
        assistantEntry,
        delivery: 'started',
      }).delivery,
    ).toBe('started');
    expect(
      SendButlerMessageResponseSchema.parse({
        userEntry,
        assistantEntry,
        delivery: 'steered',
      }).delivery,
    ).toBe('steered');
    expect(
      SendButlerMessageResponseSchema.parse({
        userEntry,
        delivery: 'queued',
      }).assistantEntry,
    ).toBeUndefined();
  });

  it('exposes butler error codes, bootstrap summary, and all 7 butler WS events', () => {
    expect(ApiErrorCodeSchema.parse('BUTLER_ALREADY_RUNNING')).toBe('BUTLER_ALREADY_RUNNING');
    expect(ApiErrorCodeSchema.parse('BUTLER_CONFIRMATION_RESOLVED')).toBe(
      'BUTLER_CONFIRMATION_RESOLVED',
    );
    expect(ApiErrorCodeSchema.parse('BUTLER_MEMORY_LIMIT')).toBe('BUTLER_MEMORY_LIMIT');

    const summary = ButlerStateSnapshotSchema.parse({
      config: { provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      dispatchModel: { provider: 'antigravity', modelId: 'gemini-2.5-pro', thinkingLevel: 'medium' },
      isRunning: false,
      activeEntryId: null,
      pendingConfirmationCount: 1,
      memoryCount: 3,
      latestSeq: 10,
      latestNotifiableSeq: 8,
      lastReadEntrySeq: 6,
    });
    expect(summary.dispatchModel).toEqual({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'medium',
    });
    expect(
      ButlerStateSnapshotSchema.parse({ ...summary, dispatchModel: null }).dispatchModel,
    ).toBeNull();
    expect(
      PatchButlerDispatchModelRequestSchema.parse({ dispatchModel: null }).dispatchModel,
    ).toBeNull();
    expect(
      PatchButlerDispatchModelResponseSchema.parse({ dispatchModel: summary.dispatchModel })
        .dispatchModel,
    ).toEqual(summary.dispatchModel);
    expect(
      PatchButlerDispatchModelRequestSchema.safeParse({
        dispatchModel: { provider: 'invalid', modelId: '', thinkingLevel: 'high' },
      }).success,
    ).toBe(false);
    expect(summary.latestNotifiableSeq).toBe(8);
    expect(summary.lastReadEntrySeq).toBe(6);
    expect(
      BootstrapResponseSchema.parse({
        directories: [],
        workspaces: [],
        sessions: [],
        providers: [],
        models: [],
        activeWorktreeCount: 0,
        maxWorktrees: 15,
        tasks: [],
        workflowTemplates: [],
        workflowRuns: [],
        butlerSummary: summary,
      }).butlerSummary?.pendingConfirmationCount,
    ).toBe(1);

    const events = [
      { eventSeq: 1, type: 'butler_config_updated', config: summary.config },
      {
        eventSeq: 10,
        type: 'butler_config_updated',
        config: summary.config,
        dispatchModel: summary.dispatchModel,
      },
      {
        eventSeq: 11,
        type: 'butler_config_updated',
        config: summary.config,
        dispatchModel: null,
      },
      {
        eventSeq: 2,
        type: 'butler_entry_created',
        entry: { id: 'bmsg_1', seq: 1, role: 'user', text: 'hi', createdAt: 1 },
      },
      { eventSeq: 3, type: 'butler_bubble_delta', entryId: 'bmsg_2', bubbleId: 'b1', textDelta: '好' },
      {
        eventSeq: 4,
        type: 'butler_entry_patched',
        entryId: 'bmsg_2',
        patch: { status: 'completed', liveStatus: null, completedAt: 2 },
      },
      {
        eventSeq: 5,
        type: 'butler_confirmation_upserted',
        confirmation: {
          id: 'bcf_1',
          entryId: 'bmsg_2',
          title: 't',
          summary: 's',
          confirmLabel: '确认',
          cancelLabel: '取消',
          status: 'confirmed',
          createdAt: 1,
          resolvedAt: 2,
        },
      },
      {
        eventSeq: 6,
        type: 'butler_memory_upserted',
        memory: { id: 'bmem_1', content: 'pref', source: 'butler', createdAt: 1, updatedAt: 1 },
      },
      { eventSeq: 7, type: 'butler_memory_deleted', memoryId: 'bmem_1' },
      { eventSeq: 8, type: 'butler_read_updated', lastReadEntrySeq: 6 },
      {
        eventSeq: 9,
        type: 'session_read_updated',
        sessionId: 'ses_1',
        lastReadTurnSeq: 3,
      },
    ];
    for (const evt of events) {
      expect(ServerWsEventSchema.safeParse(evt).success).toBe(true);
    }
    expect(
      ClientWsMessageSchema.safeParse({
        type: 'mark_session_read',
        sessionId: 'ses_1',
        upToTurnSeq: 3,
      }).success,
    ).toBe(true);
    expect(
      ClientWsMessageSchema.safeParse({
        type: 'mark_butler_read',
        upToEntrySeq: 8,
      }).success,
    ).toBe(true);
    expect(
      ClientWsMessageSchema.safeParse({
        type: 'mark_session_read',
        sessionId: 'ses_1',
        upToTurnSeq: 0,
      }).success,
    ).toBe(false);
  });

  it('validates artifact entity refs with optional artifactKind for backward compatibility', () => {
    const withKind = ButlerEntityRefSchema.parse({
      kind: 'artifact',
      id: 'art_1',
      title: '原型预览',
      subtitle: 'HTML · 示例工作区',
      workspaceId: 'ws_1',
      artifactKind: 'html',
    });
    expect(withKind.kind).toBe('artifact');
    expect(withKind.artifactKind).toBe('html');

    const legacyWithoutKind = ButlerEntityRefSchema.parse({
      kind: 'artifact',
      id: 'art_2',
      title: '历史文档',
      subtitle: 'Markdown · 示例工作区',
    });
    expect(legacyWithoutKind.artifactKind).toBeUndefined();

    expect(
      ButlerEntityRefSchema.safeParse({
        kind: 'artifact',
        id: 'art_3',
        title: '无效类型',
        subtitle: 'invalid',
        artifactKind: 'pdf',
      }).success,
    ).toBe(false);
  });

  it('validates butler watch mode and target kind enums', () => {
    expect(ButlerWatchModeSchema.parse('notify')).toBe('notify');
    expect(ButlerWatchModeSchema.parse('delegate')).toBe('delegate');
    expect(ButlerWatchModeSchema.safeParse('auto').success).toBe(false);

    expect(ButlerWatchTargetKindSchema.parse('session')).toBe('session');
    expect(ButlerWatchTargetKindSchema.parse('workflow_run')).toBe('workflow_run');
    expect(ButlerWatchTargetKindSchema.safeParse('task').success).toBe(false);
  });
});
