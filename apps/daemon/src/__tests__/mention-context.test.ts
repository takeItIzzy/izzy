import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';
import { createTaskMentionContextResolver } from '../sessions/mentionContext';
import { buildProviderTurnPayload } from '../sessions/promptComposer';

describe('Inline task mention expansion, title derivation, and workspace auto-linking', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  function createHarness() {
    const receivedPrompts: string[] = [];
    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3 Astra',
      familyLabel: 'Codex',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    };

    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: true,
        nativeImageInput: false,
        nativeSteer: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn: (_handle, input) => {
        receivedPrompts.push(input.text);
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        q.push({ type: 'assistant_delta', itemId: 'm_1', delta: 'ok' });
        q.push({ type: 'turn_completed' });
        q.finish();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    return (async () => {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mention-ctx-'));
      const container: DaemonContainer = createDaemonContainer(
        loadDaemonConfig({ izzyHome: tmp, token: 'tok-mention' }),
        { adapters: { codex: adapter } },
      );
      cleanups.push(async () => {
        await container.close();
        await fs.rm(tmp, { recursive: true, force: true });
      });
      return { container, receivedPrompts };
    })();
  }

  it('batch loads tasks via TaskRepo.findByIds and short-circuits empty input', async () => {
    const { container } = await createHarness();
    expect(container.taskRepo.findByIds([]).size).toBe(0);

    const t1 = container.taskService.createTask({ title: 'Task Alpha', priority: 'high' });
    const t2 = container.taskService.createTask({ title: 'Task Beta', priority: 'low' });
    const found = container.taskRepo.findByIds([t1.id, t2.id, t1.id, 'tsk_missing']);
    expect(found.size).toBe(2);
    expect(found.get(t1.id)?.title).toBe('Task Alpha');
    expect(found.get(t2.id)?.title).toBe('Task Beta');
    expect(found.has('tsk_missing')).toBe(false);
  });

  it('expands task mentions in wire prompt while keeping raw token in persisted turn.userText', async () => {
    const { container, receivedPrompts } = await createHarness();
    const task = container.taskService.createTask({
      title: 'Demo 多语言本地化',
      description: '补齐 de locale 并走查西语排版。',
      status: 'in_progress',
      priority: 'high',
      dueDate: '2026-12-30',
    });

    const events: ServerWsEvent[] = [];
    const origPublish = container.eventBus.publish.bind(container.eventBus);
    container.eventBus.publish = (payload) => {
      const evt = origPublish(payload);
      events.push(evt);
      return evt;
    };

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });

    const rawText = `@[task:${task.id}]`;
    const sendRes = await container.orchestrator.sendTurn(session.id, {
      text: rawText,
      attachmentIds: [],
    });
    await container.orchestrator.waitForIdle(session.id);

    // Persisted userText preserves the raw mention token
    expect(sendRes.turn.userText).toBe(rawText);

    // Workspace and session titles expand token to task title
    const updatedWs = container.workspaceRepo.findById(workspace.id)!;
    const updatedSes = container.sessionRepo.findById(session.id)!;
    expect(updatedWs.title).toBe('Demo 多语言本地化');
    expect(updatedSes.title).toBe('Demo 多语言本地化');

    // Provider wire prompt contains structured context block + readable inline title
    expect(receivedPrompts).toHaveLength(1);
    expect(receivedPrompts[0]).toContain('[Referenced Izzy Tasks]');
    expect(receivedPrompts[0]).toContain(`[${task.id}] Demo 多语言本地化`);
    expect(receivedPrompts[0]).toContain('补齐 de locale 并走查西语排版。');
    expect(receivedPrompts[0]).toContain(`「Demo 多语言本地化」(${task.id})`);

    // Workspace was automatically linked and WS event broadcast
    const linked = container.taskRepo.getById(task.id)!;
    expect(linked.workspaceIds).toEqual([workspace.id]);
    expect(
      events.some((e) => e.type === 'task_upserted' && e.task.id === task.id),
    ).toBe(true);

    // Re-mentioning the same task is idempotent and does not duplicate workspace links
    const countBefore = events.filter((e) => e.type === 'task_upserted').length;
    await container.orchestrator.sendTurn(session.id, {
      text: `继续推进 @[task:${task.id}]`,
      attachmentIds: [],
    });
    await container.orchestrator.waitForIdle(session.id);
    expect(container.taskRepo.getById(task.id)!.workspaceIds).toEqual([workspace.id]);
    expect(events.filter((e) => e.type === 'task_upserted').length).toBe(countBefore);
  });

  it('derives readable tab title and auto-links workspace when creating a new primary session tab', async () => {
    const { container, receivedPrompts } = await createHarness();
    const { workspace } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });
    const task = container.taskService.createTask({
      title: '优化关系等级宝石卡片文案',
      description: '优化引导按钮文案以提升可读性。',
    });

    const res = await container.orchestrator.createAndSendPrimarySession(workspace.id, {
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      text: `分析 @[task:${task.id}]`,
      attachmentIds: [],
    });
    await container.orchestrator.waitForIdle(res.session.id);

    expect(res.session.title).toBe('分析 优化关系等级宝石卡片文案');
    expect(container.taskRepo.getById(task.id)!.workspaceIds).toEqual([workspace.id]);
    expect(receivedPrompts[0]).toContain('[Referenced Izzy Tasks]');
    expect(receivedPrompts[0]).toContain('优化引导按钮文案以提升可读性。');
  });

  it('ignores non-existent task IDs safely during prompt expansion', async () => {
    const { container } = await createHarness();
    const resolver = createTaskMentionContextResolver({
      taskRepo: container.taskRepo,
      workspaceRepo: container.workspaceRepo,
      taskService: container.taskService,
    });
    const payload = buildProviderTurnPayload(
      {
        userText: '检查 @[task:tsk_missing]',
        userAttachments: [],
      },
      () => undefined,
      undefined,
      resolver,
    );
    expect(payload.text).toBe('检查 @[task:tsk_missing]');
    expect(payload.text).not.toContain('[Referenced Izzy Tasks]');
  });
});
