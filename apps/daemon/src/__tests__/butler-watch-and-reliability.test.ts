import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ModelDescriptor,
  ProviderId,
  ServerWsEvent,
  WorkflowGraph,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { buildButlerSystemPrompt, buildHandoffCapsule } from '../butler/butlerContextBuilder';
import { ButlerMcpHandler } from '../butler/butlerMcpHandler';
import { ButlerWatchService } from '../butler/butlerWatchService';
import { ButlerWatchRepo } from '../butler/repos/butlerWatchRepo';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import { ButlerSegmentRepo } from '../butler/repos/butlerSegmentRepo';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

function makeProviderAdapter(
  id: ProviderId,
  models: readonly ModelDescriptor[],
  onTurn?: (
    handle: ProviderSessionHandle,
    input: ProviderTurnInput,
    signal: AbortSignal,
    push: (evt: CanonicalProviderEvent) => void,
    turnIndex: number,
  ) => Promise<void> | void,
) {
  let seq = 0;
  let turnSeq = 0;
  const turnInputs: Array<{ handle: ProviderSessionHandle; input: ProviderTurnInput }> = [];

  const adapter: ProviderAdapter = {
    id,
    capabilities: {
      nativeFork: false,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    async checkHealth() {
      return { provider: id, available: true, authenticated: true };
    },
    async listModels() {
      return models;
    },
    async openSession(input) {
      return {
        provider: id,
        providerSessionId: input.resumeProviderSessionId ?? `${id}_ps_${++seq}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input, signal) {
      turnInputs.push({ handle, input });
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      const idx = ++turnSeq;
      const run = async () => {
        if (onTurn) {
          await onTurn(handle, input, signal, (e) => q.push(e), idx);
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${idx}`, delta: `done:${idx}` });
          q.push({ type: 'turn_completed' });
        }
      };
      void run()
        .catch((err) => {
          q.push({
            type: 'turn_failed',
            code: 'TEST_ERR',
            message: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => q.finish());
      return q;
    },
    async interruptTurn() {},
    async closeSession() {},
  };

  return { adapter, turnInputs };
}

const CODEX_MODELS: readonly ModelDescriptor[] = [
  {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'Codex',
    defaultThinking: 'high',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    supportsVision: true,
  },
];

const AGY_MODELS: readonly ModelDescriptor[] = [
  {
    id: 'gemini-2.5-pro',
    provider: 'antigravity',
    label: 'Gemini 2.5 Pro',
    familyLabel: 'Antigravity',
    defaultThinking: 'high',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    supportsVision: true,
  },
];

async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Butler MCP reliability and delegated completion callbacks', () => {
  const containers: DaemonContainer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    await new Promise((r) => setTimeout(r, 20));
    for (const c of containers.splice(0)) {
      await c.close();
    }
    await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup(opts?: {
    agyOnTurn?: Parameters<typeof makeProviderAdapter>[2];
    codexOnTurn?: Parameters<typeof makeProviderAdapter>[2];
  }) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-watch-'));
    tempDirs.push(dir);
    const codex = makeProviderAdapter('codex', CODEX_MODELS, opts?.codexOnTurn);
    const agy = makeProviderAdapter('antigravity', AGY_MODELS, opts?.agyOnTurn);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'watch-tok' });
    const container = createDaemonContainer(config, {
      adapters: { codex: codex.adapter, antigravity: agy.adapter },
    });
    containers.push(container);
    await container.mcpBridge.start();
    // Refresh codex first so models[0] is codex, mirroring production cache order.
    await container.modelCatalogService.refreshAll('codex');
    await container.modelCatalogService.refreshAll('antigravity');
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });

    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));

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
      butlerEntryRepo: new ButlerEntryRepo(
        container.db,
        new ButlerConfirmationRepo(container.db),
      ),
      getActiveSink: () => container.butlerOrchestrator.getActiveMcpSink(),
      getDispatchModel: () => container.butlerOrchestrator.getStateSnapshot().dispatchModel ?? null,
      watchService: container.butlerWatchService,
    });

    return { container, handler, events, codex, agy };
  }

  it('inlines exact MCP tool signatures and async-callback rules in the Butler system prompt', () => {
    const prompt = buildButlerSystemPrompt([{ id: 'm1', content: '优先中文', source: 'user', createdAt: 1, updatedAt: 1 }]);
    expect(prompt).toContain('无需 read_file');
    expect(prompt).toContain('`izzy_query`');
    expect(prompt).toContain('`izzy_execute`: `{ action, payload }`');
    expect(prompt).toContain('`butler_confirm`');
    expect(prompt).toContain('`butler_memory`');
    expect(prompt).toContain('统一传 `id`');
    expect(prompt).toContain('自动订阅其结束状态');
    expect(prompt).toContain('始终异步派发');
    expect(prompt).toContain('插话与连发处理');
    expect(prompt).toContain('butler_history');
    expect(prompt).toContain('butler_history_detail');
  });

  it('rejects flat izzy_execute args and wrong izzy_query keys with actionable errors', async () => {
    const { container, handler } = await setup();

    await expect(
      handler.executeTool('izzy_execute', {
        action: 'create_workspace',
        title: 'Should not exist',
      }),
    ).rejects.toThrow(/payload/);
    expect(container.workspaceRepo.listAll()).toHaveLength(0);

    await expect(
      handler.executeTool('izzy_query', {
        scope: 'session_detail',
        sessionId: 'ses_fake',
      }),
    ).rejects.toThrow(/use "id"/);
  });

  it('picks a matching model for explicit provider and rejects cross-provider modelId mismatch', async () => {
    const { container, handler } = await setup();

    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: 'Provider test', provider: 'antigravity' },
    })) as { id: string; primarySessionId: string };
    const wsSession = container.sessionRepo.findById(ws.primarySessionId);
    expect(wsSession?.provider).toBe('antigravity');
    expect(wsSession?.modelId).toBe('gemini-2.5-pro');

    const ses = (await handler.executeTool('izzy_execute', {
      action: 'create_session',
      payload: { workspaceId: ws.id, message: 'hi', provider: 'antigravity' },
    })) as { sessionId: string };
    expect(container.sessionRepo.findById(ses.sessionId)?.modelId).toBe('gemini-2.5-pro');

    await expect(
      handler.executeTool('izzy_execute', {
        action: 'create_workspace',
        payload: { title: 'Bad pair', provider: 'antigravity', modelId: 'gpt-6.3-astra' },
      }),
    ).rejects.toThrow(/does not belong to provider "antigravity"/);
  });

  it('returns sessions for explicit archived workspaceId and forces send_to_session async even if wait mode is passed', async () => {
    const { container, handler } = await setup({
      agyOnTurn: (_h, input, _s, push) => {
        if (input.text.includes('boom')) {
          push({ type: 'turn_failed', code: 'BAD_MODEL', message: 'Unknown model ID: bad-x' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'ok1', delta: 'ok' });
        push({ type: 'turn_completed' });
      },
    });

    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: 'Error diag ws', provider: 'antigravity' },
    })) as { id: string; primarySessionId: string };

    const sendRes = (await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: ws.primarySessionId, message: 'boom', mode: 'wait' },
    })) as { delivery: string; note?: string };
    expect(sendRes.delivery).toBe('started');
    expect(sendRes.note).toContain('asynchronously');

    await container.orchestrator.waitForIdle(ws.primarySessionId);
    const detail = (await handler.executeTool('izzy_query', {
      scope: 'session_detail',
      id: ws.primarySessionId,
    })) as { turns: Array<{ status: string; errorMessage?: string }> };
    expect(detail.turns[0]?.status).toBe('failed');
    expect(detail.turns[0]?.errorMessage).toContain('Unknown model ID: bad-x');

    // Archive workspace and confirm explicit workspaceId still lists its sessions.
    container.workspaceRepo.updateWorktreeMeta(ws.id, {
      status: 'archived',
      archivedAt: Date.now(),
    });
    const listed = (await handler.executeTool('izzy_query', {
      scope: 'sessions',
      workspaceId: ws.id,
    })) as { sessions: Array<{ id: string }> };
    expect(listed.sessions.map((s) => s.id)).toContain(ws.primarySessionId);
  });

  it('auto-subscribes async sessions, queues callback if Butler is busy, and skips interrupted turns', async () => {
    let releaseSlowTurn!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlowTurn = r;
    });
    const callbackPrompts: string[] = [];

    const { container, handler, events } = await setup({
      agyOnTurn: async (handle, input, signal, push) => {
        if (handle.accessMode === 'mcp-only') {
          if (input.text.includes('<delegated_task_completed>')) {
            callbackPrompts.push(input.text);
            push({ type: 'assistant_delta', itemId: 'cb1', delta: '后台排查已完成。' });
            push({ type: 'turn_completed' });
            return;
          }
          await slowGate;
          push({ type: 'assistant_delta', itemId: 'b1', delta: '前台回复完成。' });
          push({ type: 'turn_completed' });
          return;
        }
        if (input.text.includes('interrupt-me')) {
          await new Promise<void>((resolve) => {
            if (signal.aborted) return resolve();
            signal.addEventListener('abort', () => resolve(), { once: true });
          });
          push({ type: 'turn_interrupted' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'w1', delta: '消息排查结果：全部已对齐。' });
        push({ type: 'turn_completed' });
      },
    });

    // Keep Butler busy while delegated session completes.
    await container.butlerOrchestrator.sendMessage('先处理前台问题');
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: {
        title: '异步排查',
        provider: 'antigravity',
        initialPrompt: '请查同步消息',
      },
    })) as { id: string; primarySessionId: string };

    await container.orchestrator.waitForIdle(ws.primarySessionId);
    expect(callbackPrompts).toHaveLength(0);

    // Release Butler -> queued completion notice drains automatically.
    releaseSlowTurn();
    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();

    expect(callbackPrompts[0]).toContain('消息排查结果：全部已对齐。');
    expect(callbackPrompts[0]).toContain(ws.primarySessionId);
    const createdEvents = events.filter(
      (e) => e.type === 'butler_entry_created' && e.entry.role === 'assistant',
    );
    const callbackEntry = createdEvents.at(-1);
    expect(callbackEntry?.type === 'butler_entry_created' && callbackEntry.entry.role === 'assistant'
      ? callbackEntry.entry.entityRefs.some((r) => r.kind === 'session' && r.id === ws.primarySessionId)
      : false).toBe(true);

    // Direct async send that gets interrupted must silently disarm without waking Butler.
    const intWs = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: intWs.session.id, message: 'interrupt-me', mode: 'async' },
    });
    await container.orchestrator.interruptSession(intWs.session.id);
    await new Promise((r) => setTimeout(r, 40));
    expect(callbackPrompts).toHaveLength(1);
  });

  it('waits for queued async send to finish its queued turn instead of firing on the in-flight turn', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const callbackPrompts: string[] = [];

    const { container, handler } = await setup({
      agyOnTurn: async (handle, input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          callbackPrompts.push(input.text);
          push({ type: 'assistant_delta', itemId: 'cbq', delta: '排队任务已汇报。' });
          push({ type: 'turn_completed' });
          return;
        }
        if (input.text.includes('first-turn')) {
          await firstGate;
          push({ type: 'assistant_delta', itemId: 'ft1', delta: '第一轮完成' });
          push({ type: 'turn_completed' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'qt1', delta: '排队轮次最终结果' });
        push({ type: 'turn_completed' });
      },
    });

    const ws = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    await container.orchestrator.sendTurn(ws.session.id, {
      text: 'first-turn',
      attachmentIds: [],
    });
    const sendRes = (await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: ws.session.id, message: 'queued-turn', mode: 'async' },
    })) as { delivery: string };
    expect(sendRes.delivery).toBe('queued');

    releaseFirst();
    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[0]).toContain('排队轮次最终结果');
    expect(callbackPrompts[0]).not.toContain('第一轮完成');
  });

  it('watches delegated workflow runs across waiting_input -> completed without duplicates and disarms on pause', async () => {
    const callbackPrompts: string[] = [];
    const { container, handler } = await setup({
      agyOnTurn: (_h, input, _s, push) => {
        if (input.text.includes('<delegated_task_completed>')) {
          callbackPrompts.push(input.text);
        }
        push({ type: 'assistant_delta', itemId: 'm1', delta: 'ok' });
        push({ type: 'turn_completed' });
      },
    });

    const ws = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n1',
          kind: 'agent', title: '人工确认节点',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high',
          sop: '检查并等待确认。',
        },
      ],
      edges: [],
    };
    const tpl = container.workflowTemplateService.createTemplate({
      name: '回归流程',
      description: '',
      graph,
    });
    const run = (await handler.executeTool('izzy_execute', {
      action: 'create_workflow_run',
      payload: { workspaceId: ws.workspace.id, templateId: tpl.id, name: '回归 #1', mode: 'start' },
    })) as { id: string };

    const stored = container.workflowRunRepo.findById(run.id)!;
    // Emit waiting_input twice -> only one notification.
    const waiting = {
      ...stored,
      status: 'waiting_input' as const,
      pendingQuestionPrompt: '是否继续发版？',
      updatedAt: Date.now(),
    };
    container.eventBus.publish({ type: 'workflow_run_upserted', run: waiting });
    container.eventBus.publish({ type: 'workflow_run_upserted', run: waiting });
    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[0]).toContain('等待输入/确认');
    expect(callbackPrompts[0]).toContain('是否继续发版？');

    // Resume back to running, then complete -> second notification fires.
    container.eventBus.publish({
      type: 'workflow_run_upserted',
      run: { ...stored, status: 'running', pendingQuestionPrompt: null, updatedAt: Date.now() },
    });
    container.eventBus.publish({
      type: 'workflow_run_upserted',
      run: { ...stored, status: 'completed', pendingQuestionPrompt: null, updatedAt: Date.now() },
    });
    await waitFor(() => callbackPrompts.length === 2);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[1]).toContain('已完成');

    // Pause unregisters workflow watch.
    const run2 = (await handler.executeTool('izzy_execute', {
      action: 'create_workflow_run',
      payload: { workspaceId: ws.workspace.id, templateId: tpl.id, name: '回归 #2', mode: 'start' },
    })) as { id: string };
    await handler.executeTool('izzy_execute', {
      action: 'pause_workflow_run',
      payload: { runId: run2.id },
    });
    const stored2 = container.workflowRunRepo.findById(run2.id)!;
    container.eventBus.publish({
      type: 'workflow_run_upserted',
      run: { ...stored2, status: 'completed', updatedAt: Date.now() },
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(callbackPrompts).toHaveLength(2);
  });

  it('drains queued user messages ahead of delegated completion callbacks', async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlow = r;
    });
    const butlerPrompts: string[] = [];

    const { container, handler } = await setup({
      agyOnTurn: async (handle, input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          butlerPrompts.push(input.text);
          if (input.text.includes('前台首轮')) {
            await slowGate;
          }
          push({ type: 'assistant_delta', itemId: `b_${butlerPrompts.length}`, delta: '收到' });
          push({ type: 'turn_completed' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'w_done', delta: '后台已完成' });
        push({ type: 'turn_completed' });
      },
    });

    await container.butlerOrchestrator.sendMessage('前台首轮');
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: {
        title: '后台任务',
        provider: 'antigravity',
        initialPrompt: '执行后台排查',
      },
    })) as { id: string; primarySessionId: string };
    await container.orchestrator.waitForIdle(ws.primarySessionId);

    const queued = await container.butlerOrchestrator.sendMessage('用户插队消息');
    expect(queued.delivery).toBe('queued');

    releaseSlow();
    await waitFor(() => butlerPrompts.length === 3);
    await container.butlerOrchestrator.waitForIdle();

    expect(butlerPrompts[1]).toContain('用户插队消息');
    expect(butlerPrompts[2]).toContain('<delegated_task_completed>');
  });

  it('delivers 8500-char replies untruncated and supports charOffset pagination beyond 16000 chars', async () => {
    const callbackPrompts: string[] = [];
    const reply8500 = '中'.repeat(8_490) + 'TAIL_8500!';
    const reply17500 = '报'.repeat(16_000) + '尾'.repeat(1_490) + 'TAIL_17500';

    const { container, handler } = await setup({
      agyOnTurn: async (handle, input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          callbackPrompts.push(input.text);
          push({ type: 'assistant_delta', itemId: `cb_${callbackPrompts.length}`, delta: '已收到' });
          push({ type: 'turn_completed' });
          return;
        }
        if (input.text.includes('make-8500')) {
          push({ type: 'assistant_delta', itemId: 'r1', delta: reply8500 });
          push({ type: 'turn_completed' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'r2', delta: reply17500 });
        push({ type: 'turn_completed' });
      },
    });

    const ws1 = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '8.5k 报告', provider: 'antigravity', initialPrompt: 'make-8500' },
    })) as { primarySessionId: string };
    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[0]).toContain('TAIL_8500!');
    expect(callbackPrompts[0]).not.toContain('已截断');

    const ws2 = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '17.5k 报告', provider: 'antigravity', initialPrompt: 'make-17500' },
    })) as { primarySessionId: string };
    await waitFor(() => callbackPrompts.length === 2);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[1]).toContain('已截断');
    expect(callbackPrompts[1]).toContain('charOffset: 16000');

    const tailRes = (await handler.executeTool('izzy_query', {
      scope: 'session_detail',
      id: ws2.primarySessionId,
      filter: { tailTurns: 1, charOffset: 16000, maxCharsPerTurn: 16000 },
    })) as {
      turns: Array<{
        assistantText: string;
        charOffset?: number;
        truncated: boolean;
        totalChars: number;
      }>;
    };
    const tailTurn = tailRes.turns[0]!;
    expect(tailTurn.totalChars).toBe(17_500);
    expect(tailTurn.charOffset).toBe(16_000);
    expect(tailTurn.truncated).toBe(false);
    expect(tailTurn.assistantText).toHaveLength(1_500);
    expect(tailTurn.assistantText.endsWith('TAIL_17500')).toBe(true);
    expect(ws1.primarySessionId).not.toBe(ws2.primarySessionId);
  });

  it('includes in-flight watched sessions and workflows in handoff on rollover and clears them after settlement', async () => {
    let releaseWork!: () => void;
    const workGate = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });
    const codexPrompts: string[] = [];

    const { container, handler } = await setup({
      agyOnTurn: async (handle, _input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          push({ type: 'assistant_delta', itemId: 'a1', delta: '已派出异步排查' });
          push({ type: 'turn_completed' });
          return;
        }
        await workGate;
        push({ type: 'assistant_delta', itemId: 'w1', delta: '排查完成' });
        push({ type: 'turn_completed' });
      },
      codexOnTurn: async (_handle, input, _s, push) => {
        codexPrompts.push(input.text);
        push({ type: 'assistant_delta', itemId: `c_${codexPrompts.length}`, delta: '已接手' });
        push({ type: 'turn_completed' });
      },
    });

    await container.butlerOrchestrator.sendMessage('先开个排查任务');
    await container.butlerOrchestrator.waitForIdle();

    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: {
        title: '异步核查工作区',
        provider: 'antigravity',
        initialPrompt: '慢慢查',
      },
    })) as { id: string; primarySessionId: string };
    const wfRunId = 'wfr_watch_test';
    container.butlerWatchService.watch([
      { kind: 'workflow_run', runId: wfRunId, workspaceId: ws.id, name: '夜间回归流程' },
    ]);

    // Switch provider while both session and workflow run are still watched.
    container.butlerOrchestrator.updateModel({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });
    await container.butlerOrchestrator.sendMessage('切换模型后状态如何？');
    await container.butlerOrchestrator.waitForIdle();

    expect(codexPrompts[0]).toContain('### 进行中的异步任务（完成后会自动回流）');
    expect(codexPrompts[0]).toContain(`sessionId=${ws.primarySessionId}`);
    expect(codexPrompts[0]).toContain(`runId=${wfRunId}`);
    expect(codexPrompts[0]).toContain('夜间回归流程');

    // Settle the watched session and unwatch the workflow, then verify fresh rollover omits active watches section.
    releaseWork();
    await container.orchestrator.waitForIdle(ws.primarySessionId);
    container.butlerWatchService.unwatchWorkflowRun(wfRunId);
    await container.butlerOrchestrator.waitForIdle();

    expect(container.butlerWatchService.listActiveWatches()).toHaveLength(0);
    const agyHandoffPrompts: string[] = [];
    const second = await setup({
      agyOnTurn: async (_h, input, _s, push) => {
        agyHandoffPrompts.push(input.text);
        push({ type: 'assistant_delta', itemId: 'ok', delta: 'ok' });
        push({ type: 'turn_completed' });
      },
    });
    second.container.butlerOrchestrator.updateModel({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });
    await second.container.butlerOrchestrator.sendMessage('第一句');
    await second.container.butlerOrchestrator.waitForIdle();
    second.container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    await second.container.butlerOrchestrator.sendMessage('第二句');
    await second.container.butlerOrchestrator.waitForIdle();
    expect(agyHandoffPrompts[0]).not.toContain('### 进行中的异步任务');
  });

  it('applies configured dispatchModel to create_workspace, create_session, and confirmations unless explicitly overridden', async () => {
    const { container, handler } = await setup();

    // Pin dispatchModel to antigravity / gemini-2.5-pro / medium while catalog models[0] is codex.
    const pinned = {
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'medium' as const,
    };
    container.butlerOrchestrator.updateDispatchModel(pinned);

    // 1. create_workspace without explicit model uses dispatchModel.
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: 'Dispatch workspace' },
    })) as { id: string; primarySessionId: string };
    const wsPrimary = container.sessionRepo.findById(ws.primarySessionId);
    expect(wsPrimary?.provider).toBe('antigravity');
    expect(wsPrimary?.modelId).toBe('gemini-2.5-pro');
    expect(wsPrimary?.thinkingLevel).toBe('medium');

    // 2. create_session overrides workspace primary (switch dispatchModel to codex / low).
    const codexPinned = {
      provider: 'codex' as const,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'low' as const,
    };
    container.butlerOrchestrator.updateDispatchModel(codexPinned);
    const dispatchedSes = (await handler.executeTool('izzy_execute', {
      action: 'create_session',
      payload: { workspaceId: ws.id, message: 'follow configured dispatch' },
    })) as { sessionId: string };
    const dispatchedRow = container.sessionRepo.findById(dispatchedSes.sessionId);
    expect(dispatchedRow?.provider).toBe('codex');
    expect(dispatchedRow?.modelId).toBe('gpt-6.3-astra');
    expect(dispatchedRow?.thinkingLevel).toBe('low');

    // 3. Explicit provider/modelId/thinkingLevel in chat overrides dispatchModel.
    const overriddenSes = (await handler.executeTool('izzy_execute', {
      action: 'create_session',
      payload: {
        workspaceId: ws.id,
        message: 'override explicitly',
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
      },
    })) as { sessionId: string };
    const overriddenRow = container.sessionRepo.findById(overriddenSes.sessionId);
    expect(overriddenRow?.provider).toBe('antigravity');
    expect(overriddenRow?.modelId).toBe('gemini-2.5-pro');
    expect(overriddenRow?.thinkingLevel).toBe('high');

    // 4. Confirmation card execution (via real HTTP route -> createButlerModule's wired executor) also honors dispatchModel.
    const seg = new ButlerSegmentRepo(container.db).create(
      { provider: 'antigravity', handoffFromSeq: 0 },
      Date.now(),
    );
    const confirmationRepo = new ButlerConfirmationRepo(container.db);
    const entryRepo = new ButlerEntryRepo(container.db, confirmationRepo);
    const entry = entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [],
      createdAt: Date.now(),
    });
    const card = confirmationRepo.insert({
      entryId: entry.id,
      title: '创建测试会话',
      summary: '按默认派发模型执行',
      confirmLabel: '确认执行',
      cancelLabel: '先不处理',
      actions: [
        {
          action: 'create_session',
          payload: { workspaceId: ws.id, message: 'from confirmation card' },
        },
      ],
    });
    const resolveRes = await container.app.request(`/api/butler/confirmations/${card.id}/resolve`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer watch-tok',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ decision: 'confirmed' }),
    });
    expect(resolveRes.status).toBe(200);
    const resolved = (await resolveRes.json()) as {
      confirmation: { status: string };
      followUpEntry?: { role: string; entityRefs?: Array<{ kind: string; id: string }> };
    };
    expect(resolved.confirmation.status).toBe('confirmed');
    const confirmedSesRef =
      resolved.followUpEntry?.role === 'assistant'
        ? resolved.followUpEntry.entityRefs?.find((r) => r.kind === 'session')
        : undefined;
    expect(confirmedSesRef).toBeDefined();
    const confirmedRow = container.sessionRepo.findById(confirmedSesRef!.id);
    expect(confirmedRow?.provider).toBe('codex');
    expect(confirmedRow?.modelId).toBe('gpt-6.3-astra');
    expect(confirmedRow?.thinkingLevel).toBe('low');

    // 5. Clearing dispatchModel back to null restores workspace primary inheritance.
    container.butlerOrchestrator.updateDispatchModel(null);
    const inheritedSes = (await handler.executeTool('izzy_execute', {
      action: 'create_session',
      payload: { workspaceId: ws.id, message: 'inherit primary again' },
    })) as { sessionId: string };
    const inheritedRow = container.sessionRepo.findById(inheritedSes.sessionId);
    expect(inheritedRow?.provider).toBe('antigravity');
    expect(inheritedRow?.modelId).toBe('gemini-2.5-pro');
    expect(inheritedRow?.thinkingLevel).toBe('medium');
  });

  it('persists butler_watches across restart, wakes on user_input_updated, preserves async continuation, inherits nested workflows, and prevents duplicate workflow_node watches', async () => {
    const { container, handler } = await setup();

    // Create a workspace and session
    const ws = (await handler.executeTool('izzy_execute', {
      action: 'create_workspace',
      payload: { title: '持久关注工作区', initialPrompt: '准备' },
    })) as { id: string; primarySessionId: string };
    await container.orchestrator.waitForIdle(ws.primarySessionId);

    // 1. watch_target (delegate + guidance), query scope="watches", overview activeWatches, unwatch_target
    const watchRes = (await handler.executeTool('izzy_execute', {
      action: 'watch_target',
      payload: {
        kind: 'session',
        id: ws.primarySessionId,
        mode: 'delegate',
        guidance: '常规选项直接代答，删库请先问我',
      },
    })) as { watched: boolean; mode: string; guidance: string };
    expect(watchRes.watched).toBe(true);
    expect(watchRes.mode).toBe('delegate');

    const listed = (await handler.executeTool('izzy_query', { scope: 'watches' })) as {
      watches: Array<{ kind: string; id: string; mode: string; guidance?: string }>;
    };
    expect(listed.watches).toHaveLength(1);
    expect(listed.watches[0]).toMatchObject({
      kind: 'session',
      id: ws.primarySessionId,
      mode: 'delegate',
      guidance: '常规选项直接代答，删库请先问我',
    });

    const ov = (await handler.executeTool('izzy_query', { scope: 'overview' })) as {
      activeWatches: Array<{ kind: string; id: string; mode: string }>;
    };
    expect(ov.activeWatches[0]).toMatchObject({
      kind: 'session',
      id: ws.primarySessionId,
      mode: 'delegate',
    });

    // Handoff capsule preserves mode and guidance
    const capsule = buildHandoffCapsule({
      memories: [],
      rollingSummary: '',
      recentEntries: [],
      pendingConfirmations: [],
      activeWatches: container.butlerWatchService.listActiveWatches(),
    });
    expect(capsule).toContain('### 进行中的异步任务（完成后会自动回流）');
    expect(capsule).toContain('mode=delegate');
    expect(capsule).toContain('常规选项直接代答，删库请先问我');

    // 2. Restart hydration & last_notified_key dedupe persistence on a workflow run
    const simpleGraph: WorkflowGraph = {
      nodes: [
        {
          id: 'n1',
          title: '人工评审',
          reentry: 'reuse',
          kind: 'agent',
          mode: 'manual',
          provider: 'antigravity',
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high',
          sop: 'review',
        },
      ],
      edges: [],
    };
    const parentRun = container.workflowRunRepo.insert({
      workspaceId: ws.id,
      templateId: null,
      seedSessionId: null,
      name: '父工作流',
      goal: 'goal',
      status: 'waiting_input',
      currentNodeId: 'n1',
      graph: simpleGraph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: { status: 'waiting_input', round: 1, summary: '等待拍板', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: '请确认继续',
      tabOpen: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    });
    const childRun = container.workflowRunRepo.insert({
      workspaceId: ws.id,
      templateId: null,
      seedSessionId: null,
      parentRunId: parentRun.id,
      parentNodeId: 'n1',
      depth: 1,
      name: '嵌套子工作流',
      goal: 'sub',
      status: 'running',
      currentNodeId: 'n1',
      graph: simpleGraph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: { status: 'running', round: 1, summary: '运行中', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    });

    const wfWatchRepo = new ButlerWatchRepo(container.db);
    const callbacks: string[] = [];
    const svc1 = new ButlerWatchService({
      eventBus: container.eventBus,
      isButlerRunning: () => false,
      triggerCallbackTurn: (prompt) => {
        callbacks.push(prompt);
      },
      watchRepo: wfWatchRepo,
      sessionRepo: container.sessionRepo,
      workflowRunRepo: container.workflowRunRepo,
      artifactRepo: container.artifactRepo,
    });
    svc1.watch([
      {
        kind: 'workflow_run',
        runId: parentRun.id,
        workspaceId: ws.id,
        name: parentRun.name,
        mode: 'delegate',
        guidance: '子流卡住按授权处理',
      },
    ]);
    // Emit parent waiting_input -> triggers once and persists last_notified_key
    container.eventBus.publish({ type: 'workflow_run_upserted', run: parentRun });
    await new Promise((r) => setImmediate(r));
    expect(callbacks).toHaveLength(1);
    expect(wfWatchRepo.find('workflow_run', parentRun.id)?.lastNotifiedKey).toBeTruthy();
    svc1.dispose();

    // Restarted service hydrates watch and deduplicates identical waiting_input state
    const callbacksAfterRestart: string[] = [];
    const svc2 = new ButlerWatchService({
      eventBus: container.eventBus,
      isButlerRunning: () => false,
      triggerCallbackTurn: (prompt) => {
        callbacksAfterRestart.push(prompt);
      },
      watchRepo: wfWatchRepo,
      sessionRepo: container.sessionRepo,
      workflowRunRepo: container.workflowRunRepo,
      artifactRepo: container.artifactRepo,
    });
    container.eventBus.publish({ type: 'workflow_run_upserted', run: parentRun });
    await new Promise((r) => setImmediate(r));
    expect(callbacksAfterRestart).toHaveLength(0);

    // Nested child workflow waiting_input inherits parent watch mode & guidance; child completed keeps parent watch
    container.eventBus.publish({
      type: 'workflow_run_upserted',
      run: { ...childRun, status: 'waiting_input', pendingQuestionPrompt: '子流需确认' },
    });
    await new Promise((r) => setImmediate(r));
    expect(callbacksAfterRestart).toHaveLength(1);
    expect(callbacksAfterRestart[0]).toContain('parentWatchRunId=' + parentRun.id);
    expect(callbacksAfterRestart[0]).toContain('子流卡住按授权处理');
    expect(callbacksAfterRestart[0]).toContain('mode=delegate');

    container.eventBus.publish({
      type: 'workflow_run_upserted',
      run: { ...childRun, status: 'completed', pendingQuestionPrompt: null, completedAt: Date.now() },
    });
    await new Promise((r) => setImmediate(r));
    expect(callbacksAfterRestart).toHaveLength(1);
    expect(svc2.listActiveWatches().some((w) => w.kind === 'workflow_run' && w.id === parentRun.id)).toBe(true);

    // 3. Ordinary session user_input_updated wakeup & async continuation preserves watch
    const sesWatchCallbacks: string[] = [];
    let pendingForSes: {
      requestId: string;
      sessionId: string;
      turnId: string;
      provider: 'antigravity';
      origin: 'codex_async_questions';
      questions: Array<{
        id: string;
        question: string;
        kind: 'single_select';
        required: boolean;
        allowCustomInput: boolean;
        options: Array<{ id: string; label: string }>;
      }>;
      createdAt: number;
    } | null = {
      requestId: 'req_async_1',
      sessionId: ws.primarySessionId,
      turnId: 'trn_async_1',
      provider: 'antigravity',
      origin: 'codex_async_questions',
      questions: [
        {
          id: 'q1',
          question: '选哪个方案？',
          kind: 'single_select',
          required: true,
          allowCustomInput: false,
          options: [{ id: 'a', label: 'A' }],
        },
      ],
      createdAt: Date.now(),
    };
    const svc3 = new ButlerWatchService({
      eventBus: container.eventBus,
      isButlerRunning: () => false,
      triggerCallbackTurn: (prompt) => {
        sesWatchCallbacks.push(prompt);
      },
      watchRepo: wfWatchRepo,
      sessionRepo: container.sessionRepo,
      workflowRunRepo: container.workflowRunRepo,
      artifactRepo: container.artifactRepo,
      getPendingUserInput: (sid) => (sid === ws.primarySessionId ? pendingForSes : null),
    });
    svc3.watch([
      {
        kind: 'session',
        sessionId: ws.primarySessionId,
        workspaceId: ws.id,
        title: '异步提问会话',
        turnId: 'trn_async_1',
        mode: 'notify',
      },
    ]);
    container.eventBus.publish({
      type: 'user_input_updated',
      sessionId: ws.primarySessionId,
      pending: pendingForSes,
    });
    // Duplicate same requestId is ignored
    container.eventBus.publish({
      type: 'user_input_updated',
      sessionId: ws.primarySessionId,
      pending: pendingForSes,
    });
    await new Promise((r) => setImmediate(r));
    expect(sesWatchCallbacks).toHaveLength(1);
    expect(sesWatchCallbacks[0]).toContain('req_async_1');
    expect(sesWatchCallbacks[0]).toContain('mode=notify');

    // Settling the turn while pending user input exists preserves the watch and clears turnId
    svc3.onSessionTurnSettled({
      workspaceId: ws.id,
      sessionId: ws.primarySessionId,
      turnId: 'trn_async_1',
      finalStatus: 'completed',
      replySummary: '请回答问题',
      artifactIds: [],
    });
    expect(wfWatchRepo.find('session', ws.primarySessionId)).not.toBeNull();
    expect(wfWatchRepo.find('session', ws.primarySessionId)?.turnId).toBeUndefined();

    // Once user input clears and continuation turn settles, watch finishes and cleans up
    pendingForSes = null;
    svc3.onSessionTurnSettled({
      workspaceId: ws.id,
      sessionId: ws.primarySessionId,
      turnId: 'trn_async_2',
      finalStatus: 'completed',
      replySummary: '已继续完成',
      artifactIds: [],
    });
    await new Promise((r) => setImmediate(r));
    expect(wfWatchRepo.find('session', ws.primarySessionId)).toBeNull();
    expect(sesWatchCallbacks).toHaveLength(2);
    expect(sesWatchCallbacks[1]).toContain('已继续完成');

    // 4. Duplicate watch prevention for workflow_node session covered by parent watch
    const nowTs = Date.now();
    const nodeSes = container.sessionRepo.insert({
      id: 'ses_wf_node_dup',
      workspaceId: ws.id,
      kind: 'workflow_node',
      title: '节点会话',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      workflowNodeRunId: `${childRun.id}:n1`,
      status: 'idle',
      turnCount: 0,
      openedAt: nowTs,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
    container.butlerWatchService.watch([
      { kind: 'workflow_run', runId: parentRun.id, workspaceId: ws.id, name: parentRun.name, mode: 'delegate' },
    ]);
    const nodeWatchRes = (await handler.executeTool('izzy_execute', {
      action: 'watch_target',
      payload: { kind: 'session', id: nodeSes.id, mode: 'notify' },
    })) as { alreadyCoveredByWorkflowRunId?: string };
    expect(nodeWatchRes.alreadyCoveredByWorkflowRunId).toBe(parentRun.id);
    expect(container.butlerWatchService.listActiveWatches().some((w) => w.kind === 'session' && w.id === nodeSes.id)).toBe(false);

    // send_to_session against a workflow_node session covered by parent workflow watch must not add duplicate session watch
    await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: nodeSes.id, message: '补充上下文' },
    });
    await container.orchestrator.waitForIdle(nodeSes.id);
    expect(container.butlerWatchService.listActiveWatches().some((w) => w.kind === 'session' && w.id === nodeSes.id)).toBe(false);

    await handler.executeTool('izzy_execute', {
      action: 'unwatch_target',
      payload: { kind: 'workflow_run', id: parentRun.id },
    });
    expect(container.butlerWatchService.listActiveWatches().some((w) => w.id === parentRun.id)).toBe(false);

    svc2.dispose();
    svc3.dispose();
  });

  it('avoids spurious waiting_input callback when resolving async user input on a watched workflow node', async () => {
    let releaseContinuation!: () => void;
    const continuationGate = new Promise<void>((resolve) => {
      releaseContinuation = resolve;
    });
    let continuationStarted!: () => void;
    const waitContinuationStarted = new Promise<void>((resolve) => {
      continuationStarted = resolve;
    });
    const callbackPrompts: string[] = [];
    const workflowUpserts: Array<{ status: string; pendingQuestionPrompt: string | null }> = [];
    let nodeTurnSeq = 0;

    const { container, handler, events } = await setup({
      agyOnTurn: async (handle, input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          if (input.text.includes('<delegated_task_completed>')) {
            callbackPrompts.push(input.text);
          }
          push({ type: 'assistant_delta', itemId: `b_${callbackPrompts.length}`, delta: 'ok' });
          push({ type: 'turn_completed' });
          return;
        }
        nodeTurnSeq += 1;
        if (nodeTurnSeq === 1) {
          push({ type: 'assistant_delta', itemId: 'wf_a1', delta: '请确认下一步。' });
          push({
            type: 'async_user_input_suggested',
            requestId: 'async_wf_1',
            questions: [
              {
                id: 'next',
                question: '选择执行路径？',
                kind: 'single_select',
                required: true,
                allowCustomInput: false,
                options: [{ id: 'opt_a', label: '继续执行' }],
              },
            ],
          });
          push({ type: 'turn_completed' });
          return;
        }
        continuationStarted();
        await continuationGate;
        push({ type: 'assistant_delta', itemId: 'wf_a2', delta: `续跑完成:${input.text}` });
        push({ type: 'turn_completed' });
      },
    });

    container.eventBus.subscribe((e) => {
      if (e.type === 'workflow_run_upserted') {
        workflowUpserts.push({
          status: e.run.status,
          pendingQuestionPrompt: e.run.pendingQuestionPrompt,
        });
      }
    });

    const ws = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    const tpl = container.workflowTemplateService.createTemplate({
      name: '异步提问工作流',
      description: '',
      graph: {
        nodes: [
          {
            id: 'n1',
            kind: 'agent',
            title: '确认节点',
            mode: 'auto',
            reentry: 'reuse',
            provider: 'antigravity',
            modelId: 'gemini-2.5-pro',
            thinkingLevel: 'high',
            sop: '等待用户选择。',
          },
        ],
        edges: [],
      },
    });
    const run = (await handler.executeTool('izzy_execute', {
      action: 'create_workflow_run',
      payload: { workspaceId: ws.workspace.id, templateId: tpl.id, name: '异步流 #1', mode: 'draft' },
    })) as { id: string };
    await handler.executeTool('izzy_execute', {
      action: 'watch_target',
      payload: {
        kind: 'workflow_run',
        id: run.id,
        mode: 'delegate',
        guidance: '常规选项直接放行',
      },
    });
    await handler.executeTool('izzy_execute', {
      action: 'start_workflow_run',
      payload: { runId: run.id },
    });

    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[0]).toContain('async_wf_1');
    expect(callbackPrompts[0]).toContain('选择执行路径？');

    const storedRun = container.workflowRunRepo.findById(run.id)!;
    const nodeSessionId = storedRun.nodeStates.n1!.sessionIds.at(-1)!;
    expect(container.orchestrator.listPendingUserInputs()[nodeSessionId]?.requestId).toBe('async_wf_1');

    workflowUpserts.length = 0;
    await handler.executeTool('izzy_execute', {
      action: 'respond_user_input',
      payload: {
        sessionId: nodeSessionId,
        requestId: 'async_wf_1',
        action: 'submit',
        answers: { next: { selectedOptionIds: ['opt_a'], customText: '' } },
      },
    });
    await waitContinuationStarted;
    await new Promise((r) => setTimeout(r, 40));

    expect(
      workflowUpserts.some((u) => u.status === 'waiting_input' && u.pendingQuestionPrompt === null),
    ).toBe(false);
    expect(callbackPrompts).toHaveLength(1);
    expect(events.some((e) => e.type === 'user_input_updated' && e.pending === null)).toBe(true);

    releaseContinuation();
    await waitFor(() => callbackPrompts.length === 2);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[1]).toContain('未交接已停止');
    const nodeTurns = container.turnRepo.listBySessionCursor(nodeSessionId, undefined, 10).turns;
    expect(
      nodeTurns
        .at(-1)
        ?.items.some((i) => i.type === 'assistant_text' && i.text.includes('续跑完成')),
    ).toBe(true);
  });

  it('evicts stale pendingNotices on running, user_input cleared, unwatch, deletion, and workspace deletion', async () => {
    const { container } = await setup();
    const ws = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    const run = container.workflowRunRepo.insert({
      workspaceId: ws.workspace.id,
      templateId: null,
      seedSessionId: null,
      name: '清理测试流',
      goal: 'evict',
      status: 'running',
      currentNodeId: 'n1',
      graph: {
        nodes: [
          {
            id: 'n1',
            kind: 'agent',
            title: '节点',
            mode: 'manual',
            reentry: 'reuse',
            provider: 'antigravity',
            modelId: 'gemini-2.5-pro',
            thinkingLevel: 'high',
            sop: 'test',
          },
        ],
        edges: [],
      },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      completedAt: null,
    });

    let butlerRunning = true;
    const callbacks: string[] = [];
    const svc = new ButlerWatchService({
      eventBus: container.eventBus,
      isButlerRunning: () => butlerRunning,
      triggerCallbackTurn: (prompt) => {
        callbacks.push(prompt);
      },
      watchRepo: new ButlerWatchRepo(container.db),
      sessionRepo: container.sessionRepo,
      workflowRunRepo: container.workflowRunRepo,
      artifactRepo: container.artifactRepo,
    });

    try {
      // 1. workflow_run waiting_input -> running evicts queued workflow notice
      svc.watch([{ kind: 'workflow_run', runId: run.id, workspaceId: ws.workspace.id, name: run.name, mode: 'notify' }]);
      container.eventBus.publish({
        type: 'workflow_run_upserted',
        run: { ...run, status: 'waiting_input', pendingQuestionPrompt: '需要确认' },
      });
      container.eventBus.publish({
        type: 'workflow_run_upserted',
        run: { ...run, status: 'running', pendingQuestionPrompt: null },
      });
      butlerRunning = false;
      svc.onButlerIdle();
      await new Promise((r) => setImmediate(r));
      expect(callbacks).toHaveLength(0);

      // 2. session user_input_updated(pending) -> user_input_updated(null) evicts queued notice
      butlerRunning = true;
      svc.watch([
        {
          kind: 'session',
          sessionId: ws.session.id,
          workspaceId: ws.workspace.id,
          title: ws.session.title,
          mode: 'notify',
        },
      ]);
      container.eventBus.publish({
        type: 'user_input_updated',
        sessionId: ws.session.id,
        pending: {
          requestId: 'req_evict_1',
          sessionId: ws.session.id,
          turnId: 'trn_1',
          provider: 'antigravity',
          origin: 'codex_async_questions',
          questions: [],
          createdAt: Date.now(),
        },
      });
      container.eventBus.publish({
        type: 'user_input_updated',
        sessionId: ws.session.id,
        pending: null,
      });
      butlerRunning = false;
      svc.onButlerIdle();
      await new Promise((r) => setImmediate(r));
      expect(callbacks).toHaveLength(0);

      // 3. unwatch / workflow_run_deleted / workspace_deleted evict queued notices
      for (const triggerEviction of [
        () => svc.unwatch('workflow_run', run.id),
        () =>
          container.eventBus.publish({
            type: 'workflow_run_deleted',
            runId: run.id,
            workspaceId: ws.workspace.id,
          }),
        () => container.eventBus.publish({ type: 'workspace_deleted', workspaceId: ws.workspace.id }),
      ]) {
        butlerRunning = true;
        svc.watch([{ kind: 'workflow_run', runId: run.id, workspaceId: ws.workspace.id, name: run.name, mode: 'notify' }]);
        container.eventBus.publish({
          type: 'workflow_run_upserted',
          run: { ...run, status: 'waiting_input', pendingQuestionPrompt: `待清理-${Math.random()}` },
        });
        triggerEviction();
        butlerRunning = false;
        svc.onButlerIdle();
        await new Promise((r) => setImmediate(r));
        expect(callbacks).toHaveLength(0);
      }
    } finally {
      svc.dispose();
    }
  });

  it('preserves skipTurnId on watch upgrade, deduplicates covered workflow_node settles, and clears guidance when downgraded to notify', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const callbackPrompts: string[] = [];

    const { container, handler } = await setup({
      agyOnTurn: async (handle, input, _s, push) => {
        if (handle.accessMode === 'mcp-only') {
          if (input.text.includes('<delegated_task_completed>')) {
            callbackPrompts.push(input.text);
          }
          push({ type: 'assistant_delta', itemId: `cb_${callbackPrompts.length}`, delta: 'ok' });
          push({ type: 'turn_completed' });
          return;
        }
        if (input.text.includes('old-turn')) {
          await firstGate;
          push({ type: 'assistant_delta', itemId: 'old_t', delta: '旧轮次结果' });
          push({ type: 'turn_completed' });
          return;
        }
        push({ type: 'assistant_delta', itemId: 'new_t', delta: '排队轮次升级结果' });
        push({ type: 'turn_completed' });
      },
    });

    const watchRepo = new ButlerWatchRepo(container.db);
    const ws = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });

    // 1. Queued send_to_session + watch_target(delegate) preserves skipTurnId
    await container.orchestrator.sendTurn(ws.session.id, { text: 'old-turn', attachmentIds: [] });
    await handler.executeTool('izzy_execute', {
      action: 'send_to_session',
      payload: { targetSessionId: ws.session.id, message: 'queued-turn', mode: 'async' },
    });
    const beforeUpgrade = watchRepo.find('session', ws.session.id);
    expect(beforeUpgrade?.skipTurnId).toBeTruthy();

    await handler.executeTool('izzy_execute', {
      action: 'watch_target',
      payload: {
        kind: 'session',
        id: ws.session.id,
        mode: 'delegate',
        guidance: '按授权处理排队轮次',
      },
    });
    const afterUpgrade = watchRepo.find('session', ws.session.id);
    expect(afterUpgrade?.skipTurnId).toBe(beforeUpgrade?.skipTurnId);
    expect(afterUpgrade?.mode).toBe('delegate');
    expect(afterUpgrade?.guidance).toBe('按授权处理排队轮次');

    releaseFirst();
    await waitFor(() => callbackPrompts.length === 1);
    await container.butlerOrchestrator.waitForIdle();
    expect(callbackPrompts[0]).toContain('排队轮次升级结果');
    expect(callbackPrompts[0]).not.toContain('旧轮次结果');
    expect(callbackPrompts[0]).toContain('按授权处理排队轮次');

    // 2. Downgrading delegate -> notify clears guidance in DB, active snapshots, handoff capsule, and callback notice
    const notifyCallbacks: string[] = [];
    const downgradeSvc = new ButlerWatchService({
      eventBus: container.eventBus,
      isButlerRunning: () => false,
      triggerCallbackTurn: (prompt) => {
        notifyCallbacks.push(prompt);
      },
      watchRepo,
      sessionRepo: container.sessionRepo,
      workflowRunRepo: container.workflowRunRepo,
      artifactRepo: container.artifactRepo,
    });
    try {
      downgradeSvc.watch([
        {
          kind: 'session',
          sessionId: ws.session.id,
          workspaceId: ws.workspace.id,
          title: ws.session.title,
          mode: 'delegate',
          guidance: '旧授权原则',
        },
      ]);
      downgradeSvc.watch([
        {
          kind: 'session',
          sessionId: ws.session.id,
          workspaceId: ws.workspace.id,
          title: ws.session.title,
          mode: 'notify',
        },
      ]);
      expect(watchRepo.find('session', ws.session.id)?.guidance).toBeUndefined();
      const downgradedSnap = downgradeSvc.listActiveWatches().find((w) => w.id === ws.session.id);
      expect(downgradedSnap?.mode).toBe('notify');
      expect(downgradedSnap?.guidance).toBeUndefined();
      const capsule = buildHandoffCapsule({
        memories: [],
        rollingSummary: '',
        recentEntries: [],
        pendingConfirmations: [],
        activeWatches: downgradeSvc.listActiveWatches(),
      });
      expect(capsule).not.toContain('旧授权原则');

      downgradeSvc.onSessionTurnSettled({
        workspaceId: ws.workspace.id,
        sessionId: ws.session.id,
        turnId: 'trn_after_downgrade',
        finalStatus: 'completed',
        replySummary: '已降级完成',
        artifactIds: [],
      });
      await new Promise((r) => setImmediate(r));
      expect(notifyCallbacks).toHaveLength(1);
      expect(notifyCallbacks[0]).toContain('关注模式：notify');
      expect(notifyCallbacks[0]).not.toContain('用户授权原则');
      expect(notifyCallbacks[0]).not.toContain('旧授权原则');

      // 3. workflow_node session watched first, then workflow watched later -> redundant session watch is dropped without duplicate callback
      const run = container.workflowRunRepo.insert({
        workspaceId: ws.workspace.id,
        templateId: null,
        seedSessionId: null,
        name: '去重覆盖流',
        goal: 'dedupe',
        status: 'running',
        currentNodeId: 'n1',
        graph: {
          nodes: [
            {
              id: 'n1',
              kind: 'agent',
              title: '节点',
              mode: 'manual',
              reentry: 'reuse',
              provider: 'antigravity',
              modelId: 'gemini-2.5-pro',
              thinkingLevel: 'high',
              sop: 'test',
            },
          ],
          edges: [],
        },
        edgeTraversals: {},
        lastTraversedEdgeId: null,
        nodeStates: {
          n1: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: ['ses_wf_cov'] },
        },
        limitEdgeId: null,
        errorMessage: null,
        pendingQuestionPrompt: null,
        tabOpen: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        completedAt: null,
      });
      const nowTs = Date.now();
      container.sessionRepo.insert({
        id: 'ses_wf_cov',
        workspaceId: ws.workspace.id,
        kind: 'workflow_node',
        title: '被覆盖节点会话',
        provider: 'antigravity',
        providerLocked: true,
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
        workflowNodeRunId: `${run.id}:n1`,
        status: 'idle',
        turnCount: 0,
        openedAt: nowTs,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      downgradeSvc.watch([
        {
          kind: 'session',
          sessionId: 'ses_wf_cov',
          workspaceId: ws.workspace.id,
          title: '被覆盖节点会话',
          mode: 'notify',
        },
      ]);
      downgradeSvc.watch([
        {
          kind: 'workflow_run',
          runId: run.id,
          workspaceId: ws.workspace.id,
          name: run.name,
          mode: 'delegate',
        },
      ]);
      downgradeSvc.onSessionTurnSettled({
        workspaceId: ws.workspace.id,
        sessionId: 'ses_wf_cov',
        turnId: 'trn_cov_1',
        finalStatus: 'completed',
        replySummary: '节点完成',
        artifactIds: [],
      });
      await new Promise((r) => setImmediate(r));
      expect(watchRepo.find('session', 'ses_wf_cov')).toBeNull();
      expect(notifyCallbacks).toHaveLength(1);
    } finally {
      downgradeSvc.dispose();
    }
  });
});
