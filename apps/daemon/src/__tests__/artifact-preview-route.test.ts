import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  BootstrapResponse,
  CreateWorkspaceResponse,
  ListArtifactsResponse,
  ServerWsEvent,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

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

describe('Stateless HMAC HTML preview route', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupHtmlArtifact() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-preview-route-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-preview-route';
    const izzyHome = path.join(tmp, 'izzy-home');
    const webDistDir = path.join(tmp, 'web-dist');
    await fs.mkdir(webDistDir, { recursive: true });
    await fs.writeFile(path.join(webDistDir, 'index.html'), '<html><body>SPA</body></html>');

    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token, webDistDir }));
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

    const htmlFile = path.join(workspace.sourcePath, 'docs', 'report.html');
    await fs.mkdir(path.dirname(htmlFile), { recursive: true });
    await fs.writeFile(
      htmlFile,
      '<!doctype html><html><head><link rel="stylesheet" href="./styles.css"></head><body><h1>Report</h1></body></html>',
    );
    await fs.writeFile(path.join(workspace.sourcePath, 'docs', 'styles.css'), 'body { color: teal; }');

    const wsEvents: ServerWsEvent[] = [];
    const unsubscribe = container.eventBus.subscribe((evt) => wsEvents.push(evt));
    cleanups.push(async () => unsubscribe());

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });

    return { container, token, workspace, art, wsEvents };
  }

  it('emits previewUrl across register, WS events, workspace list, and bootstrap without leaking daemon token', async () => {
    const { container, token, workspace, art, wsEvents } = await setupHtmlArtifact();

    expect(art.previewUrl).toMatch(/^\/preview\/artifacts\/[A-Za-z0-9_-]{32}\//);
    expect(art.previewUrl).not.toContain(token);
    expect(art.previewUrl?.endsWith('/report.html')).toBe(true);

    const upsertedEvent = wsEvents.find((e) => e.type === 'artifact_upserted');
    expect(upsertedEvent && upsertedEvent.type === 'artifact_upserted').toBe(true);
    if (upsertedEvent && upsertedEvent.type === 'artifact_upserted') {
      expect(upsertedEvent.artifact.previewUrl).toBe(art.previewUrl);
    }

    const listRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/artifacts`),
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as ListArtifactsResponse;
    expect(listData.artifacts[0]?.previewUrl).toBe(art.previewUrl);

    const bootRes = await container.app.request(makeAuthReq(token, '/api/bootstrap'));
    expect(bootRes.status).toBe(200);
    const bootData = (await bootRes.json()) as BootstrapResponse;
    expect(bootData.artifacts?.find((a) => a.id === art.id)?.previewUrl).toBe(art.previewUrl);
  });

  it('serves HTML with immutable cache and security/CORS headers, bypassing SPA static fallback', async () => {
    const { container, art } = await setupHtmlArtifact();

    const preflight = await container.app.request(art.previewUrl!, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

    const res = await container.app.request(art.previewUrl!);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe('sandbox allow-scripts;');
    expect(await res.text()).toContain('<h1>Report</h1>');

    const annotatedRes = await container.app.request(`${art.previewUrl!}?izzy_annotate=1`);
    expect(annotatedRes.status).toBe(200);
    expect(annotatedRes.headers.get('content-security-policy')).toBe('sandbox allow-scripts;');

    const cssUrl = art.previewUrl!.replace(/\/report\.html$/, '/styles.css');
    const cssRes = await container.app.request(cssUrl);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get('content-type')).toContain('text/css');
    expect(cssRes.headers.get('content-security-policy')).toBeNull();

    // Missing preview path must NOT fall back to SPA index.html
    const missing = await container.app.request('/preview/artifacts/bad/id/ver/missing.html', {
      headers: { accept: 'text/html' },
    });
    expect(missing.status).toBe(403);
  });

  it('rejects tampered, cross-artifact, cross-version tokens and traversal paths', async () => {
    const { container, workspace, art } = await setupHtmlArtifact();
    const otherFile = path.join(workspace.sourcePath, 'other.html');
    await fs.writeFile(otherFile, '<h1>Other</h1>');
    const otherArt = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: otherFile,
    });

    const parts = art.previewUrl!.split('/');
    const validToken = parts[3]!;
    const artId = parts[4]!;
    const verId = parts[5]!;

    // Tampered token
    const tampered = await container.app.request(
      `/preview/artifacts/${validToken.slice(0, -1)}X/${artId}/${verId}/report.html`,
    );
    expect(tampered.status).toBe(403);

    // Cross-artifact reuse
    const crossArt = await container.app.request(
      `/preview/artifacts/${validToken}/${otherArt.id}/${otherArt.latestVersionId}/other.html`,
    );
    expect(crossArt.status).toBe(403);

    // Cross-version reuse
    const crossVer = await container.app.request(
      `/preview/artifacts/${validToken}/${artId}/av_other/report.html`,
    );
    expect(crossVer.status).toBe(403);

    // Traversal
    const traversal = await container.app.request(
      `/preview/artifacts/${validToken}/${artId}/${verId}/..%2Fsecret.html`,
    );
    expect(traversal.status).toBe(403);
  });
});
