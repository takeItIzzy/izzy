import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { DaemonDatabase } from '../db/database';
import { TurnRepo } from '../db/repos/turnRepo';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

async function callMcpRpc(
  endpointUrl: string,
  token: string,
  method: string,
  params: unknown,
  id = 1,
): Promise<{ status: number; json: any }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

describe('session_ref migration and send_to_session MCP persistence', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('migrates legacy turn_items CHECK constraint to allow session_ref and keeps it visible in turn summary', () => {
    const tmpDir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'izzy-sref-mig-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        directory_id TEXT,
        primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        source_path TEXT NOT NULL,
        repo_root TEXT,
        default_ref TEXT,
        worktree_path TEXT,
        worktree_state TEXT NOT NULL,
        head_commit_sha TEXT,
        dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_locked INTEGER NOT NULL DEFAULT 0,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        provider_session_id TEXT,
        parent_session_id TEXT,
        fork_from_turn_id TEXT,
        anchor_id TEXT,
        workflow_node_run_id TEXT,
        status TEXT NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        user_text TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        status TEXT NOT NULL,
        git_head_after TEXT,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        UNIQUE (session_id, seq)
      );
      CREATE TABLE turn_items (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input', 'task_ref', 'workflow_run_ref')),
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (turn_id, seq)
      );
      INSERT INTO workspaces (id, primary_session_id, title, kind, status, source_path, worktree_state, last_used_at, created_at)
        VALUES ('ws_1', 'ses_1', 'Legacy', 'scratch', 'active', '/tmp/legacy', 'none', 100, 100);
      INSERT INTO sessions (id, workspace_id, kind, title, provider, model_id, thinking_level, status, created_at, updated_at)
        VALUES ('ses_1', 'ws_1', 'primary', 'Main', 'codex', 'gpt-6.3-astra', 'high', 'idle', 100, 100);
      INSERT INTO turns (id, session_id, seq, user_text, provider, model_id, thinking_level, status, created_at, completed_at)
        VALUES ('trn_1', 'ses_1', 1, 'hi', 'codex', 'gpt-6.3-astra', 'high', 'completed', 100, 200);
      INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
        VALUES
          ('tc_1', 'trn_1', 0, 'tool_call', '{"id":"tc_1","seq":0,"type":"tool_call","tool":{"id":"tc_1","name":"send_to_session","summary":"sent","status":"done"}}', 110, 110),
          ('txt_1', 'trn_1', 1, 'assistant_text', '{"id":"txt_1","seq":1,"type":"assistant_text","text":"kept"}', 120, 120);
    `);
    raw.close();

    const db = new DaemonDatabase(dbPath);
    try {
      const turnRepo = new TurnRepo(db);
      turnRepo.appendTurnItem(
        'trn_1',
        { id: 'sref_trn_1_ses_b', seq: 2, type: 'session_ref', sessionId: 'ses_b' },
        150,
      );
      const compactPage = turnRepo.listBySessionCursorSummary('ses_1', undefined, 5);
      const turn = compactPage.turns[0]!;
      expect(turn.items.map((i) => i.type)).toEqual(['assistant_text', 'session_ref']);
      expect(turn.collapsedTrace?.toolCallCount).toBe(1);
    } finally {
      db.close();
      fsSync.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists deduplicated session_ref on successful send_to_session and skips on failure', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-sref-'));
    let releaseCaller!: () => void;
    const callerReady = new Promise<void>((resolve) => {
      releaseCaller = resolve;
    });
    let callerStarted!: () => void;
    const waitCallerStarted = new Promise<void>((resolve) => {
      callerStarted = resolve;
    });

    const model: ModelDescriptor = {
      id: 'gemini-2.5-pro',
      provider: 'antigravity',
      label: 'Gemini 2.5 Pro',
      familyLabel: 'Antigravity',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    };

    const adapter: ProviderAdapter = {
      id: 'antigravity',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: true,
        nativeImageInput: false,
        nativeSteer: false,
      },
      checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'antigravity',
        providerSessionId: `ps_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn(_handle, input) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          if (input.text.includes('HOLD_CALLER')) {
            q.push({ type: 'assistant_delta', itemId: 'm_a', delta: 'delegating' });
            callerStarted();
            await callerReady;
          } else {
            q.push({ type: 'assistant_delta', itemId: 'm_b', delta: 'done' });
          }
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const config = loadDaemonConfig({ izzyHome: tmp, port: 0, token: 'tok' });
    const container: DaemonContainer = createDaemonContainer(config, {
      adapters: { antigravity: adapter, codex: adapter },
    });
    cleanups.push(async () => {
      releaseCaller();
      await container.orchestrator.shutdownAll();
      await container.close();
      await fs.rm(tmp, { recursive: true, force: true });
    });

    await container.mcpBridge.start();
    await container.modelCatalogService.refreshAll('antigravity');

    const createdA = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    const createdB = await container.orchestrator.createAndSendPrimarySession(
      createdA.workspace.id,
      {
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
        text: 'init B',
        attachmentIds: [],
      },
    );
    await container.orchestrator.waitForIdle(createdB.session.id);

    const sesA = createdA.session;
    const sesB = createdB.session;
    const conn = container.mcpBridge.issueSessionConnection(sesA.id, createdA.workspace.id, 'primary')!;

    await container.orchestrator.sendTurn(sesA.id, { text: 'HOLD_CALLER', attachmentIds: [] });
    await waitCallerStarted;

    // Failure call writes no session_ref
    const failRes = await callMcpRpc(conn.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: 'ses_does_not_exist', message: 'hello' },
    });
    expect(failRes.json.result.isError).toBe(true);

    // Two successful sends to same target session B deduplicate to a single session_ref
    const ok1 = await callMcpRpc(conn.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: sesB.id, message: 'first', mode: 'async' },
    });
    expect(ok1.json.result.isError).toBeFalsy();
    await container.orchestrator.waitForIdle(sesB.id);

    const ok2 = await callMcpRpc(conn.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: sesB.id, message: 'second', mode: 'async' },
    });
    expect(ok2.json.result.isError).toBeFalsy();
    await container.orchestrator.waitForIdle(sesB.id);

    releaseCaller();
    await container.orchestrator.waitForIdle(sesA.id);

    const turns = container.turnRepo.listBySessionCursor(sesA.id, undefined, 5).turns;
    const refs = turns[0]!.items.filter((i) => i.type === 'session_ref');
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ type: 'session_ref', sessionId: sesB.id });
  });

  it('persists session_ref immediately on default mode=wait before target session finishes', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-sref-wait-'));
    let releaseCaller!: () => void;
    const callerReady = new Promise<void>((resolve) => {
      releaseCaller = resolve;
    });
    let callerStarted!: () => void;
    const waitCallerStarted = new Promise<void>((resolve) => {
      callerStarted = resolve;
    });
    let releaseTarget!: () => void;
    const targetReady = new Promise<void>((resolve) => {
      releaseTarget = resolve;
    });
    let targetStarted!: () => void;
    const waitTargetStarted = new Promise<void>((resolve) => {
      targetStarted = resolve;
    });

    const model: ModelDescriptor = {
      id: 'gemini-2.5-pro',
      provider: 'antigravity',
      label: 'Gemini 2.5 Pro',
      familyLabel: 'Antigravity',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    };

    const adapter: ProviderAdapter = {
      id: 'antigravity',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: true,
        nativeImageInput: false,
        nativeSteer: false,
      },
      checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'antigravity',
        providerSessionId: `ps_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn(_handle, input) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          if (input.text.includes('HOLD_CALLER')) {
            q.push({ type: 'assistant_delta', itemId: 'm_a', delta: 'waiting' });
            callerStarted();
            await callerReady;
          } else if (input.text.includes('HOLD_TARGET')) {
            q.push({ type: 'assistant_delta', itemId: 'm_b', delta: 'working' });
            targetStarted();
            await targetReady;
          } else {
            q.push({ type: 'assistant_delta', itemId: 'm_init', delta: 'ready' });
          }
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const config = loadDaemonConfig({ izzyHome: tmp, port: 0, token: 'tok' });
    const container: DaemonContainer = createDaemonContainer(config, {
      adapters: { antigravity: adapter, codex: adapter },
    });
    cleanups.push(async () => {
      releaseTarget();
      releaseCaller();
      await container.orchestrator.shutdownAll();
      await container.close();
      await fs.rm(tmp, { recursive: true, force: true });
    });

    await container.mcpBridge.start();
    await container.modelCatalogService.refreshAll('antigravity');

    const createdA = container.workspaceService.createDraftWorkspace({
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    const createdB = await container.orchestrator.createAndSendPrimarySession(
      createdA.workspace.id,
      {
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
        text: 'init B',
        attachmentIds: [],
      },
    );
    await container.orchestrator.waitForIdle(createdB.session.id);

    const sesA = createdA.session;
    const sesB = createdB.session;
    const conn = container.mcpBridge.issueSessionConnection(sesA.id, createdA.workspace.id, 'primary')!;

    let sawSessionRefUpsert = false;
    container.eventBus.subscribe((event) => {
      if (
        event.type === 'turn_item_upsert' &&
        event.sessionId === sesA.id &&
        event.item.type === 'session_ref' &&
        event.item.sessionId === sesB.id
      ) {
        sawSessionRefUpsert = true;
      }
    });

    await container.orchestrator.sendTurn(sesA.id, { text: 'HOLD_CALLER', attachmentIds: [] });
    await waitCallerStarted;

    // Default mode (omitted -> 'wait'): RPC stays pending until target session B completes.
    let rpcSettled = false;
    const rpcPromise = callMcpRpc(conn.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: sesB.id, message: 'HOLD_TARGET' },
    }).then((res) => {
      rpcSettled = true;
      return res;
    });

    await waitTargetStarted;
    for (let i = 0; i < 40 && !sawSessionRefUpsert; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }

    expect(rpcSettled).toBe(false);
    expect(sawSessionRefUpsert).toBe(true);
    const inFlightTurns = container.turnRepo.listBySessionCursor(sesA.id, undefined, 5).turns;
    expect(inFlightTurns[0]!.items.filter((i) => i.type === 'session_ref')).toMatchObject([
      { type: 'session_ref', sessionId: sesB.id },
    ]);

    releaseTarget();
    const waitRes = await rpcPromise;
    expect(waitRes.json.result.isError).toBeFalsy();
    expect(waitRes.json.result.structuredContent?.delivery ?? JSON.parse(waitRes.json.result.content[0].text).delivery).toBe('completed');

    releaseCaller();
    await container.orchestrator.waitForIdle(sesA.id);

    const finalTurns = container.turnRepo.listBySessionCursor(sesA.id, undefined, 5).turns;
    const refs = finalTurns[0]!.items.filter((i) => i.type === 'session_ref');
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ type: 'session_ref', sessionId: sesB.id });
  });
});
