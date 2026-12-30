import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CloseSessionResponse,
  CreateWorkspaceResponse,
  ModelDescriptor,
  PatchSessionResponse,
  PatchWorkspaceResponse,
  ReopenSessionResponse,
  SendTurnResponse,
  ServerWsEvent,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { DaemonDatabase } from '../db/database';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

const execFileAsync = promisify(execFile);

function makeAuthReq(token: string, urlPath: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

function makeConcurrentHarness() {
  const openedInputs: OpenProviderSessionInput[] = [];
  const releaseGates = new Map<string, () => void>();
  const thrToProduct = new Map<string, string>();
  let holdTurns = false;

  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'ChatGPT / Codex',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: true,
  };

  const adapter: ProviderAdapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => {
      openedInputs.push(input);
      const thr = `thr_${input.productSessionId}`;
      thrToProduct.set(thr, input.productSessionId);
      return {
        provider: 'codex',
        providerSessionId: thr,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle: ProviderSessionHandle, input: ProviderTurnInput) {
      const productId = thrToProduct.get(handle.providerSessionId) ?? handle.providerSessionId;
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (holdTurns) {
          await new Promise<void>((resolve) => {
            releaseGates.set(productId, resolve);
          });
        }
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: `Done:${input.text}` });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return {
    adapter,
    openedInputs,
    setHoldTurns: (v: boolean) => {
      holdTurns = v;
    },
    releaseSession: (sessionId: string) => {
      const fn = releaseGates.get(sessionId);
      releaseGates.delete(sessionId);
      fn?.();
    },
  };
}

async function initGitRepo(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.email', 'test@izzy.local'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.name', 'Izzy Test'], { cwd: dir });
  await fs.writeFile(path.join(dir, 'README.md'), '# Repo\n', 'utf8');
  await execFileAsync('git', ['add', '.'], { cwd: dir });
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: dir });
}

describe('Daemon Multi-Session Lifecycle, Concurrency, and Migrations', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('migrates legacy schema idempotently and preserves NULL active_session_id across restarts', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-multi-mig-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const dbPath = path.join(tmp, 'legacy.db');

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, directory_id TEXT, primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, source_path TEXT NOT NULL,
        repo_root TEXT, default_ref TEXT, worktree_path TEXT, worktree_state TEXT NOT NULL,
        head_commit_sha TEXT, dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL, archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
        provider TEXT NOT NULL, provider_locked INTEGER NOT NULL DEFAULT 0, model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL, provider_session_id TEXT, parent_session_id TEXT,
        fork_from_turn_id TEXT, anchor_id TEXT, workflow_node_run_id TEXT,
        status TEXT NOT NULL, turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO workspaces (id, primary_session_id, title, kind, status, source_path, worktree_state, last_used_at, created_at)
        VALUES ('ws_1', 'ses_p1', 'Legacy WS', 'scratch', 'active', '/tmp/ws1', 'none', 100, 100);
      INSERT INTO sessions (id, workspace_id, kind, title, provider, model_id, thinking_level, status, created_at, updated_at)
        VALUES
          ('ses_p1', 'ws_1', 'primary', 'Legacy WS', 'codex', 'gpt-6.3-astra', 'high', 'idle', 100, 100),
          ('ses_s1', 'ws_1', 'side', 'Side Q', 'codex', 'gpt-6.3-astra', 'high', 'idle', 150, 150);
    `);
    legacy.close();

    const db1 = new DaemonDatabase(dbPath);
    const wsAfter1 = db1.sqlite
      .prepare('SELECT active_session_id FROM workspaces WHERE id = ?')
      .get('ws_1') as { active_session_id: string | null };
    const sideAfter1 = db1.sqlite
      .prepare('SELECT parent_session_id, opened_at FROM sessions WHERE id = ?')
      .get('ses_s1') as { parent_session_id: string | null; opened_at: number };
    expect(wsAfter1.active_session_id).toBe('ses_p1');
    expect(sideAfter1.parent_session_id).toBe('ses_p1');
    expect(sideAfter1.opened_at).toBe(150);

    // Hot query index plan checks
    const openPlan = (
      db1.sqlite
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM sessions WHERE workspace_id = ? AND kind = 'primary' AND closed_at IS NULL ORDER BY opened_at ASC, created_at ASC",
        )
        .all('ws_1') as Array<{ detail?: string }>
    )
      .map((r) => r.detail ?? '')
      .join(' ');
    expect(openPlan).toMatch(/idx_sessions_ws_open/i);

    // Simulate closing all tabs -> active_session_id = NULL, restart must keep NULL
    db1.sqlite.prepare('UPDATE workspaces SET active_session_id = NULL WHERE id = ?').run('ws_1');
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    try {
      const wsAfter2 = db2.sqlite
        .prepare('SELECT active_session_id FROM workspaces WHERE id = ?')
        .get('ws_1') as { active_session_id: string | null };
      expect(wsAfter2.active_session_id).toBeNull();
    } finally {
      db2.close();
    }
  });

  it('supports atomic multi-tab creation, concurrent runs, decoupled renames, close/reopen lifecycle, and parent-scoped sidechat', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-multi-http-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-multi';
    const fake = makeConcurrentHarness();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
      { adapters: { codex: fake.adapter } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();

    const published: ServerWsEvent[] = [];
    const origPub = container.eventBus.publish.bind(container.eventBus);
    container.eventBus.publish = (p) => {
      const evt = origPub(p);
      published.push(evt);
      return evt;
    };

    // 1. Create workspace (auto creates Tab 1)
    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: null }),
      }),
    );
    const created = (await wsRes.json()) as CreateWorkspaceResponse;
    const wsId = created.workspace.id;
    const tab1 = created.session;
    expect(created.workspace.activeSessionId).toBe(tab1.id);
    expect(tab1.openedAt).toBeGreaterThan(0);

    // Send first turn on Tab 1 -> derives both initial workspace & session titles
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab1.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'First tab topic', attachmentIds: [] }),
      }),
    );
    await container.orchestrator.waitForIdle(tab1.id);
    expect(container.workspaceRepo.findById(wsId)!.title).toBe('First tab topic');
    expect(container.sessionRepo.findById(tab1.id)!.title).toBe('First tab topic');

    // 2. Rename workspace -> does NOT overwrite session title; rename session -> does NOT overwrite workspace title
    const patchWsRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Workspace Renamed' }),
      }),
    );
    expect(patchWsRes.status).toBe(200);
    expect(((await patchWsRes.json()) as PatchWorkspaceResponse).workspace.title).toBe(
      'Workspace Renamed',
    );
    expect(container.sessionRepo.findById(tab1.id)!.title).toBe('First tab topic');

    const patchSesRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab1.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Tab 1 Custom' }),
      }),
    );
    expect(patchSesRes.status).toBe(200);
    expect(((await patchSesRes.json()) as PatchSessionResponse).session.title).toBe('Tab 1 Custom');
    expect(container.workspaceRepo.findById(wsId)!.title).toBe('Workspace Renamed');

    // 3. Create Tab 2 & Tab 3 atomically -> leaves workspace title untouched, updates activeSessionId
    const t2Res = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: 'Second tab task',
        }),
      }),
    );
    expect(t2Res.status).toBe(202);
    const tab2 = ((await t2Res.json()) as SendTurnResponse).session;
    await container.orchestrator.waitForIdle(tab2.id);
    expect(tab2.title).toBe('Second tab task');
    expect(container.workspaceRepo.findById(wsId)!.title).toBe('Workspace Renamed');
    expect(container.workspaceRepo.findById(wsId)!.activeSessionId).toBe(tab2.id);

    const t3Res = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: 'Third tab task',
        }),
      }),
    );
    const tab3 = ((await t3Res.json()) as SendTurnResponse).session;
    await container.orchestrator.waitForIdle(tab3.id);

    // 4. Concurrent execution on Tab 1 & Tab 2 + closing active Tab 2 while running does NOT interrupt it
    fake.setHoldTurns(true);
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab1.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Concurrent 1', attachmentIds: [] }),
      }),
    );
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab2.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'Concurrent 2', attachmentIds: [] }),
      }),
    );
    expect(container.orchestrator.isSessionRunning(tab1.id)).toBe(true);
    expect(container.orchestrator.isSessionRunning(tab2.id)).toBe(true);

    // Focus Tab 2 then close Tab 2 ('single') -> adjacent right Tab 3 becomes active; Tab 2 finishes cleanly in background
    await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}`, {
        method: 'PATCH',
        body: JSON.stringify({ activeSessionId: tab2.id }),
      }),
    );
    const close2Res = await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab2.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ scope: 'single' }),
      }),
    );
    expect(close2Res.status).toBe(200);
    const close2Body = (await close2Res.json()) as CloseSessionResponse;
    expect(close2Body.workspace.activeSessionId).toBe(tab3.id);
    expect(close2Body.closedSessions.map((s) => s.id)).toEqual([tab2.id]);
    expect(published.some((e) => e.type === 'sessions_batch_updated')).toBe(true);

    // Release both concurrent runs -> both complete while Tab 2 is in History
    fake.setHoldTurns(false);
    fake.releaseSession(tab1.id);
    fake.releaseSession(tab2.id);
    await container.orchestrator.waitForIdle(tab1.id);
    await container.orchestrator.waitForIdle(tab2.id);
    expect(container.sessionRepo.findById(tab2.id)!.status).toBe('idle');
    expect(container.sessionRepo.findById(tab2.id)!.turnCount).toBe(2);

    // 5. Reopen Tab 2 -> moves to rightmost open tab & activates it
    const reopenRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab2.id}/reopen`, { method: 'POST' }),
    );
    expect(reopenRes.status).toBe(200);
    const reopenBody = (await reopenRes.json()) as ReopenSessionResponse;
    expect(reopenBody.session.closedAt).toBeUndefined();
    expect(reopenBody.workspace.activeSessionId).toBe(tab2.id);
    expect(container.sessionRepo.listOpenPrimaryByWorkspace(wsId).map((s) => s.id)).toEqual([
      tab1.id,
      tab3.id,
      tab2.id,
    ]);

    // 6. Close right from Tab 1 -> closes Tab 3 and Tab 2 together; closing Tab 1 leaves activeSessionId = null
    const closeRightRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab1.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ scope: 'right' }),
      }),
    );
    const closeRightBody = (await closeRightRes.json()) as CloseSessionResponse;
    expect(closeRightBody.closedSessions.map((s) => s.id).sort()).toEqual([tab2.id, tab3.id].sort());
    expect(closeRightBody.workspace.activeSessionId).toBe(tab1.id);

    const closeLastRes = await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab1.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ scope: 'single' }),
      }),
    );
    const closeLastBody = (await closeLastRes.json()) as CloseSessionResponse;
    expect(closeLastBody.workspace.activeSessionId).toBeNull();

    // 7. Reopen Tab 2, create SideChat specifically parented to Tab 2 -> verifies parentSessionId isolation
    await container.app.request(
      makeAuthReq(token, `/api/sessions/${tab2.id}/reopen`, { method: 'POST' }),
    );
    const sideRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}/side-sessions`, {
        method: 'POST',
        body: JSON.stringify({
          parentSessionId: tab2.id,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: 'Inspect tab2 only',
        }),
      }),
    );
    expect(sideRes.status).toBe(202);
    const sideSes = ((await sideRes.json()) as SendTurnResponse).session;
    await container.orchestrator.waitForIdle(sideSes.id);
    expect(sideSes.parentSessionId).toBe(tab2.id);
    const openSidePrompt = fake.openedInputs.find((i) => i.productSessionId === sideSes.id)!
      .systemPromptAppend;
    expect(openSidePrompt).toContain(`izzy_primary_session_id: ${tab2.id}`);

    // Invalid parentSessionId rejected
    const badParentRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsId}/side-sessions`, {
        method: 'POST',
        body: JSON.stringify({
          parentSessionId: sideSes.id,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: 'Cannot parent side under side',
        }),
      }),
    );
    expect(badParentRes.status).toBe(400);
  });

  it('creates zero ghost sessions when POST /workspaces/:id/sessions aborts with 409 dirty worktree LRU', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-multi-lru-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);

    const token = 'tok-lru';
    const fake = makeConcurrentHarness();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
      { adapters: { codex: fake.adapter } },
    );
    cleanups.push(() => container.close());

    const dir = await container.directoryService.addDirectory(repoDir);
    for (let i = 0; i < 15; i++) {
      const ws = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
      const ensured = await container.worktreeService.ensureActiveWorktree(ws.workspace);
      await fs.writeFile(path.join(ensured.workspace.worktreePath!, 'dirty.txt'), 'uncommitted', 'utf8');
    }

    const wsB = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    const countBefore = container.sessionRepo.listByWorkspace(wsB.workspace.id).length;
    expect(countBefore).toBe(1);

    const createTabRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${wsB.workspace.id}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          text: 'Blocked by LRU',
        }),
      }),
    );
    expect(createTabRes.status).toBe(409);
    const errBody = (await createTabRes.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('WORKTREE_LRU_DIRTY_BLOCKED');
    expect(container.sessionRepo.listByWorkspace(wsB.workspace.id)).toHaveLength(1);
  });
});
