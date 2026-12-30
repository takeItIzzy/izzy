import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  BootstrapResponseSchema,
  CreateDirectoryResponseSchema,
  CreateWorkspaceResponseSchema,
  PatchSessionModelResponseSchema,
  PatchWorkspaceResponseSchema,
  type ServerWsEvent,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import type { ProviderAdapter } from '../providers/types';

function createStubAdapter(provider: 'codex' | 'antigravity'): ProviderAdapter {
  return {
    id: provider,
    capabilities: { nativeFork: false, nativeSteer: false, nativeSystemPromptAppend: true, mcpInjection: true, nativeImageInput: true },
    checkHealth: async () => ({ provider, available: true, authenticated: true }),
    listModels: async () => [{ id: `${provider}-stub`, provider, label: provider, familyLabel: provider, thinkingOptions: [{ id: 'high', label: 'High' }], defaultThinking: 'high', supportsVision: true }],
    openSession: async (input) => ({ provider, providerSessionId: `ps_${input.productSessionId}`, cwd: input.cwd, modelId: input.modelId, thinkingLevel: input.thinkingLevel, accessMode: input.accessMode }),
    sendTurn: async function* () {},
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

const STUB_ADAPTERS = { codex: createStubAdapter('codex'), antigravity: createStubAdapter('antigravity') };

const execFileAsync = promisify(execFile);

async function makeTempGitRepo(parent: string, name: string): Promise<string> {
  const dir = path.join(parent, name);
  await fs.mkdir(dir, { recursive: true });
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.email', 'dev@izzy.local'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.name', 'Izzy Dev'], { cwd: dir });
  await fs.writeFile(path.join(dir, 'README.md'), '# temp repo\n');
  await execFileAsync('git', ['add', '.'], { cwd: dir });
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: dir });
  return dir;
}

describe('Daemon HTTP CRUD & Auth', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      await c.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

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

  it('rejects missing or invalid bearer tokens while allowing /healthz', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-http-auth-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'secret-token-123' });
    const container = createDaemonContainer(config, { adapters: STUB_ADAPTERS });
    containers.push(container);

    const health = await container.app.request('/healthz');
    expect(health.status).toBe(200);

    const unauth = await container.app.request('/api/bootstrap');
    expect(unauth.status).toBe(401);

    const wrong = await container.app.request(makeAuthReq('wrong-token', '/api/bootstrap'));
    expect(wrong.status).toBe(401);

    const ok = await container.app.request(makeAuthReq('secret-token-123', '/api/bootstrap'));
    expect(ok.status).toBe(200);
    const bootstrap = BootstrapResponseSchema.parse(await ok.json());
    expect(bootstrap.maxWorktrees).toBe(15);
    expect(bootstrap.activeWorktreeCount).toBe(0);
    expect(bootstrap.auth).toEqual({
      principalKind: 'daemon_bearer',
      device: null,
      pushSupported: true,
    });
    expect(bootstrap.artifacts).toEqual([]);
    expect(bootstrap.pairedDevices).toEqual([]);
  });

  it('registers git vs plain directories, guards active directory removal, and enforces draft/provider locks', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-http-crud-'));
    tempDirs.push(tmp);
    const izzyHome = path.join(tmp, 'home');
    const gitRepo = await makeTempGitRepo(tmp, 'repo-git');
    const plainDir = path.join(tmp, 'plain-folder');
    await fs.mkdir(plainDir, { recursive: true });

    const token = 'test-token-456';
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token }), { adapters: STUB_ADAPTERS });
    containers.push(container);

    // 1. Register git and plain directories
    const resGit = await container.app.request(
      makeAuthReq(token, '/api/directories', {
        method: 'POST',
        body: JSON.stringify({ path: gitRepo }),
      }),
    );
    expect(resGit.status).toBe(201);
    const gitDir = CreateDirectoryResponseSchema.parse(await resGit.json()).directory;
    expect(gitDir.kind).toBe('git');
    expect(gitDir.defaultRef).toBe('main');

    const resPlain = await container.app.request(
      makeAuthReq(token, '/api/directories', {
        method: 'POST',
        body: JSON.stringify({ path: plainDir }),
      }),
    );
    expect(resPlain.status).toBe(201);
    const dirPlain = CreateDirectoryResponseSchema.parse(await resPlain.json()).directory;
    expect(dirPlain.kind).toBe('dir');

    // 2. Create draft workspace inheriting gitDir (no worktree allocated yet)
    const resWs = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: gitDir.id }),
      }),
    );
    expect(resWs.status).toBe(201);
    const created = CreateWorkspaceResponseSchema.parse(await resWs.json());
    expect(created.workspace.kind).toBe('git');
    expect(created.workspace.worktreeState).toBe('none');
    expect(created.session.providerLocked).toBe(false);

    // 3. Cannot delete gitDir while active workspace belongs to it
    const delBusy = await container.app.request(
      makeAuthReq(token, `/api/directories/${gitDir.id}`, { method: 'DELETE' }),
    );
    expect(delBusy.status).toBe(409);

    // 4. Draft target can switch to scratch before turn 1, releasing gitDir
    const resSwitchScratch = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${created.workspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ target: { kind: 'scratch' }, title: 'Scratch Spike' }),
      }),
    );
    expect(resSwitchScratch.status).toBe(200);
    const switched = PatchWorkspaceResponseSchema.parse(await resSwitchScratch.json());
    expect(switched.workspace.kind).toBe('scratch');
    expect(switched.workspace.directoryId).toBeNull();
    expect(switched.workspace.title).toBe('Scratch Spike');

    // Now gitDir has 0 active workspaces and can be removed from sidebar cleanly
    const delFree = await container.app.request(
      makeAuthReq(token, `/api/directories/${gitDir.id}`, { method: 'DELETE' }),
    );
    expect(delFree.status).toBe(204);

    // 5. Model selection works freely before turn 1, then locks provider after turn 1
    const preLockSwitch = await container.app.request(
      makeAuthReq(token, `/api/sessions/${created.session.id}/model`, {
        method: 'PATCH',
        body: JSON.stringify({
          provider: 'antigravity',
          modelId: 'gemini-2.5-flash',
          thinkingLevel: 'high',
        }),
      }),
    );
    expect(preLockSwitch.status).toBe(200);
    const preLocked = PatchSessionModelResponseSchema.parse(await preLockSwitch.json()).session;
    expect(preLocked.provider).toBe('antigravity');

    // Simulate turn 1 lock in repo (as orchestrator will do in PR 3)
    container.sessionRepo.lockProviderAndIncrementTurn(created.session.id, 'Scratch Spike', Date.now());
    container.sessionRepo.setStatus(created.session.id, 'idle', Date.now());

    // Cross-provider rejected with 409 PROVIDER_LOCKED
    const crossLock = await container.app.request(
      makeAuthReq(token, `/api/sessions/${created.session.id}/model`, {
        method: 'PATCH',
        body: JSON.stringify({
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
        }),
      }),
    );
    expect(crossLock.status).toBe(409);

    // Intra-provider model switch succeeds
    const intraSwitch = await container.app.request(
      makeAuthReq(token, `/api/sessions/${created.session.id}/model`, {
        method: 'PATCH',
        body: JSON.stringify({
          provider: 'antigravity',
          modelId: 'claude-opus-5-5',
          thinkingLevel: 'medium',
        }),
      }),
    );
    expect(intraSwitch.status).toBe(200);

    // Draft target switch after turnCount > 0 fails with 409 WORKSPACE_DRAFT_LOCKED
    const targetLocked = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${created.workspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ target: { kind: 'directory', directoryId: dirPlain.id } }),
      }),
    );
    expect(targetLocked.status).toBe(409);
  });

  it('broadcasts directory lifecycle and session model WS events consistently', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-http-ws-sync-'));
    tempDirs.push(tmp);
    const izzyHome = path.join(tmp, 'home');
    const plainA = path.join(tmp, 'plain-a');
    const plainB = path.join(tmp, 'plain-b');
    await fs.mkdir(plainA, { recursive: true });
    await fs.mkdir(plainB, { recursive: true });

    const token = 'test-token-ws-sync';
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token }), { adapters: STUB_ADAPTERS });
    containers.push(container);

    const events: ServerWsEvent[] = [];
    const unsubscribe = container.eventBus.subscribe((evt) => events.push(evt));
    try {
      // 1. Adding a directory publishes directory_upserted once; re-adding the same path does not duplicate
      const resAddA = await container.app.request(
        makeAuthReq(token, '/api/directories', {
          method: 'POST',
          body: JSON.stringify({ path: plainA }),
        }),
      );
      expect(resAddA.status).toBe(201);
      const dirA = CreateDirectoryResponseSchema.parse(await resAddA.json()).directory;
      expect(events.filter((e) => e.type === 'directory_upserted')).toHaveLength(1);
      const firstDirEvent = events.find((e) => e.type === 'directory_upserted');
      if (firstDirEvent?.type === 'directory_upserted') {
        expect(firstDirEvent.directory.id).toBe(dirA.id);
      }

      events.length = 0;
      const resAddAAgain = await container.app.request(
        makeAuthReq(token, '/api/directories', {
          method: 'POST',
          body: JSON.stringify({ path: plainA }),
        }),
      );
      expect(resAddAAgain.status).toBe(201);
      expect(events.filter((e) => e.type === 'directory_upserted')).toHaveLength(0);

      // 2. Updating collapsed does NOT broadcast directory_upserted
      events.length = 0;
      const resCollapse = await container.app.request(
        makeAuthReq(token, `/api/directories/${dirA.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ collapsed: true }),
        }),
      );
      expect(resCollapse.status).toBe(200);
      expect(events.filter((e) => e.type === 'directory_upserted')).toHaveLength(0);

      // 3. Patching workspace to a new host path publishes directory_upserted before workspace_updated
      const resWs = await container.app.request(
        makeAuthReq(token, '/api/workspaces', {
          method: 'POST',
          body: JSON.stringify({ directoryId: dirA.id }),
        }),
      );
      expect(resWs.status).toBe(201);
      const created = CreateWorkspaceResponseSchema.parse(await resWs.json());

      events.length = 0;
      const resPatchPath = await container.app.request(
        makeAuthReq(token, `/api/workspaces/${created.workspace.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ target: { kind: 'path', path: plainB } }),
        }),
      );
      expect(resPatchPath.status).toBe(200);
      const patched = PatchWorkspaceResponseSchema.parse(await resPatchPath.json());
      expect(patched.directory).toBeDefined();
      const dirBId = patched.directory!.id;
      const dirIdx = events.findIndex(
        (e) => e.type === 'directory_upserted' && e.directory.id === dirBId,
      );
      const wsIdx = events.findIndex(
        (e) => e.type === 'workspace_updated' && e.workspace.id === created.workspace.id,
      );
      expect(dirIdx).toBeGreaterThanOrEqual(0);
      expect(wsIdx).toBeGreaterThan(dirIdx);

      // 4. Archiving and deleting dirB publishes directory_deleted
      const resArchive = await container.app.request(
        makeAuthReq(token, `/api/workspaces/${created.workspace.id}/archive`, {
          method: 'POST',
        }),
      );
      expect(resArchive.status).toBe(200);

      events.length = 0;
      const resDeleteB = await container.app.request(
        makeAuthReq(token, `/api/directories/${dirBId}`, { method: 'DELETE' }),
      );
      expect(resDeleteB.status).toBe(204);
      expect(
        events.some((e) => e.type === 'directory_deleted' && e.directoryId === dirBId),
      ).toBe(true);

      // 5. Unarchiving restores the directory and publishes directory_upserted before workspace_updated
      events.length = 0;
      const resUnarchive = await container.app.request(
        makeAuthReq(token, `/api/workspaces/${created.workspace.id}/unarchive`, {
          method: 'POST',
        }),
      );
      expect(resUnarchive.status).toBe(200);
      const realPlainB = await fs.realpath(plainB);
      const restoredDirIdx = events.findIndex(
        (e) => e.type === 'directory_upserted' && e.directory.path === realPlainB,
      );
      const restoredWsIdx = events.findIndex(
        (e) => e.type === 'workspace_updated' && e.workspace.id === created.workspace.id,
      );
      expect(restoredDirIdx).toBeGreaterThanOrEqual(0);
      expect(restoredWsIdx).toBeGreaterThan(restoredDirIdx);

      // 6. Updating session model publishes session_updated
      events.length = 0;
      const resModel = await container.app.request(
        makeAuthReq(token, `/api/sessions/${created.session.id}/model`, {
          method: 'PATCH',
          body: JSON.stringify({
            provider: 'antigravity',
            modelId: 'gemini-2.5-flash',
            thinkingLevel: 'medium',
          }),
        }),
      );
      expect(resModel.status).toBe(200);
      const modelEvent = events.find(
        (e): e is Extract<ServerWsEvent, { type: 'session_updated' }> =>
          e.type === 'session_updated' && e.session.id === created.session.id,
      );
      expect(modelEvent).toBeDefined();
      expect(modelEvent?.session.provider).toBe('antigravity');
      expect(modelEvent?.session.modelId).toBe('gemini-2.5-flash');
      expect(modelEvent?.session.thinkingLevel).toBe('medium');
    } finally {
      unsubscribe();
    }
  });
});
