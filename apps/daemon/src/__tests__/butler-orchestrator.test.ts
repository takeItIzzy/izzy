import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ProviderId, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import {
  MAX_HANDOFF_SINGLE_ENTRY_CHARS,
  MAX_SEGMENT_TURNS,
} from '../butler/butlerContextBuilder';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

function createScriptedAdapter(
  id: ProviderId,
  onTurn: (
    handle: ProviderSessionHandle,
    input: ProviderTurnInput,
    signal: AbortSignal,
    push: (evt: CanonicalProviderEvent) => void,
    turnIndex: number,
  ) => Promise<void>,
  opts?: {
    readonly nativeSteer?: boolean;
    readonly onSteer?: (handle: ProviderSessionHandle, input: ProviderTurnInput) => Promise<void>;
    readonly onOpen?: (input: OpenProviderSessionInput) => Promise<void>;
  },
) {
  let sessionSeq = 0;
  let turnSeq = 0;
  const openInputs: OpenProviderSessionInput[] = [];
  const turnInputs: ProviderTurnInput[] = [];
  const steerInputs: ProviderTurnInput[] = [];

  const adapter: ProviderAdapter = {
    id,
    capabilities: {
      nativeFork: false,
      nativeSteer: opts?.nativeSteer ?? false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    async checkHealth() {
      return { provider: id, available: true, authenticated: true };
    },
    async listModels(): Promise<readonly ModelDescriptor[]> {
      return [
        {
          id: `${id}-m1`,
          label: `${id} M1`,
          familyLabel: `${id} M1`,
          provider: id,
          defaultThinking: 'high',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          supportsVision: false,
        },
        {
          id: `${id}-m2`,
          label: `${id} M2`,
          familyLabel: `${id} M2`,
          provider: id,
          defaultThinking: 'low',
          thinkingOptions: [{ id: 'low', label: 'Low' }],
          supportsVision: false,
        },
      ];
    },
    async openSession(input) {
      openInputs.push(input);
      if (opts?.onOpen) await opts.onOpen(input);
      return {
        provider: id,
        providerSessionId: input.resumeProviderSessionId ?? `${id}_ps_${++sessionSeq}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input, signal) {
      turnInputs.push(input);
      const queue = createAsyncEventQueue<CanonicalProviderEvent>();
      const idx = ++turnSeq;
      void onTurn(handle, input, signal, (e) => queue.push(e), idx)
        .catch((err) => {
          queue.push({
            type: 'turn_failed',
            code: 'TEST_ERR',
            message: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => queue.finish());
      return queue;
    },
    ...(opts?.nativeSteer
      ? {
          async steerTurn(handle: ProviderSessionHandle, input: ProviderTurnInput) {
            steerInputs.push(input);
            if (opts.onSteer) await opts.onSteer(handle, input);
          },
        }
      : {}),
    async interruptTurn() {},
    async closeSession() {},
  };

  return { adapter, openInputs, turnInputs, steerInputs };
}

describe('ButlerOrchestrator core lifecycle', () => {
  const containers: DaemonContainer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      await c.close();
    }
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function setup(
    agy: ProviderAdapter,
    codex?: ProviderAdapter,
  ): Promise<{ container: DaemonContainer; events: ServerWsEvent[] }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-orch-'));
    tempDirs.push(dir);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'test-tok' });
    const container = createDaemonContainer(config, {
      adapters: {
        antigravity: agy,
        codex: codex ?? createScriptedAdapter('codex', async (_h, _i, _s, push) => push({ type: 'turn_completed' })).adapter,
      },
    });
    containers.push(container);
    await container.mcpBridge.start();
    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));
    return { container, events };
  }

  it('streams multi-bubble replies by itemId, suppresses reasoning, and executes in mcp-only sandbox', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, _s, push) => {
      push({ type: 'reasoning_delta', itemId: 'r1', delta: 'secret internal thought' });
      push({ type: 'reasoning_done', itemId: 'r1', durationMs: 12 });
      push({ type: 'assistant_delta', itemId: 'b1', delta: '好，我先' });
      push({ type: 'assistant_delta', itemId: 'b1', delta: '查一下。' });
      push({ type: 'assistant_delta', itemId: 'b2', delta: '已经处理好了。' });
      push({ type: 'turn_completed' });
    });

    const { container, events } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const res = await container.butlerOrchestrator.sendMessage('帮我查一下任务');
    expect(res.userEntry.role).toBe('user');
    expect(res.assistantEntry?.role).toBe('assistant');
    await container.butlerOrchestrator.waitForIdle();

    expect(agy.openInputs[0]?.accessMode).toBe('mcp-only');
    expect(agy.openInputs[0]?.cwd).toBe(container.config.butlerSandboxDir);
    expect(agy.openInputs[0]?.mcpAllowedTools).toEqual([
      'izzy_query',
      'izzy_execute',
      'butler_present',
      'butler_confirm',
      'butler_memory',
    ]);

    const state = container.butlerOrchestrator.getBootstrapState(20);
    const assistant = state.entries.find((e) => e.id === res.assistantEntry!.id);
    expect(assistant?.role).toBe('assistant');
    if (assistant?.role === 'assistant') {
      expect(assistant.status).toBe('completed');
      expect(assistant.bubbles).toEqual([
        { id: 'b1', text: '好，我先查一下。' },
        { id: 'b2', text: '已经处理好了。' },
      ]);
      expect(JSON.stringify(assistant)).not.toContain('secret internal thought');
    }
    expect(events.filter((e) => e.type === 'butler_bubble_delta')).toHaveLength(3);
  });

  it('queues concurrent sends on non-steer adapters and applies mid-turn model switches lazily on the queued turn', async () => {
    let releaseFirst!: () => void;
    const firstTurnGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const agy = createScriptedAdapter('antigravity', async (_h, input, _s, push, turnIdx) => {
      if (turnIdx === 1) {
        push({ type: 'assistant_delta', itemId: 'b1', delta: `t1:${input.modelId}` });
        await firstTurnGate;
        push({ type: 'turn_completed' });
        return;
      }
      push({ type: 'assistant_delta', itemId: 'b2', delta: `t2:${input.modelId}:${input.thinkingLevel}` });
      push({ type: 'turn_completed' });
    });

    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const first = await container.butlerOrchestrator.sendMessage('第一轮');
    expect(first.delivery).toBe('started');
    const second = await container.butlerOrchestrator.sendMessage('并发');
    expect(second.delivery).toBe('queued');
    expect(second.assistantEntry).toBeUndefined();

    // Mid-turn model switch must succeed without interrupting the in-flight turn
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m2',
      thinkingLevel: 'low',
    });

    releaseFirst();
    await container.butlerOrchestrator.waitForIdle();

    // Same provider reused native session without re-opening a second segment session
    expect(agy.openInputs).toHaveLength(1);
    expect(agy.turnInputs[0]?.modelId).toBe('antigravity-m1');
    expect(agy.turnInputs[1]?.modelId).toBe('antigravity-m2');
    expect(agy.turnInputs[1]?.thinkingLevel).toBe('low');

    const entries = container.butlerOrchestrator.getBootstrapState(20).entries;
    const a1 = entries.find((e) => e.id === first.assistantEntry!.id);
    const a2 = entries.find((e) => e.role === 'assistant' && e.seq > second.userEntry.seq);
    expect(a1?.role === 'assistant' ? a1.bubbles[0]?.text : '').toBe('t1:antigravity-m1');
    expect(a2?.role === 'assistant' ? a2.bubbles[0]?.text : '').toBe('t2:antigravity-m2:low');
  });

  it('interrupts an active turn cleanly and marks entry interrupted', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, signal, push) => {
      push({ type: 'assistant_delta', itemId: 'b1', delta: '进行中…' });
      await new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      push({ type: 'turn_interrupted' });
    });

    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const sent = await container.butlerOrchestrator.sendMessage('执行长任务');
    await new Promise((r) => setTimeout(r, 20));
    await container.butlerOrchestrator.interrupt();
    await container.butlerOrchestrator.waitForIdle();

    const entry = container.butlerOrchestrator
      .getBootstrapState(10)
      .entries.find((e) => e.id === sent.assistantEntry!.id);
    expect(entry?.role === 'assistant' ? entry.status : '').toBe('interrupted');
  });

  it('silently rolls over segments on cross-provider switch with budgeted handoff capsule', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, _s, push) => {
      push({ type: 'assistant_delta', itemId: 'a1', delta: '记下了你的发布偏好。' });
      push({ type: 'turn_completed' });
    });
    const codex = createScriptedAdapter('codex', async (_h, _i, _s, push) => {
      push({ type: 'assistant_delta', itemId: 'c1', delta: '已无缝接手。' });
      push({ type: 'turn_completed' });
    });

    const { container } = await setup(agy.adapter, codex.adapter);
    container.butlerMemoryService.add('工作流先生成草稿', 'user');
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const t1 = await container.butlerOrchestrator.sendMessage('帮我记下发布偏好');
    await container.butlerOrchestrator.waitForIdle();

    // Cross-provider switch must archive old segment, create a new segment, and inject handoff
    container.butlerOrchestrator.updateModel({
      provider: 'codex',
      modelId: 'codex-m1',
      thinkingLevel: 'high',
    });
    const t2 = await container.butlerOrchestrator.sendMessage('继续刚才的话题');
    await container.butlerOrchestrator.waitForIdle();

    expect(agy.openInputs).toHaveLength(1);
    expect(codex.openInputs).toHaveLength(1);
    expect(codex.turnInputs[0]?.text).toContain('<context_handoff>');
    expect(codex.turnInputs[0]?.text).toContain('工作流先生成草稿');
    expect(codex.turnInputs[0]?.text).toContain('帮我记下发布偏好');
    expect(codex.turnInputs[0]?.text).toContain('记下了你的发布偏好');

    // Timeline sequence stays strictly continuous across segments
    expect(t2.userEntry.seq).toBe(t1.assistantEntry!.seq + 1);
    expect(t2.assistantEntry!.seq).toBe(t2.userEntry.seq + 1);
  });

  it('rolls over automatically after MAX_SEGMENT_TURNS turns and paginates 100 entries cleanly', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, _s, push, idx) => {
      push({ type: 'assistant_delta', itemId: `b_${idx}`, delta: `回复 ${idx}` });
      push({ type: 'turn_completed' });
    });
    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const rolloverTriggerTurns = MAX_SEGMENT_TURNS + 1;
    for (let i = 1; i <= rolloverTriggerTurns; i += 1) {
      await container.butlerOrchestrator.sendMessage(`第 ${i} 轮消息`);
      await container.butlerOrchestrator.waitForIdle();
    }
    // Turn MAX_SEGMENT_TURNS + 1 triggers threshold rollover -> 2 provider sessions opened
    expect(agy.openInputs).toHaveLength(2);
    expect(agy.turnInputs[MAX_SEGMENT_TURNS]?.text).toContain('<context_handoff>');
    expect(agy.turnInputs[MAX_SEGMENT_TURNS]?.text).toContain('### 更早对话摘要');

    // Add entries up to 100 total and verify 3-page cursor pagination (limit=40)
    const remainingPairs = 50 - rolloverTriggerTurns;
    for (let i = 1; i <= remainingPairs; i += 1) {
      await container.butlerOrchestrator.sendMessage(`批量 ${i}`);
      await container.butlerOrchestrator.waitForIdle();
    }

    const p1 = container.butlerOrchestrator.listEntries(undefined, 40);
    expect(p1.entries).toHaveLength(40);
    expect(p1.hasMore).toBe(true);

    const p2 = container.butlerOrchestrator.listEntries(p1.entries[0]!.seq, 40);
    expect(p2.entries).toHaveLength(40);
    expect(p2.hasMore).toBe(true);

    const p3 = container.butlerOrchestrator.listEntries(p2.entries[0]!.seq, 40);
    expect(p3.entries).toHaveLength(20);
    expect(p3.hasMore).toBe(false);

    const allSeqs = [...p3.entries, ...p2.entries, ...p1.entries].map((e) => e.seq);
    expect(allSeqs).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
  });

  it('preserves long checklists verbatim on rollover and compacts overflowed entries with zero seq gap', async () => {
    const checklist = Array.from(
      { length: 10 },
      (_, i) => `${i + 1}. 第 ${i + 1} 项：${'详情'.repeat(120)}`,
    ).join('\n');
    const codexPrompts: string[] = [];
    const agy = createScriptedAdapter('antigravity', async (_h, _i, _s, push, idx) => {
      if (idx < 4) {
        push({
          type: 'assistant_delta',
          itemId: `big_${idx}`,
          delta: `大消息${idx}：` + '甲'.repeat(MAX_HANDOFF_SINGLE_ENTRY_CHARS + 100),
        });
      } else {
        push({ type: 'assistant_delta', itemId: `list_${idx}`, delta: checklist });
      }
      push({ type: 'turn_completed' });
    });
    const codex = createScriptedAdapter('codex', async (_h, input, _s, push) => {
      codexPrompts.push(input.text);
      push({ type: 'assistant_delta', itemId: 'c1', delta: '收到' });
      push({ type: 'turn_completed' });
    });
    const { container } = await setup(agy.adapter, codex.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    for (let i = 1; i <= 5; i += 1) {
      await container.butlerOrchestrator.sendMessage(`请求 ${i}`);
      await container.butlerOrchestrator.waitForIdle();
    }

    container.butlerOrchestrator.updateModel({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });
    await container.butlerOrchestrator.sendMessage('第 6、9 条怎么处理？');
    await container.butlerOrchestrator.waitForIdle();

    const handoff = codexPrompts[0]!;
    expect(handoff).toContain('<context_handoff>');
    expect(handoff).toContain(checklist);
    expect(handoff).toContain('### 更早对话摘要');
    // Earliest large entries pushed out of recent window must be summarized with [seq=N] and zero gap.
    expect(handoff).toContain('[seq=1]');
    expect(handoff).toContain('[seq=2]');
    expect(handoff).toContain('butler_history_detail');
  });

  it('strips leading whitespace on new bubbles and drops empty bubbles on completion', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, _s, push) => {
      push({ type: 'assistant_delta', itemId: 'b_blank', delta: '\n\n   \n' });
      push({ type: 'assistant_delta', itemId: 'b_post_tool', delta: '\n\n' });
      push({ type: 'assistant_delta', itemId: 'b_post_tool', delta: '\n\n目前看到仓库。' });
      push({ type: 'assistant_delta', itemId: 'b_post_tool', delta: '\n结尾\n\n' });
      push({ type: 'turn_completed' });
    });
    const { container, events } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const sent = await container.butlerOrchestrator.sendMessage('检查仓库');
    await container.butlerOrchestrator.waitForIdle();

    const deltas = events.filter((e) => e.type === 'butler_bubble_delta');
    expect(deltas.map((d) => ({ bubbleId: d.bubbleId, textDelta: d.textDelta }))).toEqual([
      { bubbleId: 'b_post_tool', textDelta: '目前看到仓库。' },
      { bubbleId: 'b_post_tool', textDelta: '\n结尾\n\n' },
    ]);

    const entry = container.butlerOrchestrator
      .getBootstrapState(10)
      .entries.find((e) => e.id === sent.assistantEntry!.id);
    expect(entry?.role === 'assistant' ? entry.bubbles : []).toEqual([
      { id: 'b_post_tool', text: '目前看到仓库。\n结尾' },
    ]);
  });

  it('steers active turns natively, rotates assistant entries in flicker-free order, and settles pre-steer MCP steps', async () => {
    let pushRef!: (evt: CanonicalProviderEvent) => void;
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((r) => {
      releaseTurn = r;
    });
    let markReady!: () => void;
    const ready = new Promise<void>((r) => {
      markReady = r;
    });

    const agy = createScriptedAdapter(
      'antigravity',
      async (_h, _i, _s, push) => {
        pushRef = push;
        push({ type: 'assistant_delta', itemId: 'b1', delta: '收到，开始查。' });
        markReady();
        await turnGate;
        push({ type: 'turn_completed' });
      },
      { nativeSteer: true },
    );

    const { container, events } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const first = await container.butlerOrchestrator.sendMessage('先查任务');
    await ready;
    const sink = container.butlerOrchestrator.getActiveMcpSink()!;
    sink.onToolStart('stp_1', 'izzy_query', '查询任务');

    const beforeSteerCount = events.length;
    const second = await container.butlerOrchestrator.sendMessage('顺便查工作区');
    expect(second.delivery).toBe('steered');
    expect(second.assistantEntry).toBeDefined();
    expect(agy.steerInputs).toHaveLength(1);
    expect(agy.steerInputs[0]?.text).toBe('顺便查工作区');

    const steerEvents = events.slice(beforeSteerCount);
    const createdNextIdx = steerEvents.findIndex(
      (e) => e.type === 'butler_entry_created' && e.entry.id === second.assistantEntry!.id,
    );
    const sealedPrevIdx = steerEvents.findIndex(
      (e) =>
        e.type === 'butler_entry_patched' &&
        e.entryId === first.assistantEntry!.id &&
        e.patch.status === 'completed',
    );
    expect(createdNextIdx).toBeGreaterThan(-1);
    expect(sealedPrevIdx).toBeGreaterThan(createdNextIdx);

    // Pre-steer MCP tool finishes after rotation -> updates the sealed entry cleanly
    sink.onToolEnd('stp_1', true);
    pushRef({ type: 'assistant_delta', itemId: 'b2', delta: '两个都查好了。' });
    releaseTurn();
    await container.butlerOrchestrator.waitForIdle();

    const entries = container.butlerOrchestrator.getBootstrapState(20).entries;
    const ids = entries.map((e) => e.id);
    expect(ids).toEqual([
      first.userEntry.id,
      first.assistantEntry!.id,
      second.userEntry.id,
      second.assistantEntry!.id,
    ]);
    const a1 = entries[1];
    const a2 = entries[3];
    expect(a1?.role === 'assistant' ? a1.bubbles[0]?.text : '').toBe('收到，开始查。');
    expect(a1?.role === 'assistant' ? a1.steps[0]?.status : '').toBe('done');
    expect(a2?.role === 'assistant' ? a2.bubbles[0]?.text : '').toBe('两个都查好了。');
  });

  it('seals an empty pre-steer assistant entry cleanly when steering before first token', async () => {
    let pushRef!: (evt: CanonicalProviderEvent) => void;
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((r) => {
      releaseTurn = r;
    });
    let markReady!: () => void;
    const ready = new Promise<void>((r) => {
      markReady = r;
    });

    const agy = createScriptedAdapter(
      'antigravity',
      async (_h, _i, _s, push) => {
        pushRef = push;
        markReady();
        await turnGate;
        push({ type: 'turn_completed' });
      },
      { nativeSteer: true },
    );

    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const first = await container.butlerOrchestrator.sendMessage('消息一');
    await ready;
    const second = await container.butlerOrchestrator.sendMessage('消息二');
    expect(second.delivery).toBe('steered');
    pushRef({ type: 'assistant_delta', itemId: 'b_after', delta: '统一回复。' });
    releaseTurn();
    await container.butlerOrchestrator.waitForIdle();

    const entries = container.butlerOrchestrator.getBootstrapState(20).entries;
    const a1 = entries.find((e) => e.id === first.assistantEntry!.id);
    const a2 = entries.find((e) => e.id === second.assistantEntry!.id);
    expect(a1?.role === 'assistant' ? a1.bubbles : null).toEqual([]);
    expect(a1?.role === 'assistant' ? a1.steps : null).toEqual([]);
    expect(a1?.role === 'assistant' ? a1.status : '').toBe('completed');
    expect(a2?.role === 'assistant' ? a2.bubbles[0]?.text : '').toBe('统一回复。');
  });

  it('falls back to batched queue on steer error and skips steer on mid-turn cross-provider switch without duplicating handoff', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let markReady!: () => void;
    const ready = new Promise<void>((r) => {
      markReady = r;
    });

    const agy = createScriptedAdapter(
      'antigravity',
      async (_h, _i, _s, push) => {
        markReady();
        await firstGate;
        push({ type: 'assistant_delta', itemId: 'a1', delta: '旧回复' });
        push({ type: 'turn_completed' });
      },
      {
        nativeSteer: true,
        onSteer: async () => {
          throw new Error('steer rejected');
        },
      },
    );
    const codex = createScriptedAdapter('codex', async (_h, _i, _s, push) => {
      push({ type: 'assistant_delta', itemId: 'c1', delta: '接手批量消息' });
      push({ type: 'turn_completed' });
    });

    const { container } = await setup(agy.adapter, codex.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    await container.butlerOrchestrator.sendMessage('第一条');
    await ready;
    const q1 = await container.butlerOrchestrator.sendMessage('补充一');
    expect(q1.delivery).toBe('queued');

    // Cross-provider switch forces subsequent send to skip steer and queue for next segment
    container.butlerOrchestrator.updateModel({
      provider: 'codex',
      modelId: 'codex-m1',
      thinkingLevel: 'high',
    });
    const q2 = await container.butlerOrchestrator.sendMessage('补充二');
    expect(q2.delivery).toBe('queued');
    expect(agy.steerInputs).toHaveLength(1);

    releaseFirst();
    await container.butlerOrchestrator.waitForIdle();

    expect(codex.turnInputs).toHaveLength(1);
    const codexPrompt = codex.turnInputs[0]!.text;
    const [handoffPart = '', userPart = ''] = codexPrompt.split('</context_handoff>');
    expect(handoffPart).toContain('第一条');
    expect(handoffPart).not.toContain('补充一');
    expect(handoffPart).not.toContain('补充二');
    expect(userPart).toContain('<user_messages_batch>');
    expect(userPart).toContain('1. 补充一');
    expect(userPart).toContain('2. 补充二');
  });

  it('merges cold-start rapid double-send during openSession and rotates assistant entry below second user message', async () => {
    let releaseOpen!: () => void;
    const openGate = new Promise<void>((r) => {
      releaseOpen = r;
    });
    let markOpening!: () => void;
    const opening = new Promise<void>((r) => {
      markOpening = r;
    });

    const agy = createScriptedAdapter(
      'antigravity',
      async (_h, _i, _s, push) => {
        push({ type: 'assistant_delta', itemId: 'm1', delta: '一起答复。' });
        push({ type: 'turn_completed' });
      },
      {
        nativeSteer: true,
        onOpen: async () => {
          markOpening();
          await openGate;
        },
      },
    );

    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    const first = await container.butlerOrchestrator.sendMessage('冷启一');
    await opening;
    const second = await container.butlerOrchestrator.sendMessage('冷启二');
    expect(second.delivery).toBe('queued');
    releaseOpen();
    await container.butlerOrchestrator.waitForIdle();

    expect(agy.turnInputs).toHaveLength(1);
    expect(agy.turnInputs[0]?.text).toContain('<user_messages_batch>');
    expect(agy.turnInputs[0]?.text).toContain('1. 冷启一');
    expect(agy.turnInputs[0]?.text).toContain('2. 冷启二');

    const entries = container.butlerOrchestrator.getBootstrapState(20).entries;
    const a1 = entries.find((e) => e.id === first.assistantEntry!.id);
    const aMerged = entries.find((e) => e.role === 'assistant' && e.seq > second.userEntry.seq);
    expect(a1?.role === 'assistant' ? a1.bubbles : null).toEqual([]);
    expect(aMerged?.role === 'assistant' ? aMerged.bubbles[0]?.text : '').toBe('一起答复。');
  });

  it('clears queued user inputs on interrupt so stopping does not kick off a queued turn', async () => {
    const agy = createScriptedAdapter('antigravity', async (_h, _i, signal, push) => {
      push({ type: 'assistant_delta', itemId: 'm1', delta: '执行中' });
      await new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      push({ type: 'turn_interrupted' });
    });

    const { container } = await setup(agy.adapter);
    container.butlerOrchestrator.updateModel({
      provider: 'antigravity',
      modelId: 'antigravity-m1',
      thinkingLevel: 'high',
    });

    await container.butlerOrchestrator.sendMessage('长任务');
    await new Promise((r) => setTimeout(r, 20));
    const queued = await container.butlerOrchestrator.sendMessage('排队消息');
    expect(queued.delivery).toBe('queued');

    await container.butlerOrchestrator.interrupt();
    await container.butlerOrchestrator.waitForIdle();
    await new Promise((r) => setTimeout(r, 30));

    expect(agy.turnInputs).toHaveLength(1);
    expect(container.butlerOrchestrator.isBusy).toBe(false);
  });
});
