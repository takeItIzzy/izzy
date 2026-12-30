import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ButlerEntityRef, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { ButlerActionExecutor } from '../butler/butlerActionExecutor';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter, ProviderTurnInput } from '../providers/types';

function makeAuthHeaders(token = 'cf-tok') {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

function makeScriptedAdapter(
  onTurn?: (input: ProviderTurnInput, push: (evt: CanonicalProviderEvent) => void) => void,
) {
  const turnInputs: ProviderTurnInput[] = [];
  const adapter: ProviderAdapter = {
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
        providerSessionId: input.resumeProviderSessionId ?? 'ps_cf_1',
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_h, input) {
      turnInputs.push(input);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      if (onTurn) {
        onTurn(input, (e) => q.push(e));
      } else {
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: '收到。' });
        q.push({ type: 'turn_completed' });
      }
      q.finish();
      return q;
    },
    async interruptTurn() {},
    async closeSession() {},
  };
  return { adapter, turnInputs };
}

describe('Butler confirmation dual-path execution and conversational state sync', () => {
  const containers: DaemonContainer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) await c.close();
    await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
  });

  async function setup(onTurn?: Parameters<typeof makeScriptedAdapter>[0]) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-cf-'));
    tempDirs.push(dir);
    const agy = makeScriptedAdapter(onTurn);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'cf-tok' });
    const container = createDaemonContainer(config, {
      adapters: { antigravity: agy.adapter, codex: agy.adapter },
    });
    containers.push(container);
    await container.mcpBridge.start();
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });

    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));

    const first = await container.butlerOrchestrator.sendMessage('先帮我整理方案');
    await container.butlerOrchestrator.waitForIdle();

    return { container, events, agy, entryId: first.assistantEntry!.id };
  }

  it('rejects invalid proposed payloads before saving and supports button confirm + double-resolve 409', async () => {
    const { container, events, entryId } = await setup();
    const deps = (container.butlerOrchestrator as unknown as {
      deps: {
        confirmationRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['confirmationRepo'];
        entryRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['entryRepo'];
        segmentRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['segmentRepo'];
      };
    }).deps;
    const executor = new ButlerActionExecutor({
      confirmationRepo: deps.confirmationRepo,
      entryRepo: deps.entryRepo,
      segmentRepo: deps.segmentRepo,
      eventBus: container.eventBus,
      getActionDeps: () => ({
        workspaceRepo: container.workspaceRepo,
        sessionRepo: container.sessionRepo,
        workspaceService: container.workspaceService,
        worktreeService: container.worktreeService,
        orchestrator: container.orchestrator,
        taskService: container.taskService,
        workflowTemplateService: container.workflowTemplateService,
        workflowRunService: container.workflowRunService,
        modelCatalogService: container.modelCatalogService,
        mcpGuard: container.mcpBridge.callGuard,
      }),
      isButlerRunning: () => container.butlerOrchestrator.isRunning,
      triggerContinuationTurn: (c, inst) =>
        container.butlerOrchestrator.sendContinuationFromConfirmation(c, inst),
      getActiveSegmentId: () => container.butlerOrchestrator.getActiveSegmentId(),
      attachEntityRefsToActiveTurn: () => {},
    });

    expect(() =>
      executor.proposeConfirmation(entryId, {
        title: '坏提案',
        summary: '缺少 title',
        actions: [{ action: 'create_task', payload: {} }],
      }),
    ).toThrow(/Expected schema:/);
    expect(deps.confirmationRepo.countPending()).toBe(0);

    const proposed = executor.proposeConfirmation(entryId, {
      title: '创建回归任务',
      summary: '在看板新增任务',
      actions: [{ action: 'create_task', payload: { title: '回归验证' } }],
    });
    expect(deps.confirmationRepo.countPending()).toBe(1);

    const res = await container.app.request(
      `/api/butler/confirmations/${proposed.confirmationId}/resolve`,
      {
        method: 'POST',
        headers: makeAuthHeaders(),
        body: JSON.stringify({ decision: 'confirmed' }),
      },
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      confirmation: { status: string };
      followUpEntry?: { role: string; entityRefs?: ButlerEntityRef[] };
    };
    expect(body.confirmation.status).toBe('confirmed');
    expect(body.followUpEntry?.entityRefs?.[0]?.kind).toBe('task');
    expect(container.taskService.listTasks()).toHaveLength(1);
    expect(events.some((e) => e.type === 'task_upserted')).toBe(true);

    // Double resolve must return 409
    const dup = await container.app.request(
      `/api/butler/confirmations/${proposed.confirmationId}/resolve`,
      {
        method: 'POST',
        headers: makeAuthHeaders(),
        body: JSON.stringify({ decision: 'confirmed' }),
      },
    );
    expect(dup.status).toBe(409);
  });

  it('handles button dismiss sync, failed execution, continue_turn, and conversational resolve', async () => {
    const { container, agy, entryId } = await setup();
    const deps = (container.butlerOrchestrator as unknown as {
      deps: {
        confirmationRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['confirmationRepo'];
        entryRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['entryRepo'];
        segmentRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['segmentRepo'];
      };
    }).deps;
    const attachedRefs: ButlerEntityRef[] = [];
    const executor = new ButlerActionExecutor({
      confirmationRepo: deps.confirmationRepo,
      entryRepo: deps.entryRepo,
      segmentRepo: deps.segmentRepo,
      eventBus: container.eventBus,
      getActionDeps: () => ({
        workspaceRepo: container.workspaceRepo,
        sessionRepo: container.sessionRepo,
        workspaceService: container.workspaceService,
        worktreeService: container.worktreeService,
        orchestrator: container.orchestrator,
        taskService: container.taskService,
        workflowTemplateService: container.workflowTemplateService,
        workflowRunService: container.workflowRunService,
        modelCatalogService: container.modelCatalogService,
        mcpGuard: container.mcpBridge.callGuard,
      }),
      isButlerRunning: () => container.butlerOrchestrator.isRunning,
      triggerContinuationTurn: (c, inst) =>
        container.butlerOrchestrator.sendContinuationFromConfirmation(c, inst),
      getActiveSegmentId: () => container.butlerOrchestrator.getActiveSegmentId(),
      attachEntityRefsToActiveTurn: (refs) => attachedRefs.push(...refs),
    });

    // 1. Dismiss reports back into the next user turn prompt
    const dismissed = executor.proposeConfirmation(entryId, {
      title: '归档旧目录',
      summary: '归档 demo 工作区',
      actions: [{ action: 'create_task', payload: { title: '不应创建' } }],
    });
    await executor.resolveByButton(dismissed.confirmationId, 'dismissed');
    await container.butlerOrchestrator.sendMessage('继续聊别的');
    await container.butlerOrchestrator.waitForIdle();
    expect(agy.turnInputs.at(-1)?.text).toContain('归档旧目录');
    expect(agy.turnInputs.at(-1)?.text).toContain('dismissed');

    // 2. Deterministic failure sets status='failed'
    const failing = executor.proposeConfirmation(entryId, {
      title: '更新不存在的任务',
      summary: '触发失败态',
      actions: [{ action: 'update_task', payload: { taskId: 'tsk_missing', title: 'X' } }],
    });
    const failedRes = await executor.resolveByButton(failing.confirmationId, 'confirmed');
    expect(failedRes.confirmation.status).toBe('failed');
    expect(failedRes.confirmation.resolvedNote).toContain('执行失败');

    // 3. continue_turn starts a new Butler turn
    const cont = executor.proposeConfirmation(entryId, {
      title: '复杂多步计划',
      summary: '分三步处理',
      actions: [{ action: 'continue_turn', payload: { instruction: '按计划逐步处理' } }],
    });
    const contRes = await executor.resolveByButton(cont.confirmationId, 'confirmed');
    expect(contRes.confirmation.status).toBe('confirmed');
    expect(contRes.followUpEntry?.role).toBe('assistant');
    await container.butlerOrchestrator.waitForIdle();
    expect(agy.turnInputs.at(-1)?.text).toContain('按计划逐步处理');

    // 4. Conversational resolve transitions original card live and attaches entityRefs
    const convo = executor.proposeConfirmation(entryId, {
      title: '对话确认建任务',
      summary: '直接回复确认即可创建',
      actions: [{ action: 'create_task', payload: { title: '对话态创建任务' } }],
    });
    const toolRes = (await executor.resolveByButlerTool(
      entryId,
      container.butlerOrchestrator.getActiveSegmentId(),
      { confirmationId: convo.confirmationId, decision: 'confirmed', execute: true },
    )) as { status: string };
    expect(toolRes.status).toBe('confirmed');
    expect(deps.confirmationRepo.findById(convo.confirmationId)?.status).toBe('confirmed');
    expect(attachedRefs.some((r) => r.kind === 'task' && r.title === '对话态创建任务')).toBe(true);
  });

  it('allows button resolution of continue_turn while Butler is already running instead of throwing 409', async () => {
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((r) => {
      releaseSlow = r;
    });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-cf-run-'));
    tempDirs.push(dir);
    const turnInputs: ProviderTurnInput[] = [];
    const adapter: ProviderAdapter = {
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
          providerSessionId: input.resumeProviderSessionId ?? 'ps_cf_run',
          cwd: input.cwd,
          modelId: input.modelId,
          thinkingLevel: input.thinkingLevel,
          accessMode: input.accessMode,
        };
      },
      sendTurn(_h, input) {
        turnInputs.push(input);
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        if (turnInputs.length === 1) {
          void slowGate.then(() => {
            q.push({ type: 'assistant_delta', itemId: 'm1', delta: '完成第一轮' });
            q.push({ type: 'turn_completed' });
            q.finish();
          });
          return q;
        }
        q.push({ type: 'assistant_delta', itemId: 'm2', delta: '完成后续' });
        q.push({ type: 'turn_completed' });
        q.finish();
        return q;
      },
      async interruptTurn() {},
      async closeSession() {},
    };
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'cf-run-tok' });
    const container = createDaemonContainer(config, {
      adapters: { antigravity: adapter, codex: adapter },
    });
    containers.push(container);
    await container.mcpBridge.start();
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });

    const deps = (container.butlerOrchestrator as unknown as {
      deps: {
        confirmationRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['confirmationRepo'];
        entryRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['entryRepo'];
        segmentRepo: ConstructorParameters<typeof ButlerActionExecutor>[0]['segmentRepo'];
      };
    }).deps;
    const executor = new ButlerActionExecutor({
      confirmationRepo: deps.confirmationRepo,
      entryRepo: deps.entryRepo,
      segmentRepo: deps.segmentRepo,
      eventBus: container.eventBus,
      getActionDeps: () => ({
        workspaceRepo: container.workspaceRepo,
        sessionRepo: container.sessionRepo,
        workspaceService: container.workspaceService,
        worktreeService: container.worktreeService,
        orchestrator: container.orchestrator,
        taskService: container.taskService,
        workflowTemplateService: container.workflowTemplateService,
        workflowRunService: container.workflowRunService,
        modelCatalogService: container.modelCatalogService,
        mcpGuard: container.mcpBridge.callGuard,
      }),
      isButlerRunning: () => container.butlerOrchestrator.isBusy,
      triggerContinuationTurn: (c, inst) =>
        container.butlerOrchestrator.sendContinuationFromConfirmation(c, inst),
      getActiveSegmentId: () => container.butlerOrchestrator.getActiveSegmentId(),
      attachEntityRefsToActiveTurn: () => {},
    });

    const first = await container.butlerOrchestrator.sendMessage('先执行长轮次');
    try {
      const proposed = executor.proposeConfirmation(first.assistantEntry!.id, {
        title: '继续多步执行',
        summary: '排队执行',
        actions: [{ action: 'continue_turn', payload: { instruction: '执行确认后步骤' } }],
      });
      const resolved = await executor.resolveByButton(proposed.confirmationId, 'confirmed');
      expect(resolved.confirmation.status).toBe('confirmed');
      expect(resolved.followUpEntry).toBeUndefined();
    } finally {
      releaseSlow();
    }
    await container.butlerOrchestrator.waitForIdle();
    expect(turnInputs).toHaveLength(2);
    expect(turnInputs[1]?.text).toContain('执行确认后步骤');
  });
});
