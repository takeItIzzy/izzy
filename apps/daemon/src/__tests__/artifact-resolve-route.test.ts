import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CreateWorkspaceResponse,
  ListArtifactsResponse,
  ModelDescriptor,
  ResolveWorkspaceMediaResponse,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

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

function makeStubCodex(): ProviderAdapter {
  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'Codex',
    thinkingOptions: [],
    defaultThinking: 'default',
    supportsVision: true,
  };
  return {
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
    openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn() {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('POST /api/workspaces/:id/artifacts/resolve', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupWorkspace() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-resolve-route-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const workspaceDir = path.join(tmp, 'workspace');
    await fs.mkdir(workspaceDir, { recursive: true });
    const tempExternalDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-resolve-ext-'));
    cleanups.push(() => fs.rm(tempExternalDir, { recursive: true, force: true }));

    const token = 'tok-resolve-route';
    const izzyHome = path.join(tmp, 'izzy-home');
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token }), {
      adapters: { codex: makeStubCodex() },
    });
    cleanups.push(() => container.close());

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: null }),
      }),
    );
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });

    return {
      token,
      container,
      workspace,
      izzyHome,
      tempExternalDir,
    };
  }

  it('batch-resolves workspace and temp media refs, writes CoW snapshots without legacy files dir, and returns unresolved items', async () => {
    const { token, container, workspace, izzyHome, tempExternalDir } = await setupWorkspace();
    const wsShot = path.join(workspace.sourcePath, 'chart.png');
    const wsDoc = path.join(workspace.sourcePath, 'design-system.md');
    const tempShot = path.join(tempExternalDir, 'browser-cap.png');
    const forbiddenSecret = path.join(izzyHome, 'secret.png');

    await fs.writeFile(wsShot, Buffer.from([137, 80, 78, 71, 1]));
    await fs.writeFile(wsDoc, '# Design System Contract');
    await fs.writeFile(tempShot, Buffer.from([137, 80, 78, 71, 2]));
    await fs.writeFile(forbiddenSecret, Buffer.from([137, 80, 78, 71, 3]));

    const res = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          refs: [
            { rawTarget: 'chart.png', label: 'Workspace Chart' },
            { rawTarget: 'design-system.md', label: 'design-system.md' },
            { rawTarget: `file://${tempShot}`, label: 'Temp Screenshot' },
            { rawTarget: './does-not-exist.png' },
            { rawTarget: forbiddenSecret },
          ],
        }),
      }),
    );
    expect(res.status).toBe(200);
    const payload = (await res.json()) as ResolveWorkspaceMediaResponse;

    expect(payload.resolved['chart.png']?.title).toBe('Workspace Chart');
    expect(payload.resolved[`file://${tempShot}`]?.title).toBe('Temp Screenshot');
    expect(payload.unresolved).toEqual([
      'design-system.md',
      './does-not-exist.png',
      forbiddenSecret,
    ]);

    const legacyFilesDir = path.join(izzyHome, 'artifacts', workspace.id, 'files');
    await expect(fs.stat(legacyFilesDir)).rejects.toThrow();

    expect(container.artifactService.listByWorkspace(workspace.id)).toHaveLength(2);
  });

  it('enforces readOnly=true and archived status without creating new artifacts or snapshots', async () => {
    const { token, container, workspace, tempExternalDir } = await setupWorkspace();
    const registeredShot = path.join(tempExternalDir, 'registered.png');
    const unregisteredShot = path.join(tempExternalDir, 'unregistered.png');
    await fs.writeFile(registeredShot, Buffer.from([137, 80, 78, 71, 4]));
    await fs.writeFile(unregisteredShot, Buffer.from([137, 80, 78, 71, 5]));

    const seeded = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: registeredShot,
      title: 'Registered Shot',
    });

    const readOnlyRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          refs: [
            { rawTarget: `file://${registeredShot}` },
            { rawTarget: `file://${unregisteredShot}` },
          ],
          readOnly: true,
        }),
      }),
    );
    expect(readOnlyRes.status).toBe(200);
    const readOnlyPayload = (await readOnlyRes.json()) as ResolveWorkspaceMediaResponse;
    expect(readOnlyPayload.resolved[`file://${registeredShot}`]?.id).toBe(seeded.id);
    expect(readOnlyPayload.unresolved).toEqual([`file://${unregisteredShot}`]);
    expect(container.artifactService.listByWorkspace(workspace.id)).toHaveLength(1);

    // Archiving the workspace must also enforce read-only even if readOnly flag is omitted.
    const archiveRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(archiveRes.status).toBe(200);

    const archivedResolveRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          refs: [
            { rawTarget: `file://${registeredShot}` },
            { rawTarget: `file://${unregisteredShot}` },
          ],
        }),
      }),
    );
    expect(archivedResolveRes.status).toBe(200);
    const archivedPayload = (await archivedResolveRes.json()) as ResolveWorkspaceMediaResponse;
    expect(archivedPayload.resolved[`file://${registeredShot}`]?.id).toBe(seeded.id);
    expect(archivedPayload.unresolved).toEqual([`file://${unregisteredShot}`]);
    expect(container.artifactService.listByWorkspace(workspace.id)).toHaveLength(1);
  });

  it('validates payloads and unknown workspaces properly', async () => {
    const { token, container, workspace } = await setupWorkspace();

    const emptyRefsRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({ refs: [] }),
      }),
    );
    expect(emptyRefsRes.status).toBe(400);

    const unknownWsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces/ws_does_not_exist/artifacts/resolve', {
        method: 'POST',
        body: JSON.stringify({ refs: [{ rawTarget: 'chart.png' }] }),
      }),
    );
    expect(unknownWsRes.status).toBe(404);
  });

  it('keeps one logical artifact while pinning distinct immutable snapshot versions per turn', async () => {
    const { token, container, workspace } = await setupWorkspace();
    const imgPath = path.join(workspace.sourcePath, 'notice.png');
    const v1Bytes = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]);
    const v2BytesDiffSameSize = Buffer.from([137, 80, 78, 71, 9, 8, 7, 6]);
    await fs.writeFile(imgPath, v1Bytes);

    const now = Date.now();
    container.turnRepo.insertTurn({
      id: 'trn_ver_1',
      sessionId: workspace.primarySessionId,
      seq: 1,
      userText: 'turn 1',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'completed',
      items: [],
      createdAt: now,
    });
    container.turnRepo.insertTurn({
      id: 'trn_ver_2',
      sessionId: workspace.primarySessionId,
      seq: 2,
      userText: 'turn 2',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'completed',
      items: [],
      createdAt: now + 100,
    });

    // Turn 1 resolves v1
    const res1 = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({ refs: [{ rawTarget: 'notice.png' }], turnId: 'trn_ver_1' }),
      }),
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as ResolveWorkspaceMediaResponse;
    const art1 = body1.resolved['notice.png']!;
    const bind1 = body1.turnBindings?.find((b) => b.turnId === 'trn_ver_1')!;
    expect(bind1.artifactId).toBe(art1.id);
    expect(bind1.version.versionNum).toBe(1);
    expect(art1.latestVersionId).toBe(bind1.version.id);

    // Same-size identical re-save with bumped mtime must reuse v1
    const future1 = new Date(Date.now() + 5_000);
    await fs.writeFile(imgPath, v1Bytes);
    await fs.utimes(imgPath, future1, future1);
    const resSame = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
        method: 'POST',
        body: JSON.stringify({ refs: [{ rawTarget: 'notice.png' }], turnId: 'trn_ver_1' }),
      }),
    );
    expect(resSame.status).toBe(200);
    const bodySame = (await resSame.json()) as ResolveWorkspaceMediaResponse;
    expect(bodySame.turnBindings?.[0]?.version.id).toBe(bind1.version.id);

    // Same-size overwrite with bumped mtime and DIFFERENT bytes must create v2
    const future2 = new Date(Date.now() + 10_000);
    await fs.writeFile(imgPath, v2BytesDiffSameSize);
    await fs.utimes(imgPath, future2, future2);

    // Concurrent resolve requests for Turn 2 must not fail or mint duplicate versions
    const [res2a, res2b] = await Promise.all([
      container.app.request(
        makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
          method: 'POST',
          body: JSON.stringify({ refs: [{ rawTarget: 'notice.png' }], turnId: 'trn_ver_2' }),
        }),
      ),
      container.app.request(
        makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/resolve`, {
          method: 'POST',
          body: JSON.stringify({ refs: [{ rawTarget: 'notice.png' }], turnId: 'trn_ver_2' }),
        }),
      ),
    ]);
    expect(res2a.status).toBe(200);
    expect(res2b.status).toBe(200);
    const body2a = (await res2a.json()) as ResolveWorkspaceMediaResponse;
    const body2b = (await res2b.json()) as ResolveWorkspaceMediaResponse;
    const bind2a = body2a.turnBindings?.find((b) => b.turnId === 'trn_ver_2')!;
    const bind2b = body2b.turnBindings?.find((b) => b.turnId === 'trn_ver_2')!;
    expect(bind2a.version.id).toBe(bind2b.version.id);
    expect(bind2a.version.versionNum).toBe(2);
    expect(bind2a.version.id).not.toBe(bind1.version.id);

    const listRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts`),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ListArtifactsResponse;
    expect(listBody.artifacts).toHaveLength(1);
    expect(listBody.artifacts[0]?.latestVersionId).toBe(bind2a.version.id);
    expect(listBody.turnBindings).toHaveLength(2);

    // Immutable version endpoints return distinct v1/v2 bytes and immutable cache headers
    const v1Fetch = await container.app.request(makeAuthReq(token, bind1.version.rawUrl));
    expect(v1Fetch.status).toBe(200);
    expect(v1Fetch.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await v1Fetch.arrayBuffer())).toEqual(v1Bytes);

    const v2Fetch = await container.app.request(makeAuthReq(token, bind2a.version.rawUrl));
    expect(v2Fetch.status).toBe(200);
    expect(v2Fetch.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await v2Fetch.arrayBuffer())).toEqual(v2BytesDiffSameSize);

    // Legacy unversioned /raw returns latest bytes with no-store
    const latestFetch = await container.app.request(
      makeAuthReq(token, `/api/artifacts/${art1.id}/raw`),
    );
    expect(latestFetch.status).toBe(200);
    expect(latestFetch.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await latestFetch.arrayBuffer())).toEqual(v2BytesDiffSameSize);
  });
});
