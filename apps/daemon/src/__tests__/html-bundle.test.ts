import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CreateWorkspaceResponse, ResolveLocalPathResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { ensureArtifactBundleMigrations } from '../db/artifactMigrations';

function makeAuthReq(token: string, urlPath: string, body: unknown): Request {
  return new Request(`http://127.0.0.1${urlPath}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('HTML versioned bundle snapshots', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-html-bundle-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-html-bundle';
    const izzyHome = path.join(tmp, 'izzy-home');
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token }));
    cleanups.push(() => container.close());

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', { directoryId: null }),
    );
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    return { container, workspace, izzyHome, tmp, token };
  }

  it('keeps zero-dependency HTML as a single file snapshot without creating a .bundle directory', async () => {
    const { container, workspace } = await setup();
    const htmlFile = path.join(workspace.sourcePath, 'simple.html');
    await fs.writeFile(htmlFile, '<!doctype html><h1>Standalone</h1>');

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });
    const ver = container.artifactRepo.findVersionById(art.id, art.latestVersionId!)!;
    expect(ver.bundleRoot).toBeUndefined();
    expect(ver.snapshotPath.endsWith('.html')).toBe(true);

    const res = await container.app.request(art.previewUrl!);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Standalone');
  });

  it('bundles ./ and ../ HTML/CSS/JS/font/video dependencies at common ancestor, supports Range requests, and survives worktree deletion', async () => {
    const { container, workspace, token } = await setup();
    const wsRoot = workspace.sourcePath;
    const htmlFile = path.join(wsRoot, 'docs', 'report', 'index.html');
    const imgFile = path.join(wsRoot, 'docs', 'report', 'fig.png');
    const cssFile = path.join(wsRoot, 'docs', 'report', 'style.css');
    const appJsFile = path.join(wsRoot, 'docs', 'report', 'app.js');
    const sharedLogo = path.join(wsRoot, 'docs', 'shared', 'logo.svg');
    const sharedUtil = path.join(wsRoot, 'docs', 'shared', 'util.js');
    const sharedFont = path.join(wsRoot, 'docs', 'shared', 'fonts', 'f.woff2');
    const videoFile = path.join(wsRoot, 'docs', 'report', 'clip.mp4');

    await Promise.all([
      fs.mkdir(path.dirname(htmlFile), { recursive: true }),
      fs.mkdir(path.dirname(sharedLogo), { recursive: true }),
      fs.mkdir(path.dirname(sharedFont), { recursive: true }),
    ]);
    await Promise.all([
      fs.writeFile(
        htmlFile,
        `<!doctype html><html><head>
          <link rel="stylesheet" href="./style.css">
          <script type="module" src="./app.js"></script>
        </head><body>
          <img src="./fig.png">
          <img src="../shared/logo.svg">
          <video src="./clip.mp4"></video>
        </body></html>`,
      ),
      fs.writeFile(imgFile, Buffer.from([137, 80, 78, 71, 1])),
      fs.writeFile(
        cssFile,
        `@import "./style.css"; @font-face { src: url("../shared/fonts/f.woff2"); }`,
      ),
      fs.writeFile(appJsFile, `import { label } from '../shared/util.js'; console.log(label);`),
      fs.writeFile(sharedUtil, `import './util.js'; export const label = 'ok';`),
      fs.writeFile(sharedLogo, `<svg xmlns="http://www.w3.org/2000/svg"></svg>`),
      fs.writeFile(sharedFont, Buffer.from('woff2bytes')),
      fs.writeFile(videoFile, Buffer.from('0123456789abcdef')),
    ]);

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });
    const ver = container.artifactRepo.findVersionById(art.id, art.latestVersionId!)!;
    expect(ver.bundleRoot?.endsWith('.bundle')).toBe(true);
    expect(ver.bundleEntryRel).toBe('report/index.html');
    expect(art.previewUrl?.endsWith('/report/index.html')).toBe(true);

    // Delete original workspace files to simulate archive / worktree eviction
    await fs.rm(path.join(wsRoot, 'docs'), { recursive: true, force: true });

    const revealRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: art.id,
      }),
    );
    expect(revealRes.status).toBe(200);
    const revealBody = (await revealRes.json()) as ResolveLocalPathResponse;
    expect(revealBody.status).toBe('snapshot_fallback');
    if (revealBody.status === 'snapshot_fallback') {
      expect(revealBody.filePath).toBe(ver.snapshotPath);
      expect(revealBody.originalPath).toBe(htmlFile);
    }

    const entryRes = await container.app.request(art.previewUrl!);
    expect(entryRes.status).toBe(200);
    expect(entryRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await entryRes.text()).toContain('./fig.png');

    // Resolve sibling & parent assets just like a browser relative to previewUrl
    const base = new URL(art.previewUrl!, 'http://127.0.0.1');
    const checks: Array<[string, string]> = [
      ['./fig.png', 'image/png'],
      ['./style.css', 'text/css; charset=utf-8'],
      ['./app.js', 'text/javascript; charset=utf-8'],
      ['../shared/logo.svg', 'image/svg+xml'],
      ['../shared/util.js', 'text/javascript; charset=utf-8'],
      ['../shared/fonts/f.woff2', 'font/woff2'],
    ];
    for (const [rel, expectedMime] of checks) {
      const url = new URL(rel, base);
      const res = await container.app.request(url.pathname);
      expect(res.status, `expected 200 for ${rel}`).toBe(200);
      expect(res.headers.get('content-type')).toBe(expectedMime);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    }

    // HTTP 206 Range support for video inside bundle
    const videoUrl = new URL('./clip.mp4', base);
    const rangeRes = await container.app.request(videoUrl.pathname, {
      headers: { range: 'bytes=0-3' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-type')).toBe('video/mp4');
    expect(rangeRes.headers.get('content-range')).toBe('bytes 0-3/16');
    expect(await rangeRes.text()).toBe('0123');

    // Missing subpath returns 404; encoded traversal subpath returns 403
    expect((await container.app.request(new URL('./does-not-exist.png', base).pathname)).status).toBe(
      404,
    );
    const traversalPath = `${base.pathname.replace(/\/report\/index\.html$/, '')}/%2e%2e/secret`;
    expect((await container.app.request(traversalPath)).status).toBe(403);

    // Source content endpoint still reads the clean entry HTML file
    const { payload } = await container.artifactService.readTextContent(art.id, ver.id);
    expect(payload.content).toContain('<img src="./fig.png">');
  });

  it('excludes symlink escapes outside workspace root and creates a new bundle version when only a dependency changes', async () => {
    const { container, workspace, tmp } = await setup();
    const wsRoot = workspace.sourcePath;
    const outsideSecret = path.join(tmp, 'secret.txt');
    await fs.writeFile(outsideSecret, 'TOP SECRET');

    const htmlFile = path.join(wsRoot, 'page.html');
    const figFile = path.join(wsRoot, 'fig.png');
    const symlinkEscape = path.join(wsRoot, 'escape.txt');
    await fs.writeFile(htmlFile, `<img src="./fig.png"><iframe src="./escape.txt"></iframe>`);
    await fs.writeFile(figFile, Buffer.from('v1-image-bytes'));
    await fs.symlink(outsideSecret, symlinkEscape);

    const artV1 = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });
    const baseV1 = new URL(artV1.previewUrl!, 'http://127.0.0.1');
    expect((await container.app.request(new URL('./escape.txt', baseV1).pathname)).status).toBe(404);
    expect(await (await container.app.request(new URL('./fig.png', baseV1).pathname)).text()).toBe(
      'v1-image-bytes',
    );

    // Edit ONLY the referenced image without touching page.html
    await fs.writeFile(figFile, Buffer.from('v2-updated-image-bytes'));
    const artV2 = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: htmlFile,
    });
    expect(artV2.latestVersionId).not.toBe(artV1.latestVersionId);

    const baseV2 = new URL(artV2.previewUrl!, 'http://127.0.0.1');
    expect(await (await container.app.request(new URL('./fig.png', baseV2).pathname)).text()).toBe(
      'v2-updated-image-bytes',
    );
    // Version 1 bundle remains immutable
    expect(await (await container.app.request(new URL('./fig.png', baseV1).pathname)).text()).toBe(
      'v1-image-bytes',
    );
  });

  it('idempotently migrates pre-bundle artifact_versions tables', () => {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`
        CREATE TABLE artifact_versions (
          id                TEXT PRIMARY KEY,
          artifact_id       TEXT NOT NULL,
          workspace_id      TEXT NOT NULL,
          version_num       INTEGER NOT NULL,
          snapshot_path     TEXT NOT NULL,
          mime_type         TEXT NOT NULL,
          size_bytes        INTEGER NOT NULL,
          source_mtime_ms   REAL,
          created_at        INTEGER NOT NULL,
          UNIQUE (artifact_id, version_num)
        );
      `);

      ensureArtifactBundleMigrations(db);
      ensureArtifactBundleMigrations(db);

      const cols = db.prepare('PRAGMA table_info(artifact_versions)').all() as Array<{
        name?: string;
      }>;
      const colNames = new Set(cols.map((c) => c.name));
      expect(colNames.has('bundle_root')).toBe(true);
      expect(colNames.has('bundle_entry_rel')).toBe(true);
      expect(colNames.has('bundle_deps_json')).toBe(true);
    } finally {
      db.close();
    }
  });
});
