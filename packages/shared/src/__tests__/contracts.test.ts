import { describe, expect, it } from 'vitest';
import {
  ApiErrorCodeSchema,
  ApiErrorResponseSchema,
  BootstrapResponseSchema,
  ClientWsMessageSchema,
  DirtyArchiveConflictDetailsSchema,
  DirtyLruConflictDetailsSchema,
  ListTurnsQuerySchema,
  ModelDescriptorSchema,
  PatchWorkspaceRequestSchema,
  PendingUserInputRequestSchema,
  QueueBatchSchema,
  ResolveUserInputRequestSchema,
  ResolveUserInputResponseSchema,
  ResolveWorkspaceMediaRequestSchema,
  ResolveWorkspaceMediaResponseSchema,
  ServerWsEventSchema,
  TurnItemSchema,
  WorkspaceDiffStatResponseSchema,
  formatUserInputAnswersAsPrompt,
  formatUserInputCapsuleSummary,
  validateUserInputAnswers,
} from '../index';

describe('@izzy/shared domain & protocol contracts', () => {
  it('supports open thinking effort identifiers such as xhigh and ultra', () => {
    const parsed = ModelDescriptorSchema.parse({
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'ChatGPT / Codex',
      thinkingOptions: [
        { id: 'low', label: 'Low' },
        { id: 'xhigh', label: 'Extra High' },
        { id: 'ultra', label: 'Ultra' },
      ],
      defaultThinking: 'xhigh',
      supportsVision: true,
    });

    expect(parsed.thinkingOptions).toHaveLength(3);
    expect(parsed.defaultThinking).toBe('xhigh');
  });

  it('allows empty thinkingOptions for fixed-reasoning models', () => {
    const parsed = ModelDescriptorSchema.parse({
      id: 'gemini-2.5-pro-orch',
      provider: 'antigravity',
      label: 'Gemini Orchestrator',
      familyLabel: 'Antigravity',
      thinkingOptions: [],
      defaultThinking: 'default',
      supportsVision: true,
    });
    expect(parsed.thinkingOptions).toEqual([]);
  });

  it('rejects malformed or empty thinking level strings', () => {
    const res = ModelDescriptorSchema.safeParse({
      id: 'bad-model',
      provider: 'codex',
      label: 'Bad',
      familyLabel: 'Codex',
      thinkingOptions: [{ id: '   ', label: 'Empty' }],
      defaultThinking: 'low',
      supportsVision: false,
    });
    expect(res.success).toBe(false);
  });

  it('validates bootstrap response without embedding large turn histories or artifact bodies', () => {
    const now = 1_760_000_000_000;
    const payload = BootstrapResponseSchema.parse({
      directories: [
        {
          id: 'dir_12345678',
          name: 'demo-app',
          path: '/Users/dev/demo-app',
          kind: 'git',
          repoRoot: '/Users/dev/demo-app',
          defaultRef: 'origin/main',
          collapsed: false,
          createdAt: now,
        },
      ],
      workspaces: [
        {
          id: 'ws_12345678',
          directoryId: 'dir_12345678',
          primarySessionId: 'ses_12345678',
          activeSessionId: 'ses_12345678',
          title: '新工作区',
          kind: 'git',
          status: 'active',
          sourcePath: '/Users/dev/demo-app',
          repoRoot: '/Users/dev/demo-app',
          defaultRef: 'origin/main',
          worktreeState: 'none',
          dirtyFilesCount: 0,
          unreferencedCommits: 0,
          lastUsedAt: now,
          createdAt: now,
        },
      ],
      sessions: [
        {
          id: 'ses_12345678',
          workspaceId: 'ws_12345678',
          kind: 'primary',
          title: '新工作区',
          provider: 'codex',
          providerLocked: false,
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          status: 'idle',
          turnCount: 0,
          openedAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ],
      providers: [
        {
          provider: 'codex',
          available: true,
          cliVersion: '0.173.0',
          authenticated: true,
        },
        {
          provider: 'antigravity',
          available: true,
          cliVersion: '1.5.25',
          authenticated: true,
        },
      ],
      models: [
        {
          id: 'gpt-6.3-astra',
          provider: 'codex',
          label: 'GPT-6.3-Astra',
          familyLabel: 'ChatGPT / Codex',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          defaultThinking: 'high',
          supportsVision: true,
        },
      ],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    });

    expect(payload.maxWorktrees).toBe(15);
    expect(payload.workspaces[0]?.directoryId).toBe('dir_12345678');
  });

  it('validates dirty archive and dirty LRU 409 conflict details cleanly', () => {
    const archiveErr = ApiErrorResponseSchema.parse({
      error: {
        code: 'WORKTREE_ARCHIVE_DIRTY',
        message: 'Worktree has uncommitted changes',
        details: DirtyArchiveConflictDetailsSchema.parse({
          workspaceId: 'ws_dirty001',
          dirtyFiles: [{ path: 'src/app.ts', status: 'modified' }],
          unreferencedCommits: 1,
        }),
      },
    });
    expect(archiveErr.error.code).toBe('WORKTREE_ARCHIVE_DIRTY');

    const lruDetails = DirtyLruConflictDetailsSchema.parse({
      maxWorktrees: 15,
      dirtyCandidates: [
        {
          workspaceId: 'ws_oldest01',
          title: 'Oldest dirty',
          lastUsedAt: 1_760_000_000_000,
          dirtyFiles: [{ path: 'README.md', status: 'untracked' }],
          unreferencedCommits: 0,
        },
      ],
    });
    expect(lruDetails.dirtyCandidates).toHaveLength(1);
  });

  it('validates discriminated WS client & server frames', () => {
    const resume = ClientWsMessageSchema.parse({ type: 'resume', lastEventSeq: 42 });
    expect(resume.type).toBe('resume');

    const delta = ServerWsEventSchema.parse({
      eventSeq: 43,
      type: 'turn_item_delta',
      sessionId: 'ses_aabbccdd',
      turnId: 'trn_11223344',
      itemId: 'it_1',
      itemType: 'assistant_text',
      seq: 2,
      textDelta: 'hello ',
    });
    expect(delta.type).toBe('turn_item_delta');

    const artifactEvt = ServerWsEventSchema.parse({
      eventSeq: 44,
      type: 'artifact_upserted',
      artifact: {
        id: 'art_12345678',
        workspaceId: 'ws_aabbccdd',
        sessionId: 'ses_aabbccdd',
        kind: 'video',
        title: 'e2e.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 1024,
        rawUrl: '/api/artifacts/art_12345678/raw',
        createdAt: 100,
        updatedAt: 100,
      },
    });
    expect(artifactEvt.type).toBe('artifact_upserted');
  });

  it('applies cursor query defaults and patch target union constraints', () => {
    const q = ListTurnsQuerySchema.parse({});
    expect(q.limit).toBe(50);

    const scratchPatch = PatchWorkspaceRequestSchema.parse({
      target: { kind: 'scratch' },
    });
    expect(scratchPatch.target?.kind).toBe('scratch');
  });

  it('validates QueueBatch, user_steer TurnItem, and queue_updated WS event', () => {
    const batch = QueueBatchSchema.parse({
      id: 'qb_01',
      messages: [
        { id: 'qm_01', text: 'first item', attachments: [], createdAt: 100 },
        { id: 'qm_02', text: 'second item', attachments: [], createdAt: 101 },
      ],
    });
    expect(batch.messages).toHaveLength(2);
    expect(() => QueueBatchSchema.parse({ id: 'qb_empty', messages: [] })).toThrow();

    const steer = TurnItemSchema.parse({
      id: 'it_steer_1',
      seq: 3,
      type: 'user_steer',
      text: 'focus on queue',
      attachments: [],
    });
    expect(steer.type).toBe('user_steer');

    const queueEvt = ServerWsEventSchema.parse({
      eventSeq: 45,
      type: 'queue_updated',
      sessionId: 'ses_aabbccdd',
      batches: [batch],
      paused: true,
    });
    expect(queueEvt.type).toBe('queue_updated');
    if (queueEvt.type === 'queue_updated') {
      expect(queueEvt.paused).toBe(true);
      expect(queueEvt.batches).toHaveLength(1);
    }
  });

  it('validates user-input schemas, answer validation rules, capsule summaries, and prompt formatting', () => {
    const qSingle = {
      id: 'db',
      question: '使用哪种数据库？',
      kind: 'single_select' as const,
      required: true,
      allowCustomInput: true,
      options: [
        { id: 'pg', label: 'PostgreSQL', description: '关系型数据库' },
        { id: 'sqlite', label: 'SQLite' },
      ],
    };
    const qMulti = {
      id: 'features',
      question: '启用哪些功能？',
      kind: 'multi_select' as const,
      required: true,
      allowCustomInput: true,
      options: [
        { id: 'fts', label: '全文检索' },
        { id: 'vec', label: '向量索引' },
      ],
    };
    const qOptional = {
      id: 'notes',
      question: '补充说明',
      kind: 'text' as const,
      required: false,
      allowCustomInput: true,
      options: [],
    };

    const pending = PendingUserInputRequestSchema.parse({
      requestId: 'req_1',
      sessionId: 'ses_1',
      turnId: 'trn_1',
      provider: 'codex',
      origin: 'codex_request_user_input',
      questions: [qSingle, qMulti, qOptional],
      createdAt: 1000,
    });
    expect(pending.questions).toHaveLength(3);

    expect(
      validateUserInputAnswers([qSingle], {
        db: { selectedOptionIds: ['pg', 'sqlite'], customText: '' },
      }).valid,
    ).toBe(false);
    expect(
      validateUserInputAnswers([qSingle], {
        db: { selectedOptionIds: ['pg'], customText: 'DuckDB' },
      }).valid,
    ).toBe(false);
    expect(
      validateUserInputAnswers([qSingle], {
        db: { selectedOptionIds: ['unknown'], customText: '' },
      }).valid,
    ).toBe(false);
    expect(
      validateUserInputAnswers([{ ...qSingle, allowCustomInput: false }], {
        db: { selectedOptionIds: [], customText: 'MySQL' },
      }).valid,
    ).toBe(false);
    expect(
      validateUserInputAnswers([qOptional], {
        notes: { selectedOptionIds: ['pg'], customText: 'ok' },
      }).valid,
    ).toBe(false);

    const multiValid = validateUserInputAnswers([qSingle, qMulti, qOptional], {
      db: { selectedOptionIds: [], customText: '  DuckDB  ' },
      features: { selectedOptionIds: ['fts'], customText: '审计日志' },
    });
    expect(multiValid.valid).toBe(true);
    if (multiValid.valid) {
      expect(multiValid.normalizedAnswers.db?.customText).toBe('DuckDB');
      expect(multiValid.normalizedAnswers.notes).toEqual({
        selectedOptionIds: [],
        customText: '',
      });
    }

    const parsedTurnItem = TurnItemSchema.parse({
      id: 'it_ui_1',
      seq: 4,
      type: 'user_input',
      requestId: 'req_1',
      origin: 'codex_request_user_input',
      questions: [qSingle, qMulti],
      answers: {
        db: { selectedOptionIds: ['pg'], customText: '' },
        features: { selectedOptionIds: ['fts'], customText: '审计日志' },
      },
      status: 'answered',
      resolvedAt: 2000,
    });
    expect(parsedTurnItem.type).toBe('user_input');
    if (parsedTurnItem.type === 'user_input') {
      expect(
        formatUserInputCapsuleSummary({
          questions: [qSingle],
          answers: parsedTurnItem.answers,
          status: 'answered',
        }),
      ).toBe('已回答 · PostgreSQL');
      expect(formatUserInputCapsuleSummary(parsedTurnItem)).toBe(
        '已回答 2 题 · PostgreSQL / 全文检索, 审计日志',
      );
      expect(
        formatUserInputCapsuleSummary({
          ...parsedTurnItem,
          status: 'skipped',
          answers: {},
        }),
      ).toBe('已跳过提问');
      expect(
        formatUserInputCapsuleSummary({
          ...parsedTurnItem,
          status: 'interrupted',
          answers: {},
        }),
      ).toBe('提问已中断');
    }

    expect(
      formatUserInputAnswersAsPrompt([qSingle], { db: { selectedOptionIds: ['pg'], customText: '' } }, 'submit'),
    ).toContain('使用哪种数据库？: PostgreSQL');
    expect(formatUserInputAnswersAsPrompt([qSingle], {}, 'skip')).toContain('用户跳过了提问');

    const submitReq = ResolveUserInputRequestSchema.parse({
      requestId: 'req_1',
      action: 'submit',
      answers: { db: { selectedOptionIds: ['pg'], customText: '' } },
    });
    expect(submitReq.action).toBe('submit');

    const skipReq = ResolveUserInputRequestSchema.parse({
      requestId: 'req_1',
      action: 'skip',
    });
    expect(skipReq.action).toBe('skip');

    expect(
      ResolveUserInputResponseSchema.parse({ ok: true, status: 'answered', itemId: 'it_ui_1' })
        .status,
    ).toBe('answered');

    expect(ApiErrorCodeSchema.parse('USER_INPUT_NOT_PENDING')).toBe('USER_INPUT_NOT_PENDING');
    expect(ApiErrorCodeSchema.parse('USER_INPUT_INVALID')).toBe('USER_INPUT_INVALID');

    const wsEvt = ServerWsEventSchema.parse({
      eventSeq: 46,
      type: 'user_input_updated',
      sessionId: 'ses_1',
      pending,
    });
    expect(wsEvt.type).toBe('user_input_updated');

    const wsClearEvt = ServerWsEventSchema.parse({
      eventSeq: 47,
      type: 'user_input_updated',
      sessionId: 'ses_1',
      pending: null,
    });
    if (wsClearEvt.type === 'user_input_updated') {
      expect(wsClearEvt.pending).toBeNull();
    }
  });

  it('validates batched workspace media resolve request & response contracts', () => {
    const req = ResolveWorkspaceMediaRequestSchema.parse({
      refs: [{ rawTarget: 'file:///tmp/shot.png', label: 'Shot' }],
      readOnly: true,
    });
    expect(req.refs).toHaveLength(1);
    expect(req.readOnly).toBe(true);

    expect(
      ResolveWorkspaceMediaRequestSchema.safeParse({ refs: [] }).success,
    ).toBe(false);
    expect(
      ResolveWorkspaceMediaRequestSchema.safeParse({
        refs: Array.from({ length: 51 }, (_, idx) => ({ rawTarget: `img-${idx}.png` })),
      }).success,
    ).toBe(false);
    expect(
      ResolveWorkspaceMediaRequestSchema.safeParse({
        refs: [{ rawTarget: '   ' }],
      }).success,
    ).toBe(false);

    const res = ResolveWorkspaceMediaResponseSchema.parse({
      resolved: {
        'file:///tmp/shot.png': {
          id: 'art_12345678',
          workspaceId: 'ws_12345678',
          sessionId: 'ses_12345678',
          kind: 'image',
          title: 'Shot',
          mimeType: 'image/png',
          sizeBytes: 128,
          rawUrl: '/api/artifacts/art_12345678/raw',
          createdAt: 1000,
          updatedAt: 1000,
        },
      },
      unresolved: ['missing.png'],
    });
    expect(Object.keys(res.resolved)).toEqual(['file:///tmp/shot.png']);
    expect(res.unresolved).toEqual(['missing.png']);
  });

  it('validates WorkspaceDiffStatResponse contract', () => {
    expect(
      WorkspaceDiffStatResponseSchema.parse({ available: true, additions: 12, deletions: 3 }),
    ).toEqual({ available: true, additions: 12, deletions: 3 });
    expect(
      WorkspaceDiffStatResponseSchema.parse({ available: false, additions: 0, deletions: 0 }),
    ).toEqual({ available: false, additions: 0, deletions: 0 });
    expect(
      WorkspaceDiffStatResponseSchema.safeParse({ available: true, additions: -1, deletions: 0 })
        .success,
    ).toBe(false);
  });
});
