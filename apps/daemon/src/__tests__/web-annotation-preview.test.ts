import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CreateWorkspaceResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { ANNOTATOR_SCRIPT_URL } from '../http/routes/artifactPreview';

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

describe('HTML preview annotator on-demand injection', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('serves runtime script and injects it only when izzy_annotate=1', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wa-preview-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-wa-preview';
    const webDistDir = path.join(tmp, 'web-dist');
    await fs.mkdir(webDistDir, { recursive: true });
    await fs.writeFile(path.join(webDistDir, 'index.html'), '<html><body>SPA</body></html>');

    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'home'), token, webDistDir }),
    );
    cleanups.push(() => container.close());

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: null }),
      }),
    );
    const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    const htmlFile = path.join(workspace.sourcePath, 'demo.html');
    await fs.writeFile(htmlFile, '<!doctype html><html><body><h1>Hi</h1></body></html>');

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });

    const jsRes = await container.app.request('http://127.0.0.1/preview/__izzy_annotator.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('text/javascript');
    expect(jsRes.headers.get('cache-control')).toBe('no-store');
    expect(jsRes.headers.get('access-control-allow-origin')).toBe('*');

    const plainRes = await container.app.request(`http://127.0.0.1${art.previewUrl}`);
    expect(plainRes.status).toBe(200);
    expect(await plainRes.text()).not.toContain('__izzy_annotator.js');

    const injectedRes = await container.app.request(
      `http://127.0.0.1${art.previewUrl}?izzy_annotate=1`,
    );
    expect(injectedRes.status).toBe(200);
    expect(injectedRes.headers.get('cache-control')).toBe('no-store');
    const injectedHtml = await injectedRes.text();
    expect(injectedHtml).toContain(`<script src="${ANNOTATOR_SCRIPT_URL}"></script></body>`);
  });

  it('leaves nested iframe srcdoc untouched when injecting annotator script', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wa-preview-srcdoc-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-wa-preview-srcdoc';
    const webDistDir = path.join(tmp, 'web-dist');
    await fs.mkdir(webDistDir, { recursive: true });
    await fs.writeFile(path.join(webDistDir, 'index.html'), '<html><body>SPA</body></html>');

    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'home'), token, webDistDir }),
    );
    cleanups.push(() => container.close());

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ directoryId: null }),
      }),
    );
    const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    const htmlFile = path.join(workspace.sourcePath, 'nested.html');
    const srcdocAttr = 'srcdoc="<html><body>inner</body></html>"';
    await fs.writeFile(
      htmlFile,
      `<!doctype html><html><body><iframe ${srcdocAttr}></iframe></body></html>`,
    );

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });

    const injectedRes = await container.app.request(
      `http://127.0.0.1${art.previewUrl}?izzy_annotate=1`,
    );
    expect(injectedRes.status).toBe(200);
    const injectedHtml = await injectedRes.text();
    expect(injectedHtml).toContain(srcdocAttr);
    expect(injectedHtml).toBe(
      `<!doctype html><html><body><iframe ${srcdocAttr}></iframe><script src="${ANNOTATOR_SCRIPT_URL}"></script></body></html>`,
    );
  });
});
