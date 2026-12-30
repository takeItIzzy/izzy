import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, SendTurnResponse, Turn } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';
import { runTurnLifecycle, type ActiveRun } from '../sessions/turnRunner';

function buildHandoverAcpScript(controlFile: string): string {
  return `
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const controlFile = ${JSON.stringify(controlFile)};
let activePromptId = null;
const sessionId = 'agy_orch_1';
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
const sendUpdate = (update) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });

setInterval(() => {
  if (!activePromptId) return;
  try {
    const cmd = fs.readFileSync(controlFile, 'utf8').trim();
    if (!cmd) return;
    fs.writeFileSync(controlFile, '', 'utf8');
    if (cmd === 'RELEASE') {
      const pid = activePromptId;
      activePromptId = null;
      send({ jsonrpc: '2.0', id: pid, result: { stopReason: 'end_turn' } });
    }
  } catch {}
}, 10).unref();

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.5.32' },
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
      },
    });
  } else if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        sessionId,
        configOptions: [{ id: 'model', category: 'model', currentValue: 'alpha', options: [{ value: 'alpha', name: 'Alpha' }] }],
      },
    });
  } else if (msg.method === 'session/set_config_option' || msg.method === 'session/close') {
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });
  } else if (msg.method === 'session/cancel' && activePromptId !== null) {
    const pid = activePromptId;
    activePromptId = null;
    send({ jsonrpc: '2.0', id: pid, result: { stopReason: 'cancelled' } });
  } else if (msg.method === 'session/prompt') {
    const text = (msg.params?.prompt || []).find((p) => p.type === 'text')?.text || '';
    if (activePromptId !== null) {
      send({ jsonrpc: '2.0', id: activePromptId, result: { stopReason: 'end_turn' } });
    }
    const thisId = msg.id;
    activePromptId = thisId;
    setTimeout(() => {
      if (activePromptId !== null) {
        sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply:' + text } });
      }
    }, 15);
  }
});
`;
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition');
}

function createFakeAdapter(opts: {
  readonly provider: 'codex' | 'antigravity';
  readonly onSendTurn?: (
    input: ProviderTurnInput,
    q: ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>,
  ) => void;
  readonly onSteer?: (
    input: ProviderTurnInput,
    controls: { finishCurrent: (reply?: string) => void },
  ) => Promise<void>;
}) {
  const receivedTurns: ProviderTurnInput[] = [];
  const finishFns: Array<(reply?: string) => void> = [];
  const model: ModelDescriptor = {
    id: opts.provider === 'codex' ? 'gpt-6.3-astra' : 'alpha',
    provider: opts.provider,
    label: opts.provider,
    familyLabel: opts.provider,
    thinkingOptions: [{ id: 'default', label: 'Default' }],
    defaultThinking: 'default',
    supportsVision: false,
  };
  const adapter: ProviderAdapter = {
    id: opts.provider,
    capabilities: {
      nativeFork: false,
      nativeSteer: Boolean(opts.onSteer),
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    checkHealth: async () => ({ provider: opts.provider, available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => ({
      provider: opts.provider,
      providerSessionId: `ps_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle: ProviderSessionHandle, input: ProviderTurnInput, signal: AbortSignal) {
      const idx = receivedTurns.length;
      receivedTurns.push(input);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      let settled = false;
      const finish = (cb: () => void) => {
        if (settled) return;
        settled = true;
        cb();
        q.finish();
      };
      const finishCurrent = (reply = `done:${input.text}`) =>
        finish(() => {
          q.push({ type: 'assistant_delta', itemId: `m_${idx}`, delta: reply });
          q.push({ type: 'turn_completed' });
        });
      finishFns.push(finishCurrent);
      signal.addEventListener('abort', () => finish(() => q.push({ type: 'turn_interrupted' })), { once: true });
      opts.onSendTurn?.(input, q);
      return q;
    },
    ...(opts.onSteer
      ? {
          steerTurn: async (_handle: ProviderSessionHandle, input: ProviderTurnInput) => {
            await opts.onSteer!(input, { finishCurrent: () => finishFns.at(-1)?.() });
          },
        }
      : {}),
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter, receivedTurns, finishAt: (i: number, reply?: string) => finishFns[i]?.(reply) };
}

describe('SessionOrchestrator steer handover, fallback, serialization, and ownership guards', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });

  function authReq(token: string, urlPath: string, body: unknown): Request {
    return new Request(`http://127.0.0.1${urlPath}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function hasTurnText(container: DaemonContainer, sessionId: string, needle: string): boolean {
    return Boolean(
      container.turnRepo
        .listBySessionCursor(sessionId)
        .turns[0]?.items.some((i) => i.type === 'assistant_text' && i.text.includes(needle)),
    );
  }

  it('steers single and chained direct-sends on Antigravity ACP handover without duplicate turns', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-steer-e2e-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const controlFile = path.join(tmp, 'control.txt');
    const scriptPath = path.join(tmp, 'agy-handover.cjs');
    await fs.writeFile(controlFile, '', 'utf8');
    await fs.writeFile(scriptPath, buildHandoverAcpScript(controlFile), 'utf8');

    const agyAdapter = new AntigravityAdapter({ binary: process.execPath, args: [scriptPath], probeCwd: tmp });
    const token = 'tok-s1';
    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: tmp, token }),
      { adapters: { antigravity: agyAdapter } },
    );
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'alpha',
      thinkingLevel: 'default',
    });

    const t1Res = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/turns`, { text: 'BASE', attachmentIds: [] }),
    );
    expect(t1Res.status).toBe(202);
    await waitFor(() => hasTurnText(container, session.id, 'reply:BASE'));

    const steer1Res = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/turns`, { text: 'FOCUS_1', attachmentIds: [] }),
    );
    expect(steer1Res.status).toBe(202);
    expect(((await steer1Res.json()) as SendTurnResponse).steered).toBe(true);
    expect(container.sessionRepo.findById(session.id)?.status).toBe('running');
    await waitFor(() => hasTurnText(container, session.id, 'reply:FOCUS_1'));

    const steer2Res = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/turns`, { text: 'FOCUS_2', attachmentIds: [] }),
    );
    expect(steer2Res.status).toBe(202);
    expect(((await steer2Res.json()) as SendTurnResponse).steered).toBe(true);
    await waitFor(() => hasTurnText(container, session.id, 'reply:FOCUS_2'));

    await fs.writeFile(controlFile, 'RELEASE', 'utf8');
    await container.orchestrator.waitForIdle(session.id);

    const turns = container.turnRepo.listBySessionCursor(session.id).turns;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.status).toBe('completed');
    expect(container.sessionRepo.findById(session.id)?.status).toBe('idle');

    const items = turns[0]!.items;
    const steer1 = items.find((i) => i.type === 'user_steer' && i.text === 'FOCUS_1')!;
    const reply1 = items.find((i) => i.type === 'assistant_text' && i.text.includes('reply:FOCUS_1'))!;
    const steer2 = items.find((i) => i.type === 'user_steer' && i.text === 'FOCUS_2')!;
    const reply2 = items.find((i) => i.type === 'assistant_text' && i.text.includes('reply:FOCUS_2'))!;
    expect(reply1.seq).toBeGreaterThan(steer1.seq);
    expect(steer2.seq).toBeGreaterThan(reply1.seq);
    expect(reply2.seq).toBeGreaterThan(steer2.seq);
  });

  it('interrupts active turn without draining queue when steerTurn rejects (not_delivered)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-steer-reject-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const fake = createFakeAdapter({
      provider: 'antigravity',
      onSteer: async () => {
        throw new Error('Antigravity CLI version does not support native steer');
      },
    });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-sr' }), {
      adapters: { antigravity: fake.adapter },
    });
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'alpha',
      thinkingLevel: 'default',
    });

    await container.orchestrator.sendTurn(session.id, { text: 'TURN_1', attachmentIds: [] });
    await waitFor(() => fake.receivedTurns.length === 1);
    await container.orchestrator.enqueueMessage(session.id, { text: 'QUEUED_1', attachmentIds: [] });

    const res = await container.orchestrator.sendTurn(session.id, {
      text: 'DIRECT_FALLBACK',
      attachmentIds: [],
    });
    expect(res.steered).toBeUndefined();
    expect(fake.receivedTurns).toHaveLength(2);
    expect(fake.receivedTurns[1]?.text).toBe('DIRECT_FALLBACK');
    expect(container.queueRepo.getQueue(session.id).batches).toHaveLength(1);
    expect(container.queueRepo.getQueue(session.id).paused).toBe(false);

    fake.finishAt(1);
    await waitFor(() => fake.receivedTurns.length === 3);
    expect(fake.receivedTurns[2]?.text).toBe('QUEUED_1');
    fake.finishAt(2);
    await container.orchestrator.waitForIdle(session.id);
  });

  it('does not create duplicate turn when steerTurn delivers right as active turn ends', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-steer-race-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const fake = createFakeAdapter({
      provider: 'antigravity',
      onSteer: async (_input, { finishCurrent }) => {
        finishCurrent('finished-at-steer');
        await new Promise((r) => setTimeout(r, 40));
      },
    });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-race' }), {
      adapters: { antigravity: fake.adapter },
    });
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'alpha',
      thinkingLevel: 'default',
    });

    await container.orchestrator.sendTurn(session.id, { text: 'RUN_1', attachmentIds: [] });
    await waitFor(() => fake.receivedTurns.length === 1);

    const res = await container.orchestrator.sendTurn(session.id, {
      text: 'LATE_STEER',
      attachmentIds: [],
    });
    expect(res.steered).toBe(true);
    expect(fake.receivedTurns).toHaveLength(1);
    await container.orchestrator.waitForIdle(session.id);

    const turns = container.turnRepo.listBySessionCursor(session.id).turns;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.items.some((i) => i.type === 'user_steer' && i.text === 'LATE_STEER')).toBe(true);
  });

  it('serializes concurrent sendTurn calls during workspace prep', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-dispatch-lock-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const fake = createFakeAdapter({ provider: 'codex', onSteer: async () => {} });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-lock' }), {
      adapters: { codex: fake.adapter },
    });
    cleanups.push(() => container.close());

    const prepStarted = Promise.withResolvers<void>();
    const releasePrep = Promise.withResolvers<void>();
    let firstPrep = true;
    container.orchestrator.setHooks({
      prepareExecutionWorkspace: async (ws) => {
        if (firstPrep) {
          firstPrep = false;
          prepStarted.resolve();
          await releasePrep.promise;
        }
        return { workspace: ws };
      },
    });

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
    });

    const p1 = container.orchestrator.sendTurn(session.id, { text: 'FIRST', attachmentIds: [] });
    await prepStarted.promise;
    const p2 = container.orchestrator.sendTurn(session.id, { text: 'SECOND', attachmentIds: [] });
    releasePrep.resolve();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1.turn.seq).toBe(1);
    expect(r2.turn.id === r1.turn.id ? r2.steered === true : r1.turn.seq !== r2.turn.seq).toBe(true);
    const runningTurns = container.turnRepo
      .listBySessionCursor(session.id)
      .turns.filter((t) => t.status === 'running');
    expect(runningTurns).toHaveLength(1);

    fake.finishAt(0);
    await container.orchestrator.waitForIdle(session.id);
    fake.finishAt(1);
    await container.orchestrator.waitForIdle(session.id);
  });

  it('prevents stale runTurnLifecycle finally from overwriting newer active run or session status', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-owner-guard-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const fake = createFakeAdapter({
      provider: 'codex',
      onSendTurn: (_input, q) => {
        q.push({ type: 'turn_completed' });
        q.finish();
      },
    });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-own' }), {
      adapters: { codex: fake.adapter },
    });
    cleanups.push(() => container.close());

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
    });
    container.sessionRepo.setStatus(session.id, 'running', Date.now());
    const turn1: Turn = container.turnRepo.insertTurn({
      id: 'trn_old',
      sessionId: session.id,
      seq: 1,
      userText: 'old',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'running',
      items: [],
      createdAt: Date.now(),
    });

    const activeRuns = new Map<string, ActiveRun>();
    const makeRun = (turnId: string): ActiveRun => ({
      turnId,
      sessionId: session.id,
      abortController: new AbortController(),
      promise: Promise.resolve({ status: 'completed', replySummary: '', artifactIds: [] }),
      suppressAutoDrain: false,
    });
    const oldRun = makeRun(turn1.id);
    const newerRun = makeRun('trn_new');
    activeRuns.set(session.id, oldRun);

    const hookEntered = Promise.withResolvers<void>();
    const releaseHook = Promise.withResolvers<void>();
    let postQueueCalled = false;

    const lifecyclePromise = runTurnLifecycle(
      {
        db: container.db,
        sessionRepo: container.sessionRepo,
        turnRepo: container.turnRepo,
        processPool: container.processPool,
        eventBus: container.eventBus,
        activeRuns,
        getHooks: () => ({
          afterTurnFinished: async () => {
            hookEntered.resolve();
            await releaseHook.promise;
            return { gitHeadAfter: undefined };
          },
        }),
        onPostTurnQueue: () => {
          postQueueCalled = true;
        },
      },
      oldRun,
      { session, workspace, turn: turn1, adapter: fake.adapter, signal: oldRun.abortController.signal },
    );

    await hookEntered.promise;
    activeRuns.set(session.id, newerRun);
    releaseHook.resolve();
    await lifecyclePromise;

    expect(container.turnRepo.findById(turn1.id)?.status).toBe('completed');
    expect(activeRuns.get(session.id)).toBe(newerRun);
    expect(container.sessionRepo.findById(session.id)?.status).toBe('running');
    expect(postQueueCalled).toBe(false);
  });
});
