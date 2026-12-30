import { createServer, type Server as HttpServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { attachWsUpgrade, EventBus } from '../http/wsHub';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';
import { MAX_TOOL_OUTPUT_BYTES, TurnStreamAccumulator } from '../sessions/streamAccumulator';

function createFakeCodexProvider(): ProviderAdapter {
  const models: ModelDescriptor[] = [
    {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'ChatGPT / Codex',
      thinkingOptions: [
        { id: 'low', label: 'Low' },
        { id: 'high', label: 'High' },
      ],
      defaultThinking: 'high',
      supportsVision: true,
    },
  ];

  return {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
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
    sendTurn(_handle: ProviderSessionHandle, input: ProviderTurnInput, signal: AbortSignal) {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      let done = false;
      const onAbort = () => {
        if (done) return;
        done = true;
        q.push({ type: 'turn_interrupted' });
        q.finish();
      };
      signal.addEventListener('abort', onAbort, { once: true });

      setTimeout(() => {
        if (done) return;
        q.push({ type: 'assistant_delta', itemId: 'it_msg', delta: `Echo(${input.modelId}): ` });
        if (input.text.includes('SLOW')) {
          return;
        }
        q.push({ type: 'assistant_delta', itemId: 'it_msg', delta: input.text });
        done = true;
        q.push({ type: 'turn_completed' });
        q.finish();
      }, 15);
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('StreamAccumulator, EventBus/WS, and SessionOrchestrator', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('coalesces 33ms deltas, truncates huge tool outputs, and replays missed WS events on resume', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ws-orch-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-ws' }), {
      adapters: { codex: createFakeCodexProvider() },
    });
    cleanups.push(() => container.close());

    const wsBus = new EventBus(5);
    const server: HttpServer = createServer((_, res) => res.end('ok'));
    const wss = attachWsUpgrade(server, wsBus, 'tok-ws');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close();
          wsBus.closeAll();
          server.close(() => resolve());
        }),
    );

    const acc = new TurnStreamAccumulator('ses_1', 'trn_1', container.turnRepo, wsBus, {
      deltaFlushMs: 30,
      persistFlushMs: 500,
    });

    // Ensure session + turn FK exist so flushToDatabase writes cleanly
    container.workspaceRepo.insert({
      id: 'ws_1',
      directoryId: null,
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'Test',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    container.sessionRepo.insert({
      id: 'ses_1',
      workspaceId: 'ws_1',
      kind: 'primary',
      title: 'Test',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    container.turnRepo.insertTurn({
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: 'hi',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: 1,
    });

    const receivedBeforeDisconnect: ServerWsEvent[] = [];
    const ws1 = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    await new Promise<void>((resolve) => ws1.once('open', resolve));
    ws1.on('message', (data) => {
      receivedBeforeDisconnect.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });

    acc.applyEvent({
      type: 'tool_start',
      itemId: 'tool_big',
      tool: {
        id: 'tool_big',
        name: 'cat',
        summary: 'big output',
        outputPreview: 'x'.repeat(MAX_TOOL_OUTPUT_BYTES + 1500),
        status: 'running',
      },
    });
    for (let i = 0; i < 10; i++) {
      acc.applyEvent({ type: 'assistant_delta', itemId: 'msg_1', delta: `c${i}` });
    }
    acc.flush();
    await new Promise((r) => setTimeout(r, 40));
    ws1.close();

    // First delta creates item via turn_item_upsert; next 9 coalesce into <= 1 turn_item_delta!
    const deltas = receivedBeforeDisconnect.filter((e) => e.type === 'turn_item_delta');
    expect(deltas.length).toBeLessThanOrEqual(1);

    const persisted = container.turnRepo.listBySessionCursor('ses_1').turns[0]!;
    const toolItem = persisted.items.find((it) => it.type === 'tool_call');
    expect(toolItem?.type === 'tool_call' && toolItem.tool.outputPreview).toContain('...[truncated]');

    const lastSeenSeq = receivedBeforeDisconnect[receivedBeforeDisconnect.length - 1]!.eventSeq;
    // Publish 2 new events while disconnected (within ring capacity 5)
    wsBus.publish({ type: 'toast', tone: 'info', message: 'evtA' });
    wsBus.publish({ type: 'toast', tone: 'info', message: 'evtB' });

    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const replayed: ServerWsEvent[] = [];
    await new Promise<void>((resolve) => ws2.once('open', resolve));
    ws2.on('message', (data) => {
      replayed.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });
    ws2.send(JSON.stringify({ type: 'resume', lastEventSeq: lastSeenSeq }));
    await new Promise((r) => setTimeout(r, 40));
    expect(replayed.map((e) => e.type === 'toast' && e.message)).toEqual(['evtA', 'evtB']);

    // Overflow ring buffer (> 5 new events) triggers resync_required on resume
    for (let i = 0; i < 7; i++) {
      wsBus.publish({ type: 'toast', tone: 'info', message: `overflow_${i}` });
    }
    const ws3 = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const resyncEvts: ServerWsEvent[] = [];
    await new Promise<void>((resolve) => ws3.once('open', resolve));
    ws3.on('message', (data) => {
      resyncEvts.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });
    ws3.send(JSON.stringify({ type: 'resume', lastEventSeq: lastSeenSeq }));
    await new Promise((r) => setTimeout(r, 40));
    expect(resyncEvts[0]?.type).toBe('resync_required');

    ws2.close();
    ws3.close();
    const wsOther = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const wsSub = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const otherEvts: ServerWsEvent[] = [];
    const subEvts: ServerWsEvent[] = [];
    await Promise.all([
      new Promise<void>((resolve) => wsOther.once('open', resolve)),
      new Promise<void>((resolve) => wsSub.once('open', resolve)),
    ]);
    wsOther.on('message', (data) => {
      otherEvts.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });
    wsSub.on('message', (data) => {
      subEvts.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });
    wsOther.send(JSON.stringify({ type: 'subscribe_session', sessionId: 'ses_other' }));
    wsSub.send(JSON.stringify({ type: 'subscribe_session', sessionId: 'ses_1' }));
    await new Promise((r) => setTimeout(r, 20));

    acc.applyEvent({ type: 'assistant_delta', itemId: 'msg_bg', delta: 'part1-' });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'msg_bg', delta: 'part2-' });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'msg_bg', delta: 'part3' });
    acc.flush();
    wsBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_1',
      turnId: 'trn_1',
      status: 'completed',
      completedAt: 1000,
    });
    await new Promise((r) => setTimeout(r, 40));
    wsOther.close();
    wsSub.close();

    // Unsubscribed client skips high-frequency item deltas/upserts but still receives lifecycle events
    expect(
      otherEvts.some((e) => e.type === 'turn_item_delta' || e.type === 'turn_item_upsert'),
    ).toBe(false);
    expect(otherEvts.some((e) => e.type === 'turn_finished' && e.sessionId === 'ses_1')).toBe(true);

    // Subscribed client receives deltas and canonical upsert on flush
    expect(
      subEvts.some((e) => e.type === 'turn_item_delta' && e.itemId === 'trn_1:msg_bg'),
    ).toBe(true);
    const finalMsgUpsert = subEvts.findLast(
      (e) => e.type === 'turn_item_upsert' && e.item.id === 'trn_1:msg_bg',
    );
    expect(
      finalMsgUpsert?.type === 'turn_item_upsert' &&
        finalMsgUpsert.item.type === 'assistant_text' &&
        finalMsgUpsert.item.text,
    ).toBe('part1-part2-part3');
  });

  it('replays deduplicated missed turn_item_upsert events when a filtered client subscribes to a new session', async () => {
    const wsBus = new EventBus();
    const server = createServer();
    const wss = attachWsUpgrade(server, wsBus, 'tok-ws');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    cleanups.push(async () => {
      wsBus.closeAll();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const wsSub = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const wsOther = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=tok-ws`);
    const subEvts: ServerWsEvent[] = [];
    const otherEvts: ServerWsEvent[] = [];
    await Promise.all([
      new Promise<void>((resolve) => wsSub.once('open', resolve)),
      new Promise<void>((resolve) => wsOther.once('open', resolve)),
    ]);
    wsSub.on('message', (data) => {
      subEvts.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });
    wsOther.on('message', (data) => {
      otherEvts.push(JSON.parse(data.toString('utf8')) as ServerWsEvent);
    });

    // Enable subscription filtering on both clients before ses_new exists
    wsSub.send(JSON.stringify({ type: 'subscribe_session', sessionId: 'ses_old' }));
    wsOther.send(JSON.stringify({ type: 'subscribe_session', sessionId: 'ses_old' }));
    await new Promise((r) => setTimeout(r, 20));

    wsBus.publish({
      type: 'turn_item_upsert',
      sessionId: 'ses_new',
      turnId: 'trn_new',
      item: { id: 'trn_new:m1', seq: 1, type: 'assistant_text', text: 'partial' },
    });
    wsBus.publish({
      type: 'turn_item_upsert',
      sessionId: 'ses_new',
      turnId: 'trn_new',
      item: { id: 'trn_new:m1', seq: 1, type: 'assistant_text', text: 'final canonical' },
    });
    wsBus.publish({
      type: 'turn_item_upsert',
      sessionId: 'ses_new',
      turnId: 'trn_new',
      item: { id: 'trn_new:art1', seq: 2, type: 'artifact_ref', artifactId: 'art_1' },
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(subEvts.some((e) => e.type === 'turn_item_upsert')).toBe(false);
    expect(otherEvts.some((e) => e.type === 'turn_item_upsert')).toBe(false);

    wsSub.send(JSON.stringify({ type: 'subscribe_session', sessionId: 'ses_new' }));
    await new Promise((r) => setTimeout(r, 30));
    wsSub.close();
    wsOther.close();

    const replayed = subEvts.filter(
      (e): e is Extract<ServerWsEvent, { type: 'turn_item_upsert' }> =>
        e.type === 'turn_item_upsert' && e.sessionId === 'ses_new',
    );
    expect(replayed).toHaveLength(2);
    expect(replayed[0]?.item.id).toBe('trn_new:m1');
    expect(replayed[0]?.item.type === 'assistant_text' && replayed[0].item.text).toBe(
      'final canonical',
    );
    expect(replayed[1]?.item.id).toBe('trn_new:art1');
    expect(otherEvts.some((e) => e.type === 'turn_item_upsert')).toBe(false);
  });

  it('auto-names draft workspace, locks provider, streams turn, and supports interruption', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-orch-flow-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: tmp, token: 'tok-orch' }),
      { adapters: { codex: createFakeCodexProvider() } },
    );
    cleanups.push(() => container.close());

    const created = container.workspaceService.createDraftWorkspace({ directoryId: null });
    expect(created.session.providerLocked).toBe(false);

    const turn1Res = await container.orchestrator.sendTurn(created.session.id, {
      text: '实现一个新的本地守护进程工作台实时状态流与持久化管线',
      attachmentIds: [],
    });
    expect(turn1Res.session.providerLocked).toBe(true);
    expect(turn1Res.workspace.title.endsWith('...')).toBe(true);
    expect(turn1Res.workspace.title.length).toBeLessThanOrEqual(25);

    await container.orchestrator.waitForIdle(created.session.id);

    const turnsAfter1 = container.turnRepo.listBySessionCursor(created.session.id).turns;
    expect(turnsAfter1).toHaveLength(1);
    expect(turnsAfter1[0]?.status).toBe('completed');
    const textItem = turnsAfter1[0]?.items.find((i) => i.type === 'assistant_text');
    expect(textItem?.type === 'assistant_text' && textItem.text).toContain('Echo(gpt-6.3-astra):');

    // Second turn interrupted cleanly
    await container.orchestrator.sendTurn(created.session.id, {
      text: 'SLOW run',
      attachmentIds: [],
    });
    await new Promise((r) => setTimeout(r, 35));
    await container.orchestrator.interruptSession(created.session.id);

    const turnsAfter2 = container.turnRepo.listBySessionCursor(created.session.id).turns;
    expect(turnsAfter2).toHaveLength(2);
    const turn1TextItem = turnsAfter2[0]?.items.find((i) => i.type === 'assistant_text');
    expect(turn1TextItem?.type === 'assistant_text' && turn1TextItem.text).toContain('Echo(gpt-6.3-astra):');
    expect(turnsAfter2[1]?.status).toBe('interrupted');
    expect(turnsAfter2[1]?.items.some((i) => i.type === 'error' && i.code === 'INTERRUPTED')).toBe(
      true,
    );
  });

  it('scopes turn_items IDs per turn when providers reuse raw itemIds across restarts', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-item-id-scope-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-scope' }), {
      adapters: { codex: createFakeCodexProvider() },
    });
    cleanups.push(() => container.close());

    container.workspaceRepo.insert({
      id: 'ws_s',
      directoryId: null,
      primarySessionId: 'ses_s',
      activeSessionId: 'ses_s',
      title: 'Scope Test',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    container.sessionRepo.insert({
      id: 'ses_s',
      workspaceId: 'ws_s',
      kind: 'primary',
      title: 'Scope Test',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-pro',
      thinkingLevel: 'default',
      status: 'running',
      turnCount: 2,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    for (const [id, seq] of [
      ['trn_a', 1],
      ['trn_b', 2],
    ] as const) {
      container.turnRepo.insertTurn({
        id,
        sessionId: 'ses_s',
        seq,
        userText: `Turn ${id}`,
        userAttachments: [],
        provider: 'antigravity',
        modelId: 'gemini-pro',
        thinkingLevel: 'default',
        status: 'completed',
        items: [],
        createdAt: seq,
      });
    }

    const wsBus = new EventBus(5);
    const accA = new TurnStreamAccumulator('ses_s', 'trn_a', container.turnRepo, wsBus);
    accA.applyEvent({ type: 'reasoning_delta', itemId: 'agy_reason_1_0', delta: 'reason A' });
    accA.applyEvent({
      type: 'tool_start',
      itemId: 'tc_shared',
      tool: { id: 'tc_shared', name: 'read', summary: 'Read A', status: 'done' },
    });
    accA.applyEvent({ type: 'assistant_delta', itemId: 'agy_msg_1_0', delta: 'reply A' });
    accA.flush();

    const accB = new TurnStreamAccumulator('ses_s', 'trn_b', container.turnRepo, wsBus);
    accB.applyEvent({ type: 'reasoning_delta', itemId: 'agy_reason_1_0', delta: 'reason B' });
    accB.applyEvent({ type: 'assistant_delta', itemId: 'agy_msg_1_0', delta: 'reply B' });
    accB.flush();

    const turnA = container.turnRepo.findById('trn_a')!;
    const turnB = container.turnRepo.findById('trn_b')!;
    expect(turnA.items.map((i) => i.id)).toEqual([
      'trn_a:agy_reason_1_0',
      'trn_a:tc_shared',
      'trn_a:agy_msg_1_0',
    ]);
    expect(turnB.items.map((i) => i.id)).toEqual(['trn_b:agy_reason_1_0', 'trn_b:agy_msg_1_0']);
    const msgA = turnA.items.find((i) => i.type === 'assistant_text');
    const msgB = turnB.items.find((i) => i.type === 'assistant_text');
    expect(msgA?.type === 'assistant_text' && msgA.text).toBe('reply A');
    expect(msgB?.type === 'assistant_text' && msgB.text).toBe('reply B');
  });

  it('recovers orphaned running turns and sessions when daemon container starts', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-recover-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const cfg = loadDaemonConfig({ izzyHome: tmp, token: 'tok-recover' });
    const c1 = createDaemonContainer(cfg, { adapters: { codex: createFakeCodexProvider() } });
    c1.workspaceRepo.insert({
      id: 'ws_r',
      directoryId: null,
      primarySessionId: 'ses_r',
      activeSessionId: 'ses_r',
      title: 'Recover',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    c1.sessionRepo.insert({
      id: 'ses_r',
      workspaceId: 'ws_r',
      kind: 'primary',
      title: 'Recover',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    });
    c1.turnRepo.insertTurn({
      id: 'trn_r',
      sessionId: 'ses_r',
      seq: 1,
      userText: 'mid stream',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: 1,
    });
    await c1.close();

    const c2 = createDaemonContainer(cfg, { adapters: { codex: createFakeCodexProvider() } });
    cleanups.push(() => c2.close());
    const recoveredSession = c2.sessionRepo.findById('ses_r');
    const recoveredTurn = c2.turnRepo.findById('trn_r');
    expect(recoveredSession?.status).toBe('idle');
    expect(recoveredTurn?.status).toBe('interrupted');
    expect(recoveredTurn?.completedAt).toBeTypeOf('number');
    expect(recoveredTurn?.items.some((i) => i.type === 'error' && i.code === 'INTERRUPTED')).toBe(
      true,
    );
  });
});
