import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ModelDescriptor, SendTurnResponse, SessionQueueResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

function createControllableFakeAdapter(opts: {
  readonly provider: 'codex' | 'antigravity';
  readonly nativeSteer: boolean;
}) {
  const receivedTurns: ProviderTurnInput[] = [];
  const receivedSteers: ProviderTurnInput[] = [];
  const controllers = new Map<
    string,
    {
      complete: (reply?: string) => void;
      fail: (msg?: string) => void;
    }
  >();

  const model: ModelDescriptor =
    opts.provider === 'codex'
      ? {
          id: 'gpt-6.3-astra',
          provider: 'codex',
          label: 'GPT-6.3-Astra',
          familyLabel: 'Codex',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          defaultThinking: 'high',
          supportsVision: true,
        }
      : {
          id: 'gemini-2.5-flash',
          provider: 'antigravity',
          label: 'Gemini 2.5 Flash',
          familyLabel: 'Antigravity',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          defaultThinking: 'high',
          supportsVision: true,
        };

  let seq = 0;

  const adapter: ProviderAdapter = {
    id: opts.provider,
    capabilities: {
      nativeFork: opts.provider === 'codex',
      nativeSteer: opts.nativeSteer,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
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
      receivedTurns.push(input);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      const key = `run_${++seq}_${input.text}`;
      let settled = false;

      const finish = (cb: () => void) => {
        if (settled) return;
        settled = true;
        cb();
        q.finish();
      };

      signal.addEventListener(
        'abort',
        () => finish(() => q.push({ type: 'turn_interrupted' })),
        { once: true },
      );

      controllers.set(key, {
        complete: (reply = `Done:${input.text}`) =>
          finish(() => {
            q.push({ type: 'assistant_delta', itemId: `msg_${seq}`, delta: reply });
            q.push({ type: 'turn_completed' });
          }),
        fail: (msg = 'provider failed') =>
          finish(() => {
            q.push({ type: 'turn_failed', code: 'TEST_ERR', message: msg });
          }),
      });

      return q;
    },
    ...(opts.nativeSteer
      ? {
          steerTurn: async (_handle: ProviderSessionHandle, input: ProviderTurnInput) => {
            receivedSteers.push(input);
          },
        }
      : {}),
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return {
    adapter,
    receivedTurns,
    receivedSteers,
    latestController: () => [...controllers.values()].at(-1)!,
    controllerAt: (index: number) => [...controllers.values()][index]!,
  };
}

describe('Session queue orchestration, grouped turns, and direct-send steer/interrupt', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  function authReq(token: string, urlPath: string, init: RequestInit = {}): Request {
    return new Request(`http://127.0.0.1${urlPath}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  }

  it('queues standalone and grouped batches and dispatches one batch per completed turn', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-batch-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q1';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const container: DaemonContainer = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), {
      adapters: { codex: fakeCodex.adapter },
    });
    cleanups.push(() => container.close());

    const { workspace, session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    await container.attachmentService.saveUploadedFiles(workspace.id, [
      new File(['spec'], 'spec.md', { type: 'text/markdown' }),
    ]);
    const attRow = container.db.sqlite
      .prepare('SELECT id FROM attachments WHERE workspace_id = ?')
      .get(workspace.id) as { id: string };

    // Start slow Turn 1
    const t1Res = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Turn 1 base', attachmentIds: [] }),
      }),
    );
    expect(t1Res.status).toBe(202);

    // Enqueue Q1, Q2, Q3 while running
    for (const payload of [
      { text: 'Q1 single', attachmentIds: [] },
      { text: 'Q2 group-a', attachmentIds: [] },
      { text: 'Q3 group-b', attachmentIds: [attRow.id] },
    ]) {
      const qRes = await container.app.request(
        authReq(token, `/api/sessions/${session.id}/queue`, {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      );
      expect(qRes.status).toBe(201);
    }

    const qBefore = container.queueRepo.getQueue(session.id);
    expect(qBefore.batches).toHaveLength(3);
    const [b1, b2, b3] = qBefore.batches;

    // Group Q2 + Q3 together into one batch via PUT /queue
    const putRes = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/queue`, {
        method: 'PUT',
        body: JSON.stringify({
          batches: [
            {
              id: b1!.id,
              messages: [{ id: b1!.messages[0]!.id, text: b1!.messages[0]!.text, attachmentIds: [], createdAt: 1 }],
            },
            {
              id: b2!.id,
              messages: [
                { id: b2!.messages[0]!.id, text: b2!.messages[0]!.text, attachmentIds: [], createdAt: 2 },
                {
                  id: b3!.messages[0]!.id,
                  text: b3!.messages[0]!.text,
                  attachmentIds: [attRow.id],
                  createdAt: 3,
                },
              ],
            },
          ],
        }),
      }),
    );
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as SessionQueueResponse;
    expect(putBody.batches).toHaveLength(2);
    expect(putBody.batches[1]?.messages).toHaveLength(2);

    // Finish Turn 1 -> only Q1 dispatches automatically as Turn 2
    fakeCodex.controllerAt(0).complete('R1');
    await new Promise((r) => setTimeout(r, 30));
    expect(fakeCodex.receivedTurns).toHaveLength(2);
    expect(fakeCodex.receivedTurns[1]?.text).toBe('Q1 single');
    expect(fakeCodex.receivedTurns[1]?.messages).toBeUndefined();
    expect(container.queueRepo.getQueue(session.id).batches).toHaveLength(1);

    // Finish Turn 2 -> grouped batch [Q2, Q3] dispatches together as Turn 3 with multi-message blocks
    fakeCodex.controllerAt(1).complete('R2');
    await new Promise((r) => setTimeout(r, 30));
    expect(fakeCodex.receivedTurns).toHaveLength(3);
    expect(fakeCodex.receivedTurns[2]?.messages).toHaveLength(2);
    expect(fakeCodex.receivedTurns[2]?.messages?.[1]?.attachments).toHaveLength(1);
    expect(container.queueRepo.getQueue(session.id).batches).toHaveLength(0);

    fakeCodex.controllerAt(2).complete('R3');
    await container.orchestrator.waitForIdle(session.id);

    const turns = container.turnRepo.listBySessionCursor(session.id).turns;
    expect(turns).toHaveLength(3);
    expect(turns[2]?.userMessages).toHaveLength(2);
    expect(turns[2]?.userMessages?.[0]?.text).toBe('Q2 group-a');
    expect(turns[2]?.userMessages?.[1]?.attachments[0]?.name).toBe('spec.md');
  });

  it('pauses queue on stop or failure and resumes explicitly on user action', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-pause-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q2';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), {
      adapters: { codex: fakeCodex.adapter },
    });
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    await container.orchestrator.sendTurn(session.id, { text: 'Run A', attachmentIds: [] });
    await container.orchestrator.enqueueMessage(session.id, { text: 'Waiting B', attachmentIds: [] });
    await container.orchestrator.enqueueMessage(session.id, { text: 'Waiting C', attachmentIds: [] });

    // Manual Stop pauses queue instead of auto-sending B
    await container.orchestrator.interruptSession(session.id);
    await new Promise((r) => setTimeout(r, 20));
    expect(fakeCodex.receivedTurns).toHaveLength(1);
    expect(container.queueRepo.getQueue(session.id).paused).toBe(true);
    expect(container.queueRepo.getQueue(session.id).batches).toHaveLength(2);

    // Explicit resume pops B immediately
    const resRes = await container.app.request(
      authReq(token, `/api/sessions/${session.id}/queue/resume`, { method: 'POST' }),
    );
    expect(resRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(fakeCodex.receivedTurns).toHaveLength(2);
    expect(fakeCodex.receivedTurns[1]?.text).toBe('Waiting B');

    // Failure also pauses C cleanly
    fakeCodex.latestController().fail('boom');
    await new Promise((r) => setTimeout(r, 20));
    expect(fakeCodex.receivedTurns).toHaveLength(2);
    expect(container.queueRepo.getQueue(session.id).paused).toBe(true);
    expect(container.queueRepo.getQueue(session.id).batches).toHaveLength(1);
  });

  it('steers Codex inline without interrupting and interrupts+replaces Antigravity without draining queue', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-steer-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q3';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const fakeAgy = createControllableFakeAdapter({ provider: 'antigravity', nativeSteer: false });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), {
      adapters: { codex: fakeCodex.adapter, antigravity: fakeAgy.adapter },
    });
    cleanups.push(() => container.close());

    // 1. Codex native steer + queued direct-send
    const codexWs = container.workspaceService.createDraftWorkspace({ directoryId: null, provider: 'codex' });
    await container.orchestrator.sendTurn(codexWs.session.id, { text: 'Initial Codex', attachmentIds: [] });
    await new Promise((r) => setTimeout(r, 15));

    const steerRes = await container.app.request(
      authReq(token, `/api/sessions/${codexWs.session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Steer inline', attachmentIds: [] }),
      }),
    );
    expect(steerRes.status).toBe(202);
    const steerBody = (await steerRes.json()) as SendTurnResponse;
    expect(steerBody.steered).toBe(true);
    expect(fakeCodex.receivedSteers).toHaveLength(1);
    expect(fakeCodex.receivedSteers[0]?.text).toBe('Steer inline');
    expect(steerBody.turn.items.some((i) => i.type === 'user_steer' && i.text === 'Steer inline')).toBe(true);

    // Enqueue one item then click direct-send on it -> steers inline and clears queue
    const qState = await container.orchestrator.enqueueMessage(codexWs.session.id, {
      text: 'Direct from queue',
      attachmentIds: [],
    });
    const directRes = await container.app.request(
      authReq(token, `/api/sessions/${codexWs.session.id}/queue/direct-send`, {
        method: 'POST',
        body: JSON.stringify({ messageId: qState.batches[0]!.messages[0]!.id }),
      }),
    );
    expect(directRes.status).toBe(202);
    expect(fakeCodex.receivedSteers).toHaveLength(2);
    expect(container.queueRepo.getQueue(codexWs.session.id).batches).toHaveLength(0);

    fakeCodex.latestController().complete('Codex done');
    await container.orchestrator.waitForIdle(codexWs.session.id);

    // 2. Antigravity interrupts active turn and sends direct message, leaving queued batch intact until completion
    const agyWs = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'gemini-2.5-flash',
      thinkingLevel: 'high',
    });
    await container.orchestrator.sendTurn(agyWs.session.id, { text: 'Agy 1', attachmentIds: [] });
    await new Promise((r) => setTimeout(r, 15));
    await container.orchestrator.enqueueMessage(agyWs.session.id, { text: 'Agy Queued', attachmentIds: [] });

    const agyDirectRes = await container.app.request(
      authReq(token, `/api/sessions/${agyWs.session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Agy Interrupt Direct', attachmentIds: [] }),
      }),
    );
    expect(agyDirectRes.status).toBe(202);
    const agyDirectBody = (await agyDirectRes.json()) as SendTurnResponse;
    expect(agyDirectBody.steered).toBeUndefined();
    expect(fakeAgy.receivedTurns).toHaveLength(2);
    expect(fakeAgy.receivedTurns[1]?.text).toBe('Agy Interrupt Direct');
    expect(container.queueRepo.getQueue(agyWs.session.id).batches).toHaveLength(1);
    expect(container.queueRepo.getQueue(agyWs.session.id).paused).toBe(false);

    // Completing Agy direct turn drains Agy Queued
    fakeAgy.latestController().complete('Agy direct done');
    await new Promise((r) => setTimeout(r, 25));
    expect(fakeAgy.receivedTurns).toHaveLength(3);
    expect(fakeAgy.receivedTurns[2]?.text).toBe('Agy Queued');
    fakeAgy.latestController().complete('Agy queued done');
    await container.orchestrator.waitForIdle(agyWs.session.id);
  });

  it('migrates legacy SQLite tables lacking user_messages_json and user_steer safely', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-db-migrate-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const dbPath = path.join(tmp, 'legacy.db');

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE directories (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, repo_root TEXT, default_ref TEXT, collapsed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
      CREATE TABLE workspaces (id TEXT PRIMARY KEY, directory_id TEXT, primary_session_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, source_path TEXT NOT NULL, repo_root TEXT, default_ref TEXT, worktree_path TEXT, worktree_state TEXT NOT NULL, head_commit_sha TEXT, dirty_files_count INTEGER NOT NULL DEFAULT 0, unreferenced_commits INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER NOT NULL, created_at INTEGER NOT NULL, archived_at INTEGER);
      CREATE TABLE sessions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, kind TEXT NOT NULL, title TEXT NOT NULL, provider TEXT NOT NULL, provider_locked INTEGER NOT NULL DEFAULT 0, model_id TEXT NOT NULL, thinking_level TEXT NOT NULL, provider_session_id TEXT, parent_session_id TEXT, fork_from_turn_id TEXT, anchor_id TEXT, workflow_node_run_id TEXT, status TEXT NOT NULL, turn_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE turns (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, seq INTEGER NOT NULL, user_text TEXT NOT NULL, attachments_json TEXT NOT NULL DEFAULT '[]', provider TEXT NOT NULL, model_id TEXT NOT NULL, thinking_level TEXT NOT NULL, status TEXT NOT NULL, git_head_after TEXT, created_at INTEGER NOT NULL, completed_at INTEGER, UNIQUE (session_id, seq));
      CREATE TABLE turn_items (id TEXT PRIMARY KEY, turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE, seq INTEGER NOT NULL, type TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error')), payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (turn_id, seq));
      INSERT INTO workspaces VALUES ('ws_old', NULL, 'ses_old', 'Old', 'scratch', 'active', '/tmp/old', NULL, NULL, NULL, 'none', NULL, 0, 0, 1, 1, NULL);
      INSERT INTO sessions VALUES ('ses_old', 'ws_old', 'primary', 'Old', 'codex', 1, 'gpt-6.3-astra', 'high', NULL, NULL, NULL, NULL, NULL, 'idle', 1, 1, 1);
      INSERT INTO turns VALUES ('trn_old', 'ses_old', 1, 'legacy prompt', '[]', 'codex', 'gpt-6.3-astra', 'high', 'completed', NULL, 1, 2);
      INSERT INTO turn_items VALUES ('it_old', 'trn_old', 1, 'assistant_text', '{"id":"it_old","seq":1,"type":"assistant_text","text":"legacy reply"}', 1, 2);
    `);
    legacy.close();

    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, dbPath, token: 'tok-m' }));
    cleanups.push(() => container.close());

    // Legacy row remains intact and inserting user_steer now succeeds
    const turns = container.turnRepo.listBySessionCursor('ses_old').turns;
    expect(turns).toHaveLength(1);
    expect(turns[0]?.userText).toBe('legacy prompt');
    expect(() =>
      container.turnRepo.upsertTurnItemsBatch('trn_old', [
        { id: 'str_new', seq: 2, type: 'user_steer', text: 'steered', attachments: [] },
      ]),
    ).not.toThrow();
  });

  it('auto-dispatches idle unpaused enqueue and submits pending annotations', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-idle-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q-idle';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), { adapters: { codex: fakeCodex.adapter } });
    cleanups.push(() => container.close());
    const { session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    await container.orchestrator.sendTurn(session.id, { text: 'Turn 1', attachmentIds: [] });
    fakeCodex.controllerAt(0).complete('Done 1');
    await container.orchestrator.waitForIdle(session.id);
    const turn1 = container.turnRepo.listBySessionCursor(session.id).turns[0]!;
    const { annotation: ann } = container.annotationService.create(session.id, {
      anchor: { turnId: turn1.id, itemId: turn1.items[0]!.id, quote: 'Done 1', prefix: '', suffix: '', startOffset: 0, endOffset: 6 },
      comment: 'Follow up',
    });

    const res = await container.app.request(authReq(token, `/api/sessions/${session.id}/queue`, { method: 'POST', body: JSON.stringify({ text: 'Idle queued', attachmentIds: [], annotationIds: [ann.id] }) }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as SessionQueueResponse;
    expect(body.batches).toEqual([]);
    expect(body.paused).toBe(false);
    expect(fakeCodex.receivedTurns).toHaveLength(2);
    expect(fakeCodex.receivedTurns[1]?.text).toContain('Idle queued');
    expect(container.annotationRepo.findById(ann.id)?.status).toBe('submitted');

    fakeCodex.controllerAt(1).complete('Done 2');
    await container.orchestrator.waitForIdle(session.id);
  });

  it('keeps enqueue paused when idle queue is already paused', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-idle-paused-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q-paused';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), { adapters: { codex: fakeCodex.adapter } });
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    await container.orchestrator.sendTurn(session.id, { text: 'Run A', attachmentIds: [] });
    await container.orchestrator.enqueueMessage(session.id, { text: 'Waiting B', attachmentIds: [] });
    await container.orchestrator.interruptSession(session.id);

    const res = await container.app.request(authReq(token, `/api/sessions/${session.id}/queue`, { method: 'POST', body: JSON.stringify({ text: 'Waiting C', attachmentIds: [] }) }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as SessionQueueResponse;
    expect(body.paused).toBe(true);
    expect(body.batches).toHaveLength(2);
    expect(fakeCodex.receivedTurns).toHaveLength(1);
  });

  it('restores failed idle auto-dispatch to paused queue and serializes concurrent idle enqueues', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-queue-idle-race-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-q-race';
    const fakeCodex = createControllableFakeAdapter({ provider: 'codex', nativeSteer: true });
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token }), { adapters: { codex: fakeCodex.adapter } });
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    let failPrep = true;
    const prepStarted = Promise.withResolvers<void>();
    const releasePrep = Promise.withResolvers<void>();
    container.orchestrator.setHooks({
      prepareExecutionWorkspace: async (ws) => {
        if (failPrep) throw new Error('prep boom');
        prepStarted.resolve();
        await releasePrep.promise;
        return { workspace: ws };
      },
    });

    const failed = await container.orchestrator.enqueueMessage(session.id, { text: 'Retry me', attachmentIds: [] });
    expect(failed.paused).toBe(true);
    expect(failed.batches).toHaveLength(1);
    expect(failed.batches[0]?.messages[0]?.text).toBe('Retry me');

    failPrep = false;
    await container.orchestrator.replaceQueue(session.id, { batches: [], paused: false });
    const p1 = container.orchestrator.enqueueMessage(session.id, { text: 'First', attachmentIds: [] });
    await prepStarted.promise;
    const p2 = container.orchestrator.enqueueMessage(session.id, { text: 'Second', attachmentIds: [] });
    releasePrep.resolve();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.batches).toEqual([]);
    expect(r2.batches).toHaveLength(1);
    expect(r2.batches[0]?.messages[0]?.text).toBe('Second');
    expect(fakeCodex.receivedTurns).toHaveLength(1);
    expect(fakeCodex.receivedTurns[0]?.text).toBe('First');

    fakeCodex.controllerAt(0).complete('Done 1');
    await new Promise((r) => setTimeout(r, 30));
    expect(fakeCodex.receivedTurns).toHaveLength(2);
    expect(fakeCodex.receivedTurns[1]?.text).toBe('Second');
    fakeCodex.controllerAt(1).complete('Done 2');
    await container.orchestrator.waitForIdle(session.id);
  });
});
