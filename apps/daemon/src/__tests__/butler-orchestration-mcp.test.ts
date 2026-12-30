import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ButlerEntityRef, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { ButlerMcpHandler } from '../butler/butlerMcpHandler';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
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

    return { container, handler, events, collectedRefs, steps, butlerEntryRepo };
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
});
