import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DesktopHtmlThumbnailRequest } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import {
  createHtmlThumbnailResolver,
  isHtmlMimeType,
  parseHtmlThumbnailTheme,
  UnavailableHtmlThumbnailRendererClient,
  type HtmlThumbnailRendererClient,
} from '../http/htmlThumbnail';

const SAMPLE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function createFakeRenderer(): HtmlThumbnailRendererClient & {
  calls: DesktopHtmlThumbnailRequest[];
} {
  const calls: DesktopHtmlThumbnailRequest[] = [];
  return {
    isAvailable: true,
    calls,
    async render(req) {
      calls.push(req);
      await new Promise((r) => setTimeout(r, 15));
      const marker = Buffer.from(req.theme, 'utf8');
      const data = Buffer.concat([SAMPLE_JPEG, marker]);
      return {
        mimeType: 'image/jpeg',
        dataBase64: data.toString('base64'),
        width: req.width * 2,
        height: req.height * 2,
      };
    },
  };
}

function seedWorkspaceAndArtifacts(container: DaemonContainer, dir: string) {
  container.workspaceRepo.insert({
    id: 'ws_html',
    directoryId: null,
    primarySessionId: 'ses_html',
    activeSessionId: 'ses_html',
    title: 'HTML WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: dir,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
  });
  container.sessionRepo.insert({
    id: 'ses_html',
    workspaceId: 'ws_html',
    kind: 'primary',
    title: 'Main',
    provider: 'codex',
    modelId: 'gpt-5',
    thinkingLevel: 'medium',
    providerLocked: true,
    status: 'idle',
    turnCount: 0,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  });
}

describe('HTML artifact thumbnails', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('parses themes strictly and matches text/html MIME types', () => {
    expect(parseHtmlThumbnailTheme(undefined)).toBe('light');
    expect(parseHtmlThumbnailTheme('')).toBe('light');
    expect(parseHtmlThumbnailTheme('light')).toBe('light');
    expect(parseHtmlThumbnailTheme('DARK')).toBe('dark');
    expect(parseHtmlThumbnailTheme(' dark ')).toBe('dark');
    expect(parseHtmlThumbnailTheme('sepia')).toBe('light');

    expect(isHtmlMimeType('text/html')).toBe(true);
    expect(isHtmlMimeType('text/html; charset=utf-8')).toBe(true);
    expect(isHtmlMimeType('TEXT/HTML')).toBe(true);
    expect(isHtmlMimeType('image/png')).toBe(false);
    expect(isHtmlMimeType('text/markdown')).toBe(false);
  });

  it('caches per theme, deduplicates concurrent builds, invalidates on file change, and serves cache without renderer', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-html-thumb-'));
    tempDirs.push(tmp);
    const cacheDir = path.join(tmp, 'cache');
    const htmlPath = path.join(tmp, 'page.html');
    await fs.writeFile(htmlPath, '<h1>Hello</h1>', 'utf8');

    const renderer = createFakeRenderer();
    const resolver = createHtmlThumbnailResolver({ cacheDir, renderer });

    // Concurrent calls for same (file, theme) invoke renderer only once.
    const [a, b] = await Promise.all([
      resolver.resolve(htmlPath, 'light'),
      resolver.resolve(htmlPath, 'light'),
    ]);
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(renderer.calls).toHaveLength(1);
    expect(a?.mimeType).toBe('image/jpeg');

    // Different theme produces a separate cached file.
    const dark = await resolver.resolve(htmlPath, 'dark');
    expect(dark).not.toBeNull();
    expect(dark?.filePath).not.toBe(a?.filePath);
    expect(renderer.calls).toHaveLength(2);

    // Existing disk cache is still served even when renderer is unavailable.
    const offlineResolver = createHtmlThumbnailResolver({
      cacheDir,
      renderer: new UnavailableHtmlThumbnailRendererClient(),
    });
    const offlineHit = await offlineResolver.resolve(htmlPath, 'light');
    expect(offlineHit).toEqual(a);

    // Uncached file with unavailable renderer returns null.
    const uncachedPath = path.join(tmp, 'other.html');
    await fs.writeFile(uncachedPath, '<h1>Other</h1>', 'utf8');
    expect(await offlineResolver.resolve(uncachedPath, 'light')).toBeNull();

    // Updating source file invalidates cache key.
    await fs.writeFile(htmlPath, '<h1>Hello Updated World</h1>', 'utf8');
    const updated = await resolver.resolve(htmlPath, 'light');
    expect(updated).not.toBeNull();
    expect(updated?.filePath).not.toBe(a?.filePath);
    expect(renderer.calls).toHaveLength(3);

    // Bundle metadata is included in cache key and forwarded to renderer.
    const bundled = await resolver.resolve(htmlPath, 'light', {
      bundleRoot: path.join(tmp, 'bundle'),
      bundleEntryRel: 'index.html',
    });
    expect(bundled).not.toBeNull();
    expect(bundled?.filePath).not.toBe(updated?.filePath);
    expect(renderer.calls[3]?.bundleRoot).toBe(path.join(tmp, 'bundle'));
    expect(renderer.calls[3]?.bundleEntryRel).toBe('index.html');
  });

  it('serves versioned/unversioned HTML thumbnail routes and handles 503 and 404 cases', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-html-route-'));
    tempDirs.push(tmp);
    const htmlPath = path.join(tmp, 'report.html');
    const pngPath = path.join(tmp, 'pic.png');
    await fs.writeFile(htmlPath, '<h1>Report</h1>', 'utf8');
    await fs.writeFile(pngPath, Buffer.alloc(64, 1));

    const renderer = createFakeRenderer();
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-html' });
    const container = createDaemonContainer(config, { htmlThumbnailRenderer: renderer });
    containers.push(container);
    seedWorkspaceAndArtifacts(container, tmp);

    container.artifactRepo.commitNewVersion({
      artifact: {
        id: 'art_h1',
        workspaceId: 'ws_html',
        sessionId: 'ses_html',
        kind: 'html',
        title: 'report.html',
        snapshotPath: htmlPath,
        mimeType: 'text/html',
        sizeBytes: 15,
        rawUrl: '/api/artifacts/art_h1/versions/ver_h1/raw',
        latestVersionId: 'ver_h1',
        createdAt: 1,
        updatedAt: 1,
      },
      version: {
        id: 'ver_h1',
        artifactId: 'art_h1',
        workspaceId: 'ws_html',
        versionNum: 1,
        snapshotPath: htmlPath,
        mimeType: 'text/html',
        sizeBytes: 15,
        rawUrl: '/api/artifacts/art_h1/versions/ver_h1/raw',
        createdAt: 1,
      },
    });
    container.artifactRepo.commitNewVersion({
      artifact: {
        id: 'art_img',
        workspaceId: 'ws_html',
        sessionId: 'ses_html',
        kind: 'image',
        title: 'pic.png',
        snapshotPath: pngPath,
        mimeType: 'image/png',
        sizeBytes: 64,
        rawUrl: '/api/artifacts/art_img/versions/ver_img/raw',
        latestVersionId: 'ver_img',
        createdAt: 1,
        updatedAt: 1,
      },
      version: {
        id: 'ver_img',
        artifactId: 'art_img',
        workspaceId: 'ws_html',
        versionNum: 1,
        snapshotPath: pngPath,
        mimeType: 'image/png',
        sizeBytes: 64,
        rawUrl: '/api/artifacts/art_img/versions/ver_img/raw',
        createdAt: 1,
      },
    });

    const authHeaders = { authorization: 'Bearer tok-html' };

    const versionedRes = await container.app.request(
      '/api/artifacts/art_h1/versions/ver_h1/thumbnail?theme=dark',
      { headers: authHeaders },
    );
    expect(versionedRes.status).toBe(200);
    expect(versionedRes.headers.get('content-type')).toBe('image/jpeg');
    expect(versionedRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable',
    );
    expect(renderer.calls).toHaveLength(1);
    expect(renderer.calls[0]?.theme).toBe('dark');

    const latestRes = await container.app.request('/api/artifacts/art_h1/thumbnail?theme=light', {
      headers: authHeaders,
    });
    expect(latestRes.status).toBe(200);
    expect(latestRes.headers.get('content-type')).toBe('image/jpeg');
    expect(latestRes.headers.get('cache-control')).toBe('no-store');

    const nonHtmlVersioned = await container.app.request(
      '/api/artifacts/art_img/versions/ver_img/thumbnail',
      { headers: authHeaders },
    );
    expect(nonHtmlVersioned.status).toBe(404);

    const nonHtmlLatest = await container.app.request('/api/artifacts/art_img/thumbnail', {
      headers: authHeaders,
    });
    expect(nonHtmlLatest.status).toBe(404);

    // Offline container returns 503 with Cache-Control: no-store when uncached.
    const tmpOffline = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-html-offline-'));
    tempDirs.push(tmpOffline);
    const offlineHtml = path.join(tmpOffline, 'offline.html');
    await fs.writeFile(offlineHtml, '<h1>Offline</h1>', 'utf8');
    const offlineContainer = createDaemonContainer(
      loadDaemonConfig({
        izzyHome: tmpOffline,
        token: 'tok-off',
        desktopBrowserBridgeUrl: undefined,
        desktopBrowserBridgeToken: undefined,
      }),
    );
    containers.push(offlineContainer);
    seedWorkspaceAndArtifacts(offlineContainer, tmpOffline);
    offlineContainer.artifactRepo.commitNewVersion({
      artifact: {
        id: 'art_off',
        workspaceId: 'ws_html',
        sessionId: 'ses_html',
        kind: 'html',
        title: 'offline.html',
        snapshotPath: offlineHtml,
        mimeType: 'text/html',
        sizeBytes: 16,
        rawUrl: '/api/artifacts/art_off/versions/ver_off/raw',
        latestVersionId: 'ver_off',
        createdAt: 1,
        updatedAt: 1,
      },
      version: {
        id: 'ver_off',
        artifactId: 'art_off',
        workspaceId: 'ws_html',
        versionNum: 1,
        snapshotPath: offlineHtml,
        mimeType: 'text/html',
        sizeBytes: 16,
        rawUrl: '/api/artifacts/art_off/versions/ver_off/raw',
        createdAt: 1,
      },
    });

    const offRes = await offlineContainer.app.request(
      '/api/artifacts/art_off/versions/ver_off/thumbnail?theme=light',
      { headers: { authorization: 'Bearer tok-off' } },
    );
    expect(offRes.status).toBe(503);
    expect(offRes.headers.get('cache-control')).toBe('no-store');
  });
});
