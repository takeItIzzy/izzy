import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CreateWorkspaceResponse,
  ListArtifactsResponse,
  ModelDescriptor,
  PatchArtifactsCanvasLayoutResponse,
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

describe('PATCH /api/workspaces/:id/artifacts/layout', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupWorkspaceWithArtifact() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-canvas-layout-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const token = 'tok-canvas-layout';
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
    const { workspace, session } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });

    const docPath = path.join(workspace.sourcePath, 'spec.md');
    await fs.writeFile(docPath, '# v1');
    const artifact = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: docPath,
      title: 'spec.md',
    });

    return { token, container, workspace, session, docPath, artifact };
  }

  it('persists canvas layout, preserves it across new artifact versions, and blocks archived workspaces', async () => {
    const { token, container, workspace, session, docPath, artifact } =
      await setupWorkspaceWithArtifact();
    const layout = { x: 144, y: 72, width: 360, height: 420, zIndex: 5 };

    const patchRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/layout`, {
        method: 'PATCH',
        body: JSON.stringify({ updates: [{ artifactId: artifact.id, layout }] }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as PatchArtifactsCanvasLayoutResponse;
    expect(patched.artifacts).toHaveLength(1);
    expect(patched.artifacts[0]?.canvasLayout).toEqual(layout);

    const listRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts`),
    );
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as ListArtifactsResponse;
    expect(listed.artifacts[0]?.canvasLayout).toEqual(layout);

    // Updating the underlying file creates a new version while preserving user canvas layout.
    await fs.writeFile(docPath, '# v2 updated content with more details');
    const updatedArt = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: docPath,
      title: 'spec.md',
    });
    expect(updatedArt.id).toBe(artifact.id);
    expect(updatedArt.latestVersionId).not.toBe(artifact.latestVersionId);
    expect(updatedArt.canvasLayout).toEqual(layout);

    // Archived workspace rejects layout mutations.
    const archiveRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
    expect(archiveRes.status).toBe(200);

    const blockedRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts/layout`, {
        method: 'PATCH',
        body: JSON.stringify({
          updates: [{ artifactId: artifact.id, layout: { ...layout, x: 240 } }],
        }),
      }),
    );
    expect(blockedRes.status).toBe(409);
    const errJson = (await blockedRes.json()) as { error?: { code?: string } };
    expect(errJson.error?.code).toBe('WORKSPACE_ARCHIVED');
  });
});
