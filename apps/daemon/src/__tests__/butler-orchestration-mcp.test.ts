import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ButlerEntityRef, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { ButlerMcpHandler } from '../butler/butlerMcpHandler';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import { ButlerSegmentRepo } from '../butler/repos/butlerSegmentRepo';
import { ButlerWatchRepo } from '../butler/repos/butlerWatchRepo';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

function makeFakeAdapter(): ProviderAdapter {
  return {
    id: 'antigravity',
    capabilities: {
      nativeFork: false,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    async checkHealth() {
      return { provider: 'antigravity', available: true, authenticated: true };
    },
    async listModels() {
      return [
        {
          id: 'gemini-2.5-pro',
          label: 'Gemini 2.5 Pro',
          familyLabel: 'Gemini 2.5 Pro',
          provider: 'antigravity',
          defaultThinking: 'high',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          supportsVision: false,
        },
      ];
    },
    async openSession(input) {
      return {
        provider: 'antigravity',
        providerSessionId: input.resumeProviderSessionId ?? 'ps_wf_1',
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn() {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'assistant_delta', itemId: 'm1', delta: 'ok' });
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    async interruptTurn() {},
    async closeSession() {},
  };
}

describe('Butler full orchestration MCP actions and progressive disclosure', () => {
  const containers: DaemonContainer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    for (const c of containers.splice(0)) {
      await c.orchestrator.shutdownAll();
      await c.close();
    }
    await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-mcp-'));
    tempDirs.push(dir);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'tok' });
    const container = createDaemonContainer(config, {
      adapters: { antigravity: makeFakeAdapter(), codex: makeFakeAdapter() },
    });
    containers.push(container);
    await container.mcpBridge.start();
    await container.modelCatalogService.refreshAll('antigravity');

    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));
    const collectedRefs: ButlerEntityRef[] = [];
    const steps: string[] = [];
    const butlerEntryRepo = new ButlerEntryRepo(
      container.db,
      new ButlerConfirmationRepo(container.db),
    );

    const handler = new ButlerMcpHandler({
      directoryRepo: container.directoryRepo,
      workspaceRepo: container.workspaceRepo,
      sessionRepo: container.sessionRepo,
      turnRepo: container.turnRepo,
      artifactRepo: container.artifactRepo,
      workflowRunRepo: container.workflowRunRepo,
      workspaceService: container.workspaceService,
      worktreeService: container.worktreeService,
      orchestrator: container.orchestrator,
      taskService: container.taskService,
      workflowTemplateService: container.workflowTemplateService,
      workflowRunService: container.workflowRunService,
      modelCatalogService: container.modelCatalogService,
      mcpGuard: container.mcpBridge.callGuard,
      memoryService: container.butlerMemoryService,
      butlerEntryRepo,
      watchService: container.butlerWatchService,
      getActiveSink: () => ({
        entryId: 'bmsg_test',
        segmentId: 'bseg_test',
        onToolStart: (_id, _name, label) => {
          steps.push(label);
        },
        onToolEnd: () => {},
        onEntityRefs: (refs) => {
          collectedRefs.push(...refs);
        },
      }),
    });

    return { container, handler, events, collectedRefs, steps, butlerEntryRepo, dir };
  }

  it('supports progressive help schema disclosure and schema-hint errors on invalid payloads', async () => {
    const { handler } = await setup();

    const help = (await handler.executeTool('izzy_query', {
      scope: 'help',
      topic: 'workflow',
    })) as {
      actions: Array<{ action: string }>;
      workflowSchema: { availableModels: unknown[] };
    };
    expect(help.actions.some((a) => a.action === 'create_workflow_run')).toBe(true);
    expect(help.workflowSchema.availableModels.length).toBeGreaterThan(0);

    await expect(
      handler.executeTool('izzy_execute', { action: 'create_task', payload: {} }),
    ).rejects.toThrow(/Expected schema:/);
  });

  it('orchestrates workspaces, sessions, tasks, and workflows with WS broadcasts and entityRefs', async () => {
    const { handler, events, collectedRefs, steps } = await setup();

    // Create workspace (broadcasts workspace_updated + session_updated)
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '登录排查工作区', initialPrompt: '帮我查登录超时' },
    })) as { id: string; primarySessionId: string };
    expect(events.some((e) => e.type === 'workspace_updated' && e.workspace.id === ws.id)).toBe(true);
    expect(events.some((e) => e.type === 'session_updated')).toBe(true);

    // Create & query session
    const ses = (await handler.executeTool('izzy_execute', {
      action: 'create_session',
      payload: { workspaceId: ws.id, message: '补充单测' },
    })) as { sessionId: string };
    const sessions = (await handler.executeTool('izzy_query', {
      scope: 'sessions',
      workspaceId: ws.id,
    })) as { sessions: Array<{ id: string }> };
    expect(sessions.sessions.length).toBeGreaterThanOrEqual(2);

    const turns = (await handler.executeTool('izzy_query', {
      scope: 'session_turns',
      id: ses.sessionId,
    })) as { turns: unknown[] };
    expect(turns.turns.length).toBeGreaterThanOrEqual(1);

    await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: ses.sessionId, message: '请顺便看下日志', mode: 'async' },
    });

    // Create & query task
    const task = (await handler.executeTool('izzy_execute', {
      action: 'create_task',
      payload: { title: '排查超时重试', workspaceIds: [ws.id] },
    })) as { id: string };
    const taskDetail = (await handler.executeTool('izzy_query', {
      scope: 'task',
      id: task.id,
    })) as { task: { id: string }; workspaces: Array<{ id: string }> };
    expect(taskDetail.workspaces[0]?.id).toBe(ws.id);

    // Create workflow template + draft run + start/pause/resume
    const graph = {
      nodes: [
        {
          id: 'n1',
          title: '冒烟检查',
          mode: 'auto' as const,
          reentry: 'reuse' as const,
          provider: 'antigravity' as const,
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high' as const,
          sop: '执行冒烟检查。',
        },
      ],
      edges: [],
    };
    const tpl = (await handler.executeTool('izzy_execute', {
      action: 'create_workflow_template',
      payload: { name: '发版回归', graph },
    })) as { id: string };
    const run = (await handler.executeTool('izzy_execute', {
      action: 'create_workflow_run',
      payload: { workspaceId: ws.id, templateId: tpl.id, name: '发版回归 #1', mode: 'draft' },
    })) as { id: string; status: string };
    expect(run.status).toBe('draft');

    await handler.executeTool('izzy_execute', {
      action: 'start_workflow_run',
      payload: { runId: run.id },
    });
    const paused = (await handler.executeTool('izzy_execute', {
      action: 'pause_workflow_run',
      payload: { runId: run.id },
    })) as { status: string };
    expect(paused.status).toBe('paused');

    const overview = (await handler.executeTool('izzy_query', { scope: 'overview' })) as {
      workspaces: unknown[];
      tasks: unknown[];
      workflowTemplates: number;
      workflowRuns: unknown[];
    };
    expect(overview.workspaces.length).toBeGreaterThanOrEqual(1);
    expect(overview.tasks.length).toBeGreaterThanOrEqual(1);
    expect(overview.workflowTemplates).toBe(1);
    expect(overview.workflowRuns.length).toBe(1);

    const runDetail = (await handler.executeTool('izzy_query', {
      scope: 'workflow_run',
      id: run.id,
    })) as { run: { id: string } };
    expect(runDetail.run.id).toBe(run.id);

    expect(collectedRefs.some((r) => r.kind === 'workspace' && r.id === ws.id)).toBe(true);
    expect(collectedRefs.some((r) => r.kind === 'session' && r.workspaceId === ws.id)).toBe(true);
    expect(collectedRefs.some((r) => r.kind === 'task' && r.id === task.id)).toBe(true);
    expect(collectedRefs.some((r) => r.kind === 'workflow_template' && r.id === tpl.id)).toBe(true);
    expect(collectedRefs.some((r) => r.kind === 'workflow_run' && r.workspaceId === ws.id)).toBe(true);
    expect(steps.some((s) => s.includes('创建工作区'))).toBe(true);
  });

  it('exposes butler_history and butler_history_detail with Chinese step labels and excludes active running entry', async () => {
    const { container, handler, steps, butlerEntryRepo } = await setup();
    const seg = container.db.sqlite
      .prepare("INSERT INTO butler_segments (id, provider, status, created_at, updated_at) VALUES ('bseg_h', 'antigravity', 'active', 1, 1)")
      .run();
    expect(seg.changes).toBe(1);

    butlerEntryRepo.insertUser({ text: '请整理待办清单', createdAt: 10 });
    const listText = Array.from({ length: 10 }, (_, i) => `${i + 1}. 待确认事项 ${i + 1}`).join('\n');
    butlerEntryRepo.insertAssistant({
      segmentId: 'bseg_h',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [{ id: 'b1', text: listText }],
      createdAt: 20,
      completedAt: 25,
    });
    // Matches the active sink entryId ('bmsg_test') — must be excluded from self history queries.
    butlerEntryRepo.insertAssistant({
      id: 'bmsg_test',
      segmentId: 'bseg_h',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'running',
      bubbles: [{ id: 'b_run', text: '正在生成中的清单草稿' }],
      createdAt: 30,
    });

    const history = (await handler.executeTool('izzy_query', {
      scope: 'butler_history',
      filter: { query: '待确认事项' },
    })) as { entries: Array<{ seq: number; role: string }> };
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]?.seq).toBe(2);

    const detail = (await handler.executeTool('izzy_query', {
      scope: 'butler_history_detail',
      filter: { seqs: [2] },
    })) as { entries: Array<{ seq: number; text: string; truncated: boolean }> };
    expect(detail.entries).toHaveLength(1);
    expect(detail.entries[0]?.text).toBe(listText);
    expect(detail.entries[0]?.truncated).toBe(false);

    expect(steps).toContain('检索管家历史对话');
    expect(steps).toContain('回看历史消息全文');
  });

  it('supports numeric-string cursor, relaxed Chinese phrase recall, and assistant completedAt via izzy_query', async () => {
    const { container, handler, butlerEntryRepo } = await setup();
    container.db.sqlite
      .prepare("INSERT INTO butler_segments (id, provider, status, created_at, updated_at) VALUES ('bseg_opt', 'antigravity', 'active', 1, 1)")
      .run();

    const startTs = 1_700_000_000_000;
    const completedTs = 1_700_000_006_400;
    butlerEntryRepo.insertUser({ text: 'Alex 进展如何', createdAt: startTs });
    butlerEntryRepo.insertAssistant({
      segmentId: 'bseg_opt',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [{ id: 'b_alex', text: 'Alex 的发布演示视频已上传预览' }],
      createdAt: startTs,
      completedAt: completedTs,
    });
    butlerEntryRepo.insertUser({ text: '收到', createdAt: completedTs + 500 });

    const paged = (await handler.executeTool('izzy_query', {
      scope: 'butler_history',
      cursor: '3',
      filter: { limit: 5 },
    })) as { entries: Array<{ seq: number; role: string; createdAt: number }> };
    expect(paged.entries.map((e) => ({ seq: e.seq, role: e.role, createdAt: e.createdAt }))).toEqual([
      { seq: 1, role: 'user', createdAt: startTs },
      { seq: 2, role: 'assistant', createdAt: completedTs },
    ]);

    const searched = (await handler.executeTool('izzy_query', {
      scope: 'butler_history',
      filter: { query: 'Alex 发布视频' },
    })) as { entries: Array<{ seq: number; matchSnippet?: string; createdAt: number }> };
    expect(searched.entries.map((e) => e.seq)).toEqual([2]);
    expect(searched.entries[0]?.matchSnippet).toContain('发布演示视频');
    expect(searched.entries[0]?.createdAt).toBe(completedTs);

    const detail = (await handler.executeTool('izzy_query', {
      scope: 'butler_history_detail',
      filter: { seqs: [1, 2] },
    })) as { entries: Array<{ seq: number; createdAt: number }> };
    expect(detail.entries.map((e) => e.createdAt)).toEqual([startTs, completedTs]);

    // Invalid string cursors must still fail across scopes.
    for (const badCursor of ['abc', '0', '-1', '2.5', '']) {
      await expect(
        handler.executeTool('izzy_query', {
          scope: 'butler_history',
          cursor: badCursor,
          filter: { limit: 5 },
        }),
      ).rejects.toThrow(/Invalid arguments for izzy_query: cursor:/);
      await expect(
        handler.executeTool('izzy_query', {
          scope: 'overview',
          cursor: badCursor,
        }),
      ).rejects.toThrow(/Invalid arguments for izzy_query: cursor:/);
    }

    // session_turns still works with numeric and numeric-string cursor, and rejects invalid cursor strings.
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '游标验证工作区', initialPrompt: 'hi' },
    })) as { primarySessionId: string };
    await expect(
      handler.executeTool('izzy_query', {
        scope: 'session_turns',
        id: ws.primarySessionId,
        cursor: 'abc',
      }),
    ).rejects.toThrow(/Invalid arguments for izzy_query: cursor:/);

    const turnsNum = (await handler.executeTool('izzy_query', {
      scope: 'session_turns',
      id: ws.primarySessionId,
      cursor: 5,
    })) as { turns: unknown[] };
    const turnsStr = (await handler.executeTool('izzy_query', {
      scope: 'session_turns',
      id: ws.primarySessionId,
      cursor: '5',
    })) as { turns: unknown[] };
    expect(turnsStr.turns).toEqual(turnsNum.turns);
  });

  it('supports artifacts/artifact queries, pendingUserInput summaries, and butler_present validation', async () => {
    const { container, handler, collectedRefs, dir } = await setup();
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '产物巡检工作区', initialPrompt: '生成产物' },
    })) as { id: string; primarySessionId: string };
    await container.orchestrator.waitForIdle(ws.primarySessionId);
    const turns = container.turnRepo.listBySessionCursor(ws.primarySessionId, undefined, 5).turns;
    const turnId = turns[0]!.id;

    // Seed markdown & html artifacts directly on disk and in artifactRepo
    const mdText = `${'设计文档正文'.repeat(1800)}\nTAIL_MARKER`;
    const mdPath = path.join(dir, 'design.md');
    const htmlPath = path.join(dir, 'preview.html');
    await fs.writeFile(mdPath, mdText, 'utf8');
    await fs.writeFile(htmlPath, '<html><body>SECRET_HTML_SOURCE</body></html>', 'utf8');
    const now = Date.now();
    container.artifactRepo.upsert({
      id: 'art_md_1',
      workspaceId: ws.id,
      sessionId: ws.primarySessionId,
      turnId,
      kind: 'markdown',
      title: '架构文档',
      sourcePath: mdPath,
      snapshotPath: mdPath,
      mimeType: 'text/markdown',
      sizeBytes: Buffer.byteLength(mdText, 'utf8'),
      rawUrl: '/api/artifacts/art_md_1/raw',
      contentUrl: '/api/artifacts/art_md_1/content',
      createdAt: now - 10,
      updatedAt: now - 10,
    });
    container.artifactRepo.upsert({
      id: 'art_html_1',
      workspaceId: ws.id,
      sessionId: ws.primarySessionId,
      turnId,
      kind: 'html',
      title: '交互原型',
      sourcePath: htmlPath,
      snapshotPath: htmlPath,
      mimeType: 'text/html',
      sizeBytes: 42,
      rawUrl: '/api/artifacts/art_html_1/raw',
      contentUrl: '/api/artifacts/art_html_1/content',
      createdAt: now,
      updatedAt: now,
    });
    container.turnRepo.appendTurnItem(
      turnId,
      { id: 'ref_md_1', seq: 90, type: 'artifact_ref', artifactId: 'art_md_1' },
      now,
    );
    container.turnRepo.appendTurnItem(
      turnId,
      { id: 'ref_html_1', seq: 91, type: 'artifact_ref', artifactId: 'art_html_1' },
      now,
    );

    // Query artifacts list filtered by workspace, session, and kind (with titles & pagination)
    const listAll = (await handler.executeTool('izzy_query', {
      scope: 'artifacts',
      workspaceId: ws.id,
    })) as {
      artifacts: Array<{ id: string; kind: string; workspaceTitle?: string; sessionTitle?: string }>;
      totalCount: number;
      hasMore: boolean;
      nextCursor?: string;
    };
    expect(listAll.totalCount).toBe(2);
    expect(listAll.hasMore).toBe(false);
    expect(listAll.nextCursor).toBeUndefined();
    expect(listAll.artifacts.map((a) => a.id)).toEqual(['art_html_1', 'art_md_1']);
    expect(listAll.artifacts[0]?.workspaceTitle).toBe('产物巡检工作区');
    expect(listAll.artifacts[0]?.sessionTitle).toBeTruthy();

    const listHtml = (await handler.executeTool('izzy_query', {
      scope: 'artifacts',
      id: ws.primarySessionId,
      filter: { kind: 'html', limit: 200 },
    })) as { artifacts: Array<{ id: string }>; totalCount: number; hasMore: boolean };
    expect(listHtml.totalCount).toBe(1);
    expect(listHtml.hasMore).toBe(false);
    expect(listHtml.artifacts[0]?.id).toBe('art_html_1');

    // Cross-workspace artifacts pagination & scope-aware cursor validation via MCP handler
    const ws2 = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '第二巡检工作区', initialPrompt: 'init ws2' },
    })) as { id: string; primarySessionId: string };
    await container.orchestrator.waitForIdle(ws2.primarySessionId);
    container.artifactRepo.upsert({
      id: 'art_ws2_1',
      workspaceId: ws2.id,
      sessionId: ws2.primarySessionId,
      kind: 'markdown',
      title: '第二工作区文档',
      sourcePath: mdPath,
      snapshotPath: mdPath,
      mimeType: 'text/markdown',
      sizeBytes: 12,
      rawUrl: '/api/artifacts/art_ws2_1/raw',
      contentUrl: '/api/artifacts/art_ws2_1/content',
      createdAt: now - 5,
      updatedAt: now - 5,
    });

    const page1 = (await handler.executeTool('izzy_query', {
      scope: 'artifacts',
      filter: { limit: 2 },
    })) as {
      artifacts: Array<{ id: string; workspaceTitle?: string }>;
      totalCount: number;
      hasMore: boolean;
      nextCursor?: string;
    };
    expect(page1.totalCount).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.artifacts.map((a) => `${a.id}:${a.workspaceTitle}`)).toEqual([
      'art_html_1:产物巡检工作区',
      'art_ws2_1:第二巡检工作区',
    ]);
    expect(page1.nextCursor).toBe(`${now - 5}:art_ws2_1`);

    const page2 = (await handler.executeTool('izzy_query', {
      scope: 'artifacts',
      cursor: page1.nextCursor,
      filter: { limit: 2 },
    })) as {
      artifacts: Array<{ id: string; workspaceTitle?: string }>;
      totalCount: number;
      hasMore: boolean;
      nextCursor?: string;
    };
    expect(page2.totalCount).toBe(3);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeUndefined();
    expect(page2.artifacts.map((a) => `${a.id}:${a.workspaceTitle}`)).toEqual([
      'art_md_1:产物巡检工作区',
    ]);

    await expect(
      handler.executeTool('izzy_query', { scope: 'artifacts', cursor: 1 }),
    ).rejects.toThrow(/updatedAt/);
    await expect(
      handler.executeTool('izzy_query', { scope: 'artifacts', cursor: 'bad' }),
    ).rejects.toThrow(/updatedAt/);
    await expect(
      handler.executeTool('izzy_query', { scope: 'butler_history', cursor: '100:art_1' }),
    ).rejects.toThrow(/positive safe integer/);
    const turnsWithStrCursor = (await handler.executeTool('izzy_query', {
      scope: 'session_turns',
      id: ws.primarySessionId,
      cursor: '2',
    })) as { turns: Array<{ seq: number }> };
    expect(turnsWithStrCursor.turns.every((t) => t.seq < 2)).toBe(true);

    // Bounded markdown pagination clamped to 16000 chars
    const mdPage1 = (await handler.executeTool('izzy_query', {
      scope: 'artifact',
      id: 'art_md_1',
      filter: { maxChars: 20_000 },
    })) as {
      artifact: { id: string; workspaceTitle?: string; sessionTitle?: string };
      content: string;
      truncated: boolean;
      totalChars: number;
      nextCharOffset?: number;
    };
    expect(mdPage1.artifact.workspaceTitle).toBe('产物巡检工作区');
    expect(mdPage1.content.length).toBeLessThanOrEqual(mdText.length);
    expect(mdPage1.truncated).toBe(false);

    const mdSlice = (await handler.executeTool('izzy_query', {
      scope: 'artifact',
      id: 'art_md_1',
      filter: { maxChars: 500, charOffset: 0 },
    })) as { content: string; truncated: boolean; nextCharOffset?: number };
    expect(mdSlice.truncated).toBe(true);
    expect(mdSlice.content.length).toBe(500);
    expect(mdSlice.nextCharOffset).toBe(500);

    // HTML artifact never exposes source code
    const htmlDetail = (await handler.executeTool('izzy_query', {
      scope: 'artifact',
      id: 'art_html_1',
      filter: { includeContent: true },
    })) as { artifact: { id: string }; content?: string };
    expect(htmlDetail.artifact.id).toBe('art_html_1');
    expect(htmlDetail.content).toBeUndefined();

    // session_detail batch-hydrates turn artifacts and workspaceArtifactCount
    const detail = (await handler.executeTool('izzy_query', {
      scope: 'session_detail',
      id: ws.primarySessionId,
    })) as {
      workspaceArtifactCount: number;
      turns: Array<{ artifacts: Array<{ id: string; title: string; kind: string }> }>;
    };
    expect(detail.workspaceArtifactCount).toBe(2);
    expect(detail.turns[0]?.artifacts.map((a) => `${a.id}:${a.kind}`)).toEqual([
      'art_md_1:markdown',
      'art_html_1:html',
    ]);

    // Mock pendingUserInput via spy on orchestrator.listPendingUserInputs
    const origListPending = container.orchestrator.listPendingUserInputs.bind(container.orchestrator);
    container.orchestrator.listPendingUserInputs = () => ({
      [ws.primarySessionId]: {
        requestId: 'req_p1',
        sessionId: ws.primarySessionId,
        turnId,
        provider: 'antigravity',
        origin: 'antigravity_elicitation',
        title: '确认发布',
        questions: [
          {
            id: 'q1',
            question: '是否立即发布？',
            kind: 'single_select',
            required: true,
            allowCustomInput: false,
            options: [{ id: 'opt_yes', label: '发布' }],
          },
        ],
        createdAt: now,
      },
    });
    try {
      const ov = (await handler.executeTool('izzy_query', { scope: 'overview' })) as {
        workspaces: Array<{ id: string; waitingUserInput: boolean }>;
      };
      expect(ov.workspaces.find((w) => w.id === ws.id)?.waitingUserInput).toBe(true);

      const sesList = (await handler.executeTool('izzy_query', {
        scope: 'sessions',
        workspaceId: ws.id,
      })) as {
        sessions: Array<{ id: string; waitingUserInput: boolean; pendingQuestionSummary?: string }>;
      };
      expect(sesList.sessions[0]?.waitingUserInput).toBe(true);
      expect(sesList.sessions[0]?.pendingQuestionSummary).toBe('是否立即发布？');

      const sesDetail = (await handler.executeTool('izzy_query', {
        scope: 'session_detail',
        id: ws.primarySessionId,
      })) as { pendingUserInput?: { requestId: string; questions: Array<{ id: string }> } };
      expect(sesDetail.pendingUserInput?.requestId).toBe('req_p1');
      expect(sesDetail.pendingUserInput?.questions[0]?.id).toBe('q1');
    } finally {
      container.orchestrator.listPendingUserInputs = origListPending;
    }

    // butler_present validates authoritative entities, populates artifactKind, deduplicates, skips missing
    collectedRefs.length = 0;
    const presentRes = (await handler.executeTool('butler_present', {
      refs: [
        { kind: 'artifact', id: 'art_html_1' },
        { kind: 'artifact', id: 'art_html_1' },
        { kind: 'session', id: ws.primarySessionId },
        { kind: 'artifact', id: 'art_missing' },
      ],
    })) as {
      presented: ButlerEntityRef[];
      skipped: Array<{ kind: string; id: string; reason: string }>;
    };
    expect(presentRes.presented).toHaveLength(2);
    expect(presentRes.presented[0]).toMatchObject({
      kind: 'artifact',
      id: 'art_html_1',
      title: '交互原型',
      artifactKind: 'html',
      workspaceId: ws.id,
    });
    expect(presentRes.skipped).toEqual([
      { kind: 'artifact', id: 'art_missing', reason: 'not_found' },
    ]);
    expect(collectedRefs.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'artifact:art_html_1',
      `session:${ws.primarySessionId}`,
    ]);

    // butler_present requires an active Butler turn sink
    const detachedHandler = new ButlerMcpHandler({
      directoryRepo: container.directoryRepo,
      workspaceRepo: container.workspaceRepo,
      sessionRepo: container.sessionRepo,
      turnRepo: container.turnRepo,
      artifactRepo: container.artifactRepo,
      workflowRunRepo: container.workflowRunRepo,
      workspaceService: container.workspaceService,
      worktreeService: container.worktreeService,
      orchestrator: container.orchestrator,
      taskService: container.taskService,
      workflowTemplateService: container.workflowTemplateService,
      workflowRunService: container.workflowRunService,
      modelCatalogService: container.modelCatalogService,
      mcpGuard: container.mcpBridge.callGuard,
      memoryService: container.butlerMemoryService,
      butlerEntryRepo: new ButlerEntryRepo(
        container.db,
        new ButlerConfirmationRepo(container.db),
      ),
      getActiveSink: () => null,
    });
    await expect(
      detachedHandler.executeTool('butler_present', {
        refs: [{ kind: 'artifact', id: 'art_html_1' }],
      }),
    ).rejects.toThrow(/active Butler turn/);
  });

  it('supports workflow_run inspection context, respond_user_input, advance_workflow_run, resolve_workflow_limit, and butler_confirm execution', async () => {
    const { container, handler, collectedRefs, butlerEntryRepo, dir } = await setup();
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '托管流转工作区', initialPrompt: 'init' },
    })) as { id: string; primarySessionId: string };
    await container.orchestrator.waitForIdle(ws.primarySessionId);

    const now = Date.now();
    const artPath = path.join(dir, 'node-plan.md');
    await fs.writeFile(artPath, '# plan', 'utf8');
    container.artifactRepo.upsert({
      id: 'art_wf_1',
      workspaceId: ws.id,
      sessionId: ws.primarySessionId,
      kind: 'markdown',
      title: '评审方案',
      sourcePath: artPath,
      snapshotPath: artPath,
      mimeType: 'text/markdown',
      sizeBytes: 6,
      rawUrl: '/api/artifacts/art_wf_1/raw',
      contentUrl: '/api/artifacts/art_wf_1/content',
      createdAt: now,
      updatedAt: now,
    });

    const run = container.workflowRunRepo.insert({
      workspaceId: ws.id,
      templateId: null,
      seedSessionId: null,
      name: '托管发布流',
      goal: 'release',
      status: 'waiting_input',
      currentNodeId: 'n1',
      graph: {
        nodes: [
          {
            id: 'n1',
            title: '方案拍板',
            reentry: 'reuse',
            kind: 'agent',
            mode: 'manual',
            provider: 'antigravity',
            modelId: 'gemini-2.5-pro',
            thinkingLevel: 'high',
            sop: 'design',
          },
          {
            id: 'n2',
            title: '执行开发',
            reentry: 'reuse',
            kind: 'agent',
            mode: 'manual',
            provider: 'antigravity',
            modelId: 'gemini-2.5-pro',
            thinkingLevel: 'high',
            sop: 'dev',
          },
        ],
        edges: [
          {
            id: 'e12',
            from: 'n1',
            to: 'n2',
            label: '定稿进入开发',
            maxTraversals: 1,
            onLimitReached: 'pause',
          },
          {
            id: 'e_exit',
            from: 'n2',
            to: null,
            targetExitId: 'exit_done',
            label: '完成',
            maxTraversals: null,
            onLimitReached: 'pause',
          },
        ],
        exits: [{ id: 'exit_done', label: '结束' }],
      },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: {
          status: 'waiting_input',
          round: 1,
          summary: '等待确认进入开发',
          artifactIds: ['art_wf_1'],
          latestArtifactIds: ['art_wf_1'],
          sessionIds: [ws.primarySessionId],
        },
        n2: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: '请确认定稿',
      tabOpen: true,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });

    // 1. izzy_query(scope="workflow_run") enriches activeNodeSessionId, pendingUserInput, outgoingEdges, latestArtifacts
    const origListPending = container.orchestrator.listPendingUserInputs.bind(container.orchestrator);
    const origResolve = container.orchestrator.resolveUserInput.bind(container.orchestrator);
    const resolvedCalls: Array<{ sessionId: string; input: unknown }> = [];
    container.orchestrator.listPendingUserInputs = () => ({
      [ws.primarySessionId]: {
        requestId: 'req_wf_uin',
        sessionId: ws.primarySessionId,
        turnId: 'trn_wf_1',
        provider: 'antigravity',
        origin: 'antigravity_elicitation',
        questions: [
          {
            id: 'q_confirm',
            question: '采用方案 A 吗？',
            kind: 'single_select',
            required: true,
            allowCustomInput: false,
            options: [{ id: 'opt_a', label: '方案 A' }],
          },
        ],
        createdAt: now,
      },
    });
    container.orchestrator.resolveUserInput = async (sessionId, input) => {
      resolvedCalls.push({ sessionId, input });
      return { ok: true as const, status: input.action === 'submit' ? 'answered' : 'skipped', itemId: 'uin_1' };
    };

    try {
      const wfDetail = (await handler.executeTool('izzy_query', {
        scope: 'workflow_run',
        id: run.id,
      })) as {
        activeNodeSessionId?: string;
        pendingUserInput?: { requestId: string; questions: Array<{ options: Array<{ id: string }> }> };
        outgoingEdges: Array<{ edgeId: string; label: string }>;
        latestArtifacts: Array<{ id: string; title: string; kind: string }>;
      };
      expect(wfDetail.activeNodeSessionId).toBe(ws.primarySessionId);
      expect(wfDetail.pendingUserInput?.requestId).toBe('req_wf_uin');
      expect(wfDetail.pendingUserInput?.questions[0]?.options[0]?.id).toBe('opt_a');
      expect(wfDetail.outgoingEdges).toEqual([
        { edgeId: 'e12', label: '定稿进入开发', to: 'n2' },
      ]);
      expect(wfDetail.latestArtifacts).toEqual([
        { id: 'art_wf_1', title: '评审方案', kind: 'markdown', sizeBytes: 6 },
      ]);

      // 2. respond_user_input (submit & skip) + clears watch turnId + attaches workflow_run ref for workflow_node session
      const nodeSes = container.sessionRepo.insert({
        id: 'ses_wf_node_resp',
        workspaceId: ws.id,
        kind: 'workflow_node',
        title: '节点会话',
        provider: 'antigravity',
        providerLocked: true,
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
        workflowNodeRunId: `${run.id}:n1`,
        status: 'idle',
        turnCount: 0,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      container.butlerWatchService.watch([
        { kind: 'session', sessionId: nodeSes.id, workspaceId: ws.id, title: '节点会话', turnId: 'trn_old', mode: 'delegate' },
      ]);
      collectedRefs.length = 0;
      const resp = (await handler.executeTool('izzy_execute', {
        action: 'respond_user_input',
        payload: {
          sessionId: nodeSes.id,
          requestId: 'req_wf_uin',
          action: 'submit',
          answers: { q_confirm: { selectedOptionIds: ['opt_a'] } },
        },
      })) as { ok: boolean; status: string };
      expect(resp).toMatchObject({ ok: true, status: 'answered' });
      expect(resolvedCalls[0]).toEqual({
        sessionId: nodeSes.id,
        input: {
          requestId: 'req_wf_uin',
          action: 'submit',
          answers: { q_confirm: { selectedOptionIds: ['opt_a'], customText: '' } },
        },
      });
      expect(collectedRefs.some((r) => r.kind === 'workflow_run' && r.id === run.id)).toBe(true);
      expect(new ButlerWatchRepo(container.db).find('session', nodeSes.id)?.turnId).toBeUndefined();
      await handler.executeTool('izzy_execute', {
        action: 'respond_user_input',
        payload: { sessionId: ws.primarySessionId, requestId: 'req_wf_uin', action: 'skip' },
      });
      expect(resolvedCalls[1]).toEqual({
        sessionId: ws.primarySessionId,
        input: { requestId: 'req_wf_uin', action: 'skip' },
      });
    } finally {
      container.orchestrator.listPendingUserInputs = origListPending;
      container.orchestrator.resolveUserInput = origResolve;
    }

    // 3. advance_workflow_run advances manual waiting_input node to n2
    const advRes = (await handler.executeTool('izzy_execute', {
      action: 'advance_workflow_run',
      payload: { runId: run.id, edgeId: 'e12', summary: '已按授权定稿' },
    })) as { id: string; status: string; currentNodeId: string | null };
    expect(advRes.currentNodeId).toBe('n2');
    const afterAdv = container.workflowRunRepo.findById(run.id)!;
    for (const sid of Object.values(afterAdv.nodeStates).flatMap((ns) => ns.sessionIds)) {
      await container.orchestrator.waitForIdle(sid);
    }

    // 4. resolve_workflow_limit: add_round keeps watch, terminate removes watch
    const currentRun = container.workflowRunRepo.findById(run.id)!;
    container.workflowRunRepo.update({
      ...currentRun,
      status: 'paused_limit',
      limitEdgeId: 'e12',
      edgeTraversals: { e12: 1 },
    });
    container.butlerWatchService.watch([
      { kind: 'workflow_run', runId: run.id, workspaceId: ws.id, name: run.name, mode: 'delegate' },
    ]);

    const addRoundRes = (await handler.executeTool('izzy_execute', {
      action: 'resolve_workflow_limit',
      payload: { runId: run.id, action: 'add_round' },
    })) as { id: string; status: string };
    expect(addRoundRes.status).not.toBe('paused_limit');
    expect(container.butlerWatchService.listActiveWatches().some((w) => w.kind === 'workflow_run' && w.id === run.id)).toBe(true);
    const afterAddRound = container.workflowRunRepo.findById(run.id)!;
    for (const sid of Object.values(afterAddRound.nodeStates).flatMap((ns) => ns.sessionIds)) {
      await container.orchestrator.waitForIdle(sid);
    }
    await new Promise((r) => setTimeout(r, 20));

    // 5. butler_confirm propose + button confirmation executes destructive terminate & removes watch
    const pausedAgain = container.workflowRunRepo.findById(run.id)!;
    container.workflowRunRepo.update({
      ...pausedAgain,
      status: 'paused_limit',
      limitEdgeId: 'e12',
    });
    const seg = new ButlerSegmentRepo(container.db).create(
      { provider: 'antigravity', handoffFromSeq: 0 },
      now,
    );
    const entry = butlerEntryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [],
      createdAt: now,
    });
    const card = new ButlerConfirmationRepo(container.db).insert({
      entryId: entry.id,
      title: '确认终止工作流',
      summary: '已达循环上限，请确认是否终止',
      confirmLabel: '确认执行',
      cancelLabel: '先不处理',
      actions: [
        {
          action: 'resolve_workflow_limit',
          payload: { runId: run.id, action: 'terminate' },
        },
      ],
    });
    const resolveRes = await container.app.request(`/api/butler/confirmations/${card.id}/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ decision: 'confirmed' }),
    });
    expect(resolveRes.status).toBe(200);
    const confirmed = (await resolveRes.json()) as { confirmation: { status: string } };
    expect(confirmed.confirmation.status).toBe('confirmed');
    expect(container.butlerWatchService.listActiveWatches().some((w) => w.kind === 'workflow_run' && w.id === run.id)).toBe(false);
  });
});
