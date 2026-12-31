import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import type { BootstrapResponse, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { DaemonDatabase } from '../db/database';
import { attachWsUpgrade } from '../http/wsHub';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

function makeAuthHeaders(token = 'read-sync-tok') {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function makeEchoAdapter(id: 'codex' | 'antigravity' = 'codex'): ProviderAdapter {
  return {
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
      return [
        {
          id: 'gpt-6.3-astra',
          label: 'GPT 6.3 Astra',
          familyLabel: 'GPT 6.3 Astra',
          provider: id,
          defaultThinking: 'high',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          supportsVision: false,
        },
      ];
    },
    async openSession(input) {
      return {
        provider: id,
        providerSessionId: input.resumeProviderSessionId ?? `ps_${id}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_h, input) {
      const queue = createAsyncEventQueue<CanonicalProviderEvent>();
      queue.push({ type: 'assistant_delta', itemId: 'm1', delta: `ok:${input.text}` });
      queue.push({ type: 'turn_completed' });
      queue.finish();
      return queue;
    },
    async interruptTurn() {},
    async closeSession() {},
  };
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

function waitForEvent<T extends ServerWsEvent['type']>(
  events: ServerWsEvent[],
  type: T,
  predicate?: (e: Extract<ServerWsEvent, { type: T }>) => boolean,
  timeoutMs = 3_000,
): Promise<Extract<ServerWsEvent, { type: T }>> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const found = events.find(
        (e): e is Extract<ServerWsEvent, { type: T }> =>
          e.type === type && (!predicate || predicate(e as Extract<ServerWsEvent, { type: T }>)),
      );
      if (found) {
        resolve(found);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting for WS event "${type}"`));
        return;
      }
      setTimeout(check, 15);
    };
    check();
  });
}

describe('Cross-device read-state synchronization', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];
  const servers: http.Server[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.close();
    for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
    for (const c of containers.splice(0)) await c.close();
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function setupWithWs() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-read-sync-'));
    tempDirs.push(dir);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'read-sync-tok' });
    const container = createDaemonContainer(config, {
      adapters: { codex: makeEchoAdapter('codex'), antigravity: makeEchoAdapter('antigravity') },
      tailscaleDetector: { detectHttpsOrigin: async () => null },
    });
    containers.push(container);
    await container.mcpBridge.start();

    const server = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    attachWsUpgrade(server, container.eventBus, container.mobileAuthService);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    servers.push(server);
    const { port } = server.address() as AddressInfo;

    const connectClient = async () => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=read-sync-tok`);
      sockets.push(ws);
      const events: ServerWsEvent[] = [];
      ws.on('message', (raw) => {
        events.push(JSON.parse(raw.toString('utf8')) as ServerWsEvent);
      });
      await waitForOpen(ws);
      return { ws, events };
    };

    return { container, connectClient };
  }

  it('migrates legacy DBs without watermark columns and initializes existing history as read', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-read-mig-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy.sqlite');

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, directory_id TEXT, primary_session_id TEXT NOT NULL,
        active_session_id TEXT, title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
        source_path TEXT NOT NULL, repo_root TEXT, default_ref TEXT, worktree_path TEXT,
        worktree_state TEXT NOT NULL, head_commit_sha TEXT, dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL, archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
        provider TEXT NOT NULL, provider_locked INTEGER NOT NULL DEFAULT 0, model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL, provider_session_id TEXT, parent_session_id TEXT,
        fork_from_turn_id TEXT, anchor_id TEXT, workflow_node_run_id TEXT, status TEXT NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0, opened_at INTEGER NOT NULL DEFAULT 0,
        closed_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE turns (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL, user_text TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]', provider TEXT NOT NULL, model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL, status TEXT NOT NULL, git_head_after TEXT,
        created_at INTEGER NOT NULL, completed_at INTEGER
      );
      CREATE TABLE butler_config (
        id TEXT PRIMARY KEY, provider TEXT NOT NULL, model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL, rolling_summary TEXT NOT NULL DEFAULT '',
        summarized_through_seq INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
      );
      CREATE TABLE butler_entries (
        id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE, role TEXT NOT NULL, segment_id TEXT,
        provider TEXT, model_id TEXT, thinking_level TEXT, status TEXT, user_text TEXT,
        bubbles_json TEXT NOT NULL DEFAULT '[]', steps_json TEXT NOT NULL DEFAULT '[]',
        entity_refs_json TEXT NOT NULL DEFAULT '[]', live_status TEXT, error_message TEXT,
        created_at INTEGER NOT NULL, completed_at INTEGER
      );
      INSERT INTO workspaces VALUES ('ws_1', NULL, 'ses_1', 'ses_1', 'Legacy', 'scratch', 'active', '/tmp', NULL, NULL, NULL, 'none', NULL, 0, 0, 1, 1, NULL);
      INSERT INTO sessions VALUES ('ses_1', 'ws_1', 'primary', 'Main', 'codex', 1, 'm', 'high', NULL, NULL, NULL, NULL, NULL, 'idle', 2, 1, NULL, 1, 2);
      INSERT INTO turns VALUES ('t1', 'ses_1', 1, 'hi', '[]', 'codex', 'm', 'high', 'completed', NULL, 1, 2);
      INSERT INTO turns VALUES ('t2', 'ses_1', 2, 'hi2', '[]', 'codex', 'm', 'high', 'completed', NULL, 3, 4);
      INSERT INTO turns VALUES ('t3', 'ses_1', 3, 'hi3', '[]', 'codex', 'm', 'high', 'failed', NULL, 5, 6);
      INSERT INTO butler_config VALUES ('default', 'codex', 'm', 'high', '', 0, 1);
      INSERT INTO butler_entries VALUES ('b1', 4, 'user', NULL, NULL, NULL, NULL, NULL, 'hi', '[]', '[]', '[]', NULL, NULL, 1, NULL);
      INSERT INTO butler_entries VALUES ('b2', 5, 'assistant', 's', 'codex', 'm', 'high', 'completed', NULL, '[]', '[]', '[]', NULL, NULL, 2, 3);
    `);
    legacy.close();

    const migrated = new DaemonDatabase(dbPath);
    try {
      const ses = migrated.sqlite
        .prepare('SELECT last_completed_turn_seq, last_read_turn_seq FROM sessions WHERE id = ?')
        .get('ses_1') as { last_completed_turn_seq: number; last_read_turn_seq: number };
      expect(ses).toEqual({ last_completed_turn_seq: 2, last_read_turn_seq: 2 });

      const bc = migrated.sqlite
        .prepare('SELECT latest_notifiable_seq, last_read_entry_seq FROM butler_config WHERE id = ?')
        .get('default') as { latest_notifiable_seq: number; last_read_entry_seq: number };
      expect(bc).toEqual({ latest_notifiable_seq: 5, last_read_entry_seq: 5 });
    } finally {
      migrated.close();
    }
  });

  it('syncs session read state over WS, clamps out-of-range seqs, skips duplicates, and preserves turn ETag/updatedAt', async () => {
    const { container, connectClient } = await setupWithWs();
    const headers = makeAuthHeaders();

    const createRes = await container.app.request('/api/workspaces', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        directoryId: null,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: { id: string } };

    const clientA = await connectClient();
    const clientB = await connectClient();

    const turnRes = await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'hello' }),
    });
    expect(turnRes.status).toBe(202);
    const finished = await waitForEvent(clientB.events, 'turn_finished');
    expect(finished.turnSeq).toBe(1);

    const bootBefore = (await (
      await container.app.request('/api/bootstrap', { headers })
    ).json()) as BootstrapResponse;
    const sesBefore = bootBefore.sessions.find((s) => s.id === session.id)!;
    expect(sesBefore.lastCompletedTurnSeq).toBe(1);
    expect(sesBefore.lastReadTurnSeq).toBe(0);

    const turnsRes = await container.app.request(`/api/sessions/${session.id}/turns`, { headers });
    expect(turnsRes.status).toBe(200);
    const etag = turnsRes.headers.get('etag');
    expect(etag).toBeTruthy();

    clientA.ws.send(
      JSON.stringify({ type: 'mark_session_read', sessionId: session.id, upToTurnSeq: 99 }),
    );
    const readEvtA = await waitForEvent(clientA.events, 'session_read_updated');
    const readEvtB = await waitForEvent(clientB.events, 'session_read_updated');
    expect(readEvtA.lastReadTurnSeq).toBe(1);
    expect(readEvtB.lastReadTurnSeq).toBe(1);

    // Duplicate send must not produce another broadcast
    const countBefore = clientB.events.filter((e) => e.type === 'session_read_updated').length;
    clientA.ws.send(
      JSON.stringify({ type: 'mark_session_read', sessionId: session.id, upToTurnSeq: 1 }),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(clientB.events.filter((e) => e.type === 'session_read_updated').length).toBe(countBefore);

    const bootAfter = (await (
      await container.app.request('/api/bootstrap', { headers })
    ).json()) as BootstrapResponse;
    const sesAfter = bootAfter.sessions.find((s) => s.id === session.id)!;
    expect(sesAfter.lastReadTurnSeq).toBe(1);
    expect(sesAfter.updatedAt).toBe(sesBefore.updatedAt);

    const cachedTurnsRes = await container.app.request(`/api/sessions/${session.id}/turns`, {
      headers: { ...headers, 'If-None-Match': etag! },
    });
    expect(cachedTurnsRes.status).toBe(304);
  });

  it('syncs Butler read watermark over WS without duplicate broadcasts', async () => {
    const { container, connectClient } = await setupWithWs();
    const headers = makeAuthHeaders();
    const clientA = await connectClient();
    const clientB = await connectClient();

    const sendRes = await container.app.request('/api/butler/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'status?' }),
    });
    expect(sendRes.status).toBe(201);
    await container.butlerOrchestrator.waitForIdle();

    const patched = await waitForEvent(
      clientB.events,
      'butler_entry_patched',
      (e) => e.patch.status === 'completed',
    );
    expect(patched.latestNotifiableSeq).toBeGreaterThan(0);

    const bootBefore = (await (
      await container.app.request('/api/bootstrap', { headers })
    ).json()) as BootstrapResponse;
    expect(bootBefore.butlerSummary?.latestNotifiableSeq).toBe(patched.latestNotifiableSeq);
    expect(bootBefore.butlerSummary?.lastReadEntrySeq).toBe(0);

    clientA.ws.send(
      JSON.stringify({ type: 'mark_butler_read', upToEntrySeq: patched.latestNotifiableSeq! }),
    );
    const readA = await waitForEvent(clientA.events, 'butler_read_updated');
    const readB = await waitForEvent(clientB.events, 'butler_read_updated');
    expect(readA.lastReadEntrySeq).toBe(patched.latestNotifiableSeq);
    expect(readB.lastReadEntrySeq).toBe(patched.latestNotifiableSeq);

    const countBefore = clientB.events.filter((e) => e.type === 'butler_read_updated').length;
    clientA.ws.send(
      JSON.stringify({ type: 'mark_butler_read', upToEntrySeq: patched.latestNotifiableSeq! }),
    );
    await new Promise((r) => setTimeout(r, 80));
    expect(clientB.events.filter((e) => e.type === 'butler_read_updated').length).toBe(countBefore);

    const bootAfter = (await (
      await container.app.request('/api/bootstrap', { headers })
    ).json()) as BootstrapResponse;
    expect(bootAfter.butlerSummary?.lastReadEntrySeq).toBe(patched.latestNotifiableSeq);
  });

  it('aligns last_read_turn_seq on workspace archive and session tab close', async () => {
    const { container } = await setupWithWs();
    const headers = makeAuthHeaders();

    const createRes = await container.app.request('/api/workspaces', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        directoryId: null,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      }),
    });
    const { workspace, session } = (await createRes.json()) as {
      workspace: { id: string };
      session: { id: string };
    };

    const runRes = await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'work' }),
    });
    expect(runRes.status).toBe(202);
    await new Promise((r) => setTimeout(r, 120));
    expect(container.sessionRepo.findById(session.id)?.lastCompletedTurnSeq).toBe(1);
    expect(container.sessionRepo.findById(session.id)?.lastReadTurnSeq).toBe(0);

    const archiveRes = await container.app.request(`/api/workspaces/${workspace.id}/archive`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ forceDiscardDirty: true }),
    });
    expect(archiveRes.status).toBe(200);
    expect(container.sessionRepo.findById(session.id)?.lastReadTurnSeq).toBe(1);

    // Tab close alignment on another workspace
    const createRes2 = await container.app.request('/api/workspaces', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        directoryId: null,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      }),
    });
    const { session: ses2 } = (await createRes2.json()) as { session: { id: string } };
    await container.app.request(`/api/sessions/${ses2.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'work2' }),
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(container.sessionRepo.findById(ses2.id)?.lastReadTurnSeq).toBe(0);

    const closeRes = await container.app.request(`/api/sessions/${ses2.id}/close`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ scope: 'single' }),
    });
    expect(closeRes.status).toBe(200);
    expect(container.sessionRepo.findById(ses2.id)?.lastReadTurnSeq).toBe(1);
  });

  it('tracks unread and read watermarks only for open workflow_node tabs, not closed auto nodes', async () => {
    const { container } = await setupWithWs();
    const createRes = await container.app.request('/api/workspaces', {
      method: 'POST',
      headers: makeAuthHeaders(),
      body: JSON.stringify({
        directoryId: null,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      }),
    });
    const { workspace } = (await createRes.json()) as { workspace: { id: string } };
    const now = Date.now();
    const openNode = container.sessionRepo.insert({
      id: 'ses_wf_open',
      workspaceId: workspace.id,
      kind: 'workflow_node',
      title: 'Open Node',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      workflowNodeRunId: 'wfr_1:n1',
      status: 'idle',
      turnCount: 0,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const closedNode = container.sessionRepo.insert({
      id: 'ses_wf_closed',
      workspaceId: workspace.id,
      kind: 'workflow_node',
      title: 'Closed Auto Node',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      workflowNodeRunId: 'wfr_1:n2',
      status: 'idle',
      turnCount: 0,
      openedAt: now,
      closedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    container.sessionRepo.markTurnCompleted(openNode.id, 'idle', 2, now + 10);
    container.sessionRepo.markTurnCompleted(closedNode.id, 'idle', 2, now + 10);
    expect(container.sessionRepo.findById(openNode.id)?.lastCompletedTurnSeq).toBe(2);
    expect(container.sessionRepo.findById(closedNode.id)?.lastCompletedTurnSeq).toBe(0);

    expect(container.sessionRepo.markRead(openNode.id, 1)).toBe(1);
    expect(container.sessionRepo.findById(openNode.id)?.lastReadTurnSeq).toBe(1);

    container.sessionRepo.markWorkspaceRead(workspace.id);
    expect(container.sessionRepo.findById(openNode.id)?.lastReadTurnSeq).toBe(2);
  });
});
