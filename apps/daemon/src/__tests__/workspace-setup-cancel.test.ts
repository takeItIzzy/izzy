import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CancelWorkspaceSetupResponse,
  CreateWorkspaceResponse,
  ModelDescriptor,
  SendTurnResponse,
  WorkDirectory,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig, ensureLayoutDirs } from '../config';
import type { ServerWsEventPayload } from '../http/wsHub';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
} from '../providers/types';

const execFileAsync = promisify(execFile);

function makeAuthReq(token: string, urlPath: string, init: RequestInit = {}): Request {
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  return new Request(`http://127.0.0.1${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body && !isFormData ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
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

function makeControllableAdapterHarness() {
  let blockOpenSession = false;
  let openGate: PromiseWithResolvers<void> | null = null;
  let openReached: PromiseWithResolvers<void> | null = null;
  let closedHandles = 0;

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
      openReached?.resolve();
      if (blockOpenSession) {
        openGate = Promise.withResolvers<void>();
        await openGate.promise;
      }
      return {
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_handle: ProviderSessionHandle, input: ProviderTurnInput) {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: `Reply: ${input.text}` });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {
      closedHandles += 1;
    },
  };

  return {
    adapter,
    setBlockOpenSession(blocked: boolean) {
      blockOpenSession = blocked;
      if (blocked) {
        openReached = Promise.withResolvers<void>();
      }
    },
    waitForOpenReached() {
      return openReached?.promise ?? Promise.resolve();
    },
    releaseOpenSession() {
      openGate?.resolve();
      openGate = null;
    },
    getClosedHandlesCount() {
      return closedHandles;
    },
  };
}

describe('Workspace Setup Progress Events & Cancellable Rollback', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('creates draft session titled 新会话 and emits real setup progress sequence on git workspace', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-setup-seq-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);

    const harness = makeControllableAdapterHarness();
    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'data'), token: 'tok-seq' });
    await ensureLayoutDirs(config);
    const container = createDaemonContainer(config, { adapters: { codex: harness.adapter } });
    cleanups.push(() => container.close());

    const events: ServerWsEventPayload[] = [];
    const origPublish = container.eventBus.publish.bind(container.eventBus);
    container.eventBus.publish = (payload) => {
      events.push(payload);
      return origPublish(payload);
    };

    const dirRes = await container.app.request(
      makeAuthReq('tok-seq', '/api/directories', {
        method: 'POST',
        body: JSON.stringify({ path: repoDir }),
      }),
    );
    expect(dirRes.status).toBe(201);
    const { directory } = (await dirRes.json()) as { directory: WorkDirectory };

    const wsRes = await container.app.request(
      makeAuthReq('tok-seq', '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: directory.id, provider: 'codex' }),
      }),
    );
    expect(wsRes.status).toBe(201);
    const created = (await wsRes.json()) as CreateWorkspaceResponse;
    expect(created.workspace.title).toBe('新工作区');
    expect(created.session.title).toBe('新会话');

    const turnRes = await container.app.request(
      makeAuthReq('tok-seq', `/api/sessions/${created.session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'inspect setup stages' }),
      }),
    );
    expect(turnRes.status).toBe(202);
    const turnBody = (await turnRes.json()) as SendTurnResponse;
    expect(turnBody.session.id).toBe(created.session.id);

    await container.orchestrator.waitForIdle(created.session.id);

    const setupSeq = events
      .filter(
        (e): e is Extract<ServerWsEventPayload, { type: 'workspace_setup_progress' }> =>
          e.type === 'workspace_setup_progress',
      )
      .map((e) => `${e.stage}:${e.status}`);
    expect(setupSeq).toEqual([
      'worktree_create:running',
      'worktree_create:done',
      'session_connect:running',
      'session_connect:done',
    ]);

    const committedCancelRes = await container.app.request(
      makeAuthReq('tok-seq', `/api/workspaces/${created.workspace.id}/cancel-setup`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(committedCancelRes.status).toBe(409);
    const errBody = (await committedCancelRes.json()) as { error: { code: string } };
    expect(errBody.error.code).toBe('WORKSPACE_SETUP_COMMITTED');
  });

  it('aborts in-flight session_connect immediately, rolls back DB/disk/directory, and closes late handles', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-setup-cancel-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);

    const harness = makeControllableAdapterHarness();
    harness.setBlockOpenSession(true);

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'data'), token: 'tok-cancel' });
    await ensureLayoutDirs(config);
    const container = createDaemonContainer(config, { adapters: { codex: harness.adapter } });
    cleanups.push(() => container.close());

    const events: ServerWsEventPayload[] = [];
    const origPublish = container.eventBus.publish.bind(container.eventBus);
    container.eventBus.publish = (payload) => {
      events.push(payload);
      return origPublish(payload);
    };

    const dirRes = await container.app.request(
      makeAuthReq('tok-cancel', '/api/directories', {
        method: 'POST',
        body: JSON.stringify({ path: repoDir }),
      }),
    );
    const { directory } = (await dirRes.json()) as { directory: WorkDirectory };

    const wsRes = await container.app.request(
      makeAuthReq('tok-cancel', '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: directory.id, provider: 'codex' }),
      }),
    );
    const { workspace, session } = (await wsRes.json()) as CreateWorkspaceResponse;

    const form = new FormData();
    form.append('files', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }), 'shot.png');
    const attRes = await container.app.request(
      makeAuthReq('tok-cancel', `/api/workspaces/${workspace.id}/attachments`, {
        method: 'POST',
        body: form,
      }),
    );
    expect(attRes.status).toBe(201);
    const { attachments } = (await attRes.json()) as { attachments: Array<{ id: string }> };
    expect(attachments).toHaveLength(1);

    const wsAttachDir = path.join(config.attachmentsDir, workspace.id);
    const attDirBefore = await fs.stat(wsAttachDir).then((s) => s.isDirectory()).catch(() => false);
    expect(attDirBefore).toBe(true);

    const turnRes = await container.app.request(
      makeAuthReq('tok-cancel', `/api/sessions/${session.id}/turns`, {
        method: 'POST',
        body: JSON.stringify({ text: 'blocked during connect', attachmentIds: [attachments[0]!.id] }),
      }),
    );
    expect(turnRes.status).toBe(202);

    await harness.waitForOpenReached();

    const cancelRes = await container.app.request(
      makeAuthReq('tok-cancel', `/api/workspaces/${workspace.id}/cancel-setup`, {
        method: 'POST',
        body: JSON.stringify({ removeDirectoryId: directory.id }),
      }),
    );
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as CancelWorkspaceSetupResponse;
    expect(cancelBody).toEqual({
      cancelled: true,
      workspaceId: workspace.id,
      removedDirectoryId: directory.id,
    });

    await container.worktreeService.flushPendingRemovals();

    expect(container.workspaceRepo.listAll()).toHaveLength(0);
    expect(container.sessionRepo.listAll()).toHaveLength(0);
    expect(container.directoryRepo.findById(directory.id)).toBeNull();

    const attDirAfter = await fs.stat(wsAttachDir).then(() => true).catch(() => false);
    const wtDirAfter = await fs
      .stat(path.join(config.worktreesDir, workspace.id))
      .then(() => true)
      .catch(() => false);
    expect(attDirAfter).toBe(false);
    expect(wtDirAfter).toBe(false);

    const deletedEvt = events.find(
      (e): e is Extract<ServerWsEventPayload, { type: 'workspace_deleted' }> =>
        e.type === 'workspace_deleted',
    );
    expect(deletedEvt).toEqual({
      type: 'workspace_deleted',
      workspaceId: workspace.id,
      removedDirectoryId: directory.id,
    });

    harness.releaseOpenSession();
    await new Promise((r) => setTimeout(r, 20));
    expect(harness.getClosedHandlesCount()).toBe(1);
    expect(container.processPool.warmCount).toBe(0);

    const repeatRes = await container.app.request(
      makeAuthReq('tok-cancel', `/api/workspaces/${workspace.id}/cancel-setup`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(repeatRes.status).toBe(200);
    expect(await repeatRes.json()).toEqual({ cancelled: true, workspaceId: workspace.id });
  });
});
