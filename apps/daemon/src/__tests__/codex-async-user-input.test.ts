import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, UserInputQuestion } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import { CodexAdapter } from '../providers/codex/codexAdapter';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

const ASYNC_CODEX_SCRIPT = String.raw`
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
let turnSeq = 0;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (!msg.id && msg.method === 'initialized') return;
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-async-fake' } });
    return;
  }
  if (msg.method === 'model/list') {
    send({ jsonrpc: '2.0', id: msg.id, result: { data: [], nextCursor: null } });
    return;
  }
  if (msg.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr_async_1' } } });
    return;
  }
  if (msg.method === 'turn/start') {
    turnSeq++;
    const threadId = msg.params.threadId;
    const turnId = 'turn_async_' + turnSeq;
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: turnId } } });
    setTimeout(() => {
      send({
        method: 'item/agentMessage/delta',
        params: { threadId, turnId, itemId: 'msg_1', delta: '完成初稿，是否补充性能压测？' },
      });
      send({
        method: 'item/completed',
        params: {
          threadId,
          turnId,
          item: {
            id: 'msg_1',
            type: 'agentMessage',
            delivery: 'async',
            questions: [
              {
                id: 'bench',
                question: '是否需要运行压测？',
                options: [{ label: '立即压测' }, { label: '暂不需要' }],
              },
            ],
          },
        },
      });
      send({
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'completed', error: null } },
      });
    }, 10);
  }
});
`;

function createFakeAsyncOrchestratorProvider() {
  const models: ModelDescriptor[] = [
    {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'Codex',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    },
  ];
  const sentPrompts: string[] = [];

  const adapter: ProviderAdapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSteer: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => models,
    openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle: ProviderSessionHandle, input: ProviderTurnInput) {
      sentPrompts.push(input.text);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      setTimeout(() => {
        if (input.text.includes('EMIT_ASYNC')) {
          q.push({ type: 'assistant_delta', itemId: 'msg_a', delta: '初稿完成。' });
          const questions: UserInputQuestion[] = [
            {
              id: 'next',
              question: '下一步操作？',
              kind: 'single_select',
              required: true,
              allowCustomInput: true,
              options: [{ id: 'opt_test', label: '补充单测' }],
            },
          ];
          q.push({
            type: 'async_user_input_suggested',
            requestId: `async_${sentPrompts.length}`,
            questions,
          });
        } else {
          q.push({ type: 'assistant_delta', itemId: 'msg_next', delta: `收到:${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      }, 10);
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return { adapter, sentPrompts };
}

describe('Codex async questions & orchestrator continuation', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('emits async_user_input_suggested on item/completed agentMessage with delivery=async', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-codex-async-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const script = path.join(tmp, 'async-codex.cjs');
    await fs.writeFile(script, ASYNC_CODEX_SCRIPT, 'utf8');
    const adapter = new CodexAdapter({ binary: process.execPath, args: [script] });
    cleanups.push(() => adapter.dispose());

    const handle = await adapter.openSession({
      productSessionId: 'ses_a1',
      cwd: tmp,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
    });

    const events: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      { text: 'run', attachments: [], modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    const suggested = events.find((e) => e.type === 'async_user_input_suggested');
    expect(suggested?.type).toBe('async_user_input_suggested');
    if (suggested?.type === 'async_user_input_suggested') {
      expect(suggested.questions[0]?.options.map((o) => o.label)).toEqual(['立即压测', '暂不需要']);
    }
    expect(events[events.length - 1]?.type).toBe('turn_completed');
  });

  it('keeps async question pending after turn_finished and supports submit, skip, direct send, and interrupt', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-async-orch-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const { adapter, sentPrompts } = createFakeAsyncOrchestratorProvider();
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-async' }), {
      adapters: { codex: adapter },
    });
    cleanups.push(() => container.close());

    const wsDir = path.join(tmp, 'ws');
    await fs.mkdir(wsDir, { recursive: true });
    const dir = container.directoryRepo.insert({
      id: 'dir_a',
      name: 'ws',
      path: wsDir,
      kind: 'dir',
      collapsed: false,
      createdAt: Date.now(),
    });
    const ws = container.workspaceRepo.insert({
      id: 'ws_a',
      directoryId: dir.id,
      primarySessionId: 'ses_a',
      activeSessionId: 'ses_a',
      title: 'Async',
      kind: 'dir',
      status: 'active',
      sourcePath: wsDir,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: Date.now(),
      createdAt: Date.now(),
    });
    container.sessionRepo.insert({
      id: 'ses_a',
      workspaceId: ws.id,
      kind: 'primary',
      title: 'Async',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const headers = { Authorization: 'Bearer tok-async', 'Content-Type': 'application/json' };

    // 1. Submit starts continuation turn and appends answered capsule onto Turn 1
    await container.app.request('/api/sessions/ses_a/turns', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'EMIT_ASYNC 1', attachmentIds: [] }),
    });
    await container.orchestrator.waitForIdle('ses_a');
    const p1 = container.orchestrator.listPendingUserInputs()['ses_a'];
    expect(p1?.origin).toBe('codex_async_questions');

    const submitRes = await container.app.request('/api/sessions/ses_a/user-input', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: p1!.requestId,
        action: 'submit',
        answers: { next: { selectedOptionIds: ['opt_test'], customText: '' } },
      }),
    });
    expect(submitRes.status).toBe(200);
    await container.orchestrator.waitForIdle('ses_a');
    expect(sentPrompts[1]).toContain('补充单测');
    const turnsAfterSubmit = container.turnRepo.listBySessionCursor('ses_a', undefined, 10).turns;
    expect(turnsAfterSubmit).toHaveLength(2);
    expect(turnsAfterSubmit[0]?.items.some((i) => i.type === 'user_input' && i.status === 'answered')).toBe(true);

    // 2. Skip persists skipped capsule without starting another turn
    await container.app.request('/api/sessions/ses_a/turns', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'EMIT_ASYNC 2', attachmentIds: [] }),
    });
    await container.orchestrator.waitForIdle('ses_a');
    const p2 = container.orchestrator.listPendingUserInputs()['ses_a'];
    await container.app.request('/api/sessions/ses_a/user-input', {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestId: p2!.requestId, action: 'skip' }),
    });
    expect(container.orchestrator.listPendingUserInputs()['ses_a']).toBeUndefined();
    expect(sentPrompts).toHaveLength(3);

    // 3. Direct message while async waiting skips card and starts user turn
    await container.app.request('/api/sessions/ses_a/turns', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'EMIT_ASYNC 3', attachmentIds: [] }),
    });
    await container.orchestrator.waitForIdle('ses_a');
    expect(container.orchestrator.listPendingUserInputs()['ses_a']).toBeDefined();
    await container.app.request('/api/sessions/ses_a/turns', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '直接做别的', attachmentIds: [] }),
    });
    await container.orchestrator.waitForIdle('ses_a');
    expect(container.orchestrator.listPendingUserInputs()['ses_a']).toBeUndefined();

    // 4. Interrupt while async waiting marks interrupted
    await container.app.request('/api/sessions/ses_a/turns', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'EMIT_ASYNC 4', attachmentIds: [] }),
    });
    await container.orchestrator.waitForIdle('ses_a');
    await container.app.request('/api/sessions/ses_a/interrupt', { method: 'POST', headers });
    expect(container.orchestrator.listPendingUserInputs()['ses_a']).toBeUndefined();
    const lastTurn = container.turnRepo.listBySessionCursor('ses_a', undefined, 10).turns.at(-1)!;
    expect(lastTurn.items.some((i) => i.type === 'user_input' && i.status === 'interrupted')).toBe(true);
  });
});
