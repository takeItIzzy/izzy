import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  CreateWorkspaceResponse,
  LocalPreviewContentResponse,
  ResolveLocalPathResponse,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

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

function makeAuthGet(token: string, urlPath: string): Request {
  return new Request(`http://127.0.0.1${urlPath}`, {
    headers: { authorization: `Bearer ${token}` },
  });
}

describe('POST /api/workspaces/:id/local-path/resolve & ephemeral local preview', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-local-reveal-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-local-reveal';
    const izzyHome = path.join(tmp, 'izzy-home');
    const mainRepo = path.join(tmp, 'main-repo');
    const worktreeDir = path.join(tmp, 'worktree');
    await Promise.all([
      fs.mkdir(mainRepo, { recursive: true }),
      fs.mkdir(worktreeDir, { recursive: true }),
    ]);

    const container = createDaemonContainer(loadDaemonConfig({ izzyHome, token }));
    cleanups.push(() => container.close());

    const wsRes = await container.app.request(
      makeAuthReq(token, '/api/workspaces', { directoryId: null }),
    );
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
    await fs.mkdir(workspace.sourcePath, { recursive: true });

    const realMainRepo = await fs.realpath(mainRepo);
    const realWorktreeDir = await fs.realpath(worktreeDir);

    return { container, token, workspace, mainRepo: realMainRepo, worktreeDir: realWorktreeDir };
  }

  it('returns source with entryType and blocks system, izzyHome, and traversal paths', async () => {
    const { container, token, workspace } = await setup();
    const docFile = path.join(workspace.sourcePath, 'docs', 'report.html');
    const scriptFile = path.join(workspace.sourcePath, 'scripts', 'build.py');
    const internalFile = path.join(container.config.izzyHome, 'internal-secret.txt');
    await fs.mkdir(path.dirname(docFile), { recursive: true });
    await fs.mkdir(path.dirname(scriptFile), { recursive: true });
    await fs.writeFile(docFile, '<h1>Hi</h1>');
    await fs.writeFile(scriptFile, 'print("ok")');
    await fs.writeFile(internalFile, 'internal');

    const realDocFile = await fs.realpath(docFile);
    const realScriptFile = await fs.realpath(scriptFile);

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: docFile,
    });

    const artRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: art.id,
      }),
    );
    expect(artRes.status).toBe(200);
    expect((await artRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'source',
      filePath: realDocFile,
      entryType: 'file',
    });

    const targetRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'target',
        rawTarget: `file://${scriptFile}#L1-L10`,
      }),
    );
    expect(targetRes.status).toBe(200);
    expect((await targetRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'source',
      filePath: realScriptFile,
      entryType: 'file',
    });

    for (const blocked of ['/etc/hosts', internalFile, '../escape.py']) {
      const blockedRes = await container.app.request(
        makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
          kind: 'target',
          rawTarget: blocked,
        }),
      );
      expect(blockedRes.status).toBe(200);
      expect(((await blockedRes.json()) as ResolveLocalPathResponse).status, blocked).toBe(
        'blocked',
      );
    }
  });

  it('serves ephemeral local HTML preview with relative Range media and audio without persisting artifacts', async () => {
    const { container, token, workspace, mainRepo } = await setup();
    const deliveryDir = path.join(mainRepo, 'deliveries', 'release-1');
    const htmlFile = path.join(deliveryDir, 'ADE.html');
    const videoFile = path.join(deliveryDir, 'ADE.mp4');
    const audioFile = path.join(deliveryDir, 'ADE-voice.m4a');
    const jsonFile = path.join(deliveryDir, 'recovery-receipt.json');
    const escapeLink = path.join(deliveryDir, 'escape-hosts');
    await fs.mkdir(deliveryDir, { recursive: true });
    await Promise.all([
      fs.writeFile(
        htmlFile,
        `<!doctype html><video src="ADE.mp4"></video><audio src="ADE-voice.m4a"></audio>`,
      ),
      fs.writeFile(videoFile, Buffer.from('0123456789abcdef')),
      fs.writeFile(audioFile, Buffer.from('m4abytes')),
      fs.writeFile(jsonFile, '{"ok":true}'),
      fs.symlink('/etc/hosts', escapeLink),
    ]);

    const realHtmlFile = await fs.realpath(htmlFile);
    const realDeliveryDir = await fs.realpath(deliveryDir);
    const realJsonFile = await fs.realpath(jsonFile);

    const htmlRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'target',
        rawTarget: htmlFile,
      }),
    );
    expect(htmlRes.status).toBe(200);
    const htmlBody = (await htmlRes.json()) as ResolveLocalPathResponse;
    expect(htmlBody.status).toBe('source');
    if (htmlBody.status !== 'source' || !htmlBody.preview?.previewUrl || !htmlBody.preview.contentUrl) {
      throw new Error('Expected source response with HTML preview descriptor');
    }
    expect(htmlBody.entryType).toBe('file');
    expect(htmlBody.filePath).toBe(realHtmlFile);
    expect(htmlBody.preview.kind).toBe('html');

    // Zero artifact rows created by ephemeral preview
    expect(container.artifactRepo.listByWorkspace(workspace.id)).toEqual([]);

    // Entry HTML served under /preview/local with no-store
    const entryRes = await container.app.request(htmlBody.preview.previewUrl);
    expect(entryRes.status).toBe(200);
    expect(entryRes.headers.get('cache-control')).toBe('no-store');
    expect(entryRes.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await entryRes.text()).toContain('ADE.mp4');

    // Relative sibling video supports HTTP 206 Range and audio gets audio/mp4 MIME
    const base = new URL(htmlBody.preview.previewUrl, 'http://127.0.0.1');
    const videoRes = await container.app.request(new URL('ADE.mp4', base).pathname, {
      headers: { range: 'bytes=0-3' },
    });
    expect(videoRes.status).toBe(206);
    expect(videoRes.headers.get('content-type')).toBe('video/mp4');
    expect(videoRes.headers.get('content-range')).toBe('bytes 0-3/16');
    expect(await videoRes.text()).toBe('0123');

    const audioRes = await container.app.request(new URL('ADE-voice.m4a', base).pathname);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get('content-type')).toBe('audio/mp4');

    // Symlink escape outside containment root is blocked (403)
    const escapeRes = await container.app.request(new URL('escape-hosts', base).pathname);
    expect(escapeRes.status).toBe(403);

    // Source content endpoint reads live text without DB persistence
    const contentRes = await container.app.request(makeAuthGet(token, htmlBody.preview.contentUrl));
    expect(contentRes.status).toBe(200);
    expect(contentRes.headers.get('cache-control')).toBe('no-store');
    const contentPayload = (await contentRes.json()) as LocalPreviewContentResponse;
    expect(contentPayload.content).toContain('<video src="ADE.mp4">');

    // Directory and non-previewable file return no preview descriptor
    const dirRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'target',
        rawTarget: `${deliveryDir}/`,
      }),
    );
    expect((await dirRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'source',
      filePath: realDeliveryDir,
      entryType: 'directory',
    });

    const jsonRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'target',
        rawTarget: jsonFile,
      }),
    );
    expect((await jsonRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'source',
      filePath: realJsonFile,
      entryType: 'file',
    });
  });

  it('never probes the main repo for cleaned/evicted git worktrees and falls back to the pinned snapshot version', async () => {
    const { container, token, workspace, mainRepo, worktreeDir } = await setup();
    const relPath = 'docs/design.html';
    const mainRepoTwin = path.join(mainRepo, relPath);
    const wtFile = path.join(worktreeDir, relPath);
    await fs.mkdir(path.dirname(mainRepoTwin), { recursive: true });
    await fs.mkdir(path.dirname(wtFile), { recursive: true });
    await fs.writeFile(mainRepoTwin, '<h1>MAIN REPO DIFFERENT FILE</h1>');
    await fs.writeFile(wtFile, '<h1>v1</h1>');

    container.workspaceRepo.updateWorktreeMeta(workspace.id, {
      worktreePath: worktreeDir,
      worktreeState: 'active',
    });
    container.db.sqlite
      .prepare('UPDATE workspaces SET kind = ?, source_path = ? WHERE id = ?')
      .run('git', mainRepo, workspace.id);

    const artV1 = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: wtFile,
    });
    await fs.writeFile(wtFile, '<h1>v2 updated</h1>');
    const artV2 = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: wtFile,
    });
    expect(artV2.latestVersionId).not.toBe(artV1.latestVersionId);

    container.workspaceRepo.updateWorktreeMeta(workspace.id, {
      worktreePath: null,
      worktreeState: 'cleaned',
    });
    await fs.rm(worktreeDir, { recursive: true, force: true });

    const storedV1 = container.artifactRepo.findVersionById(artV1.id, artV1.latestVersionId!)!;
    const storedV2 = container.artifactRepo.findVersionById(artV2.id, artV2.latestVersionId!)!;

    const latestRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: artV2.id,
      }),
    );
    expect((await latestRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'snapshot_fallback',
      filePath: storedV2.snapshotPath,
      originalPath: relPath,
    });

    const pinnedRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: artV1.id,
        versionId: artV1.latestVersionId,
      }),
    );
    expect((await pinnedRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'snapshot_fallback',
      filePath: storedV1.snapshotPath,
      originalPath: relPath,
    });

    const relTargetRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'target',
        rawTarget: relPath,
      }),
    );
    expect((await relTargetRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'missing',
      originalPath: relPath,
    });
  });

  it('falls back to snapshot for deleted temp files and returns missing when both source and snapshot are gone', async () => {
    const { container, token, workspace } = await setup();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-reveal-tmp-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const tmpImg = path.join(tmpDir, 'shot.png');
    await fs.writeFile(tmpImg, Buffer.from([137, 80, 78, 71]));
    const realTmpImg = await fs.realpath(tmpImg);

    const art = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: workspace.primarySessionId,
      filePath: tmpImg,
    });
    const stored = container.artifactRepo.findById(art.id)!;

    await fs.rm(tmpImg);
    const fallbackRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: art.id,
      }),
    );
    expect((await fallbackRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'snapshot_fallback',
      filePath: stored.snapshotPath,
      originalPath: realTmpImg,
    });

    await fs.rm(stored.snapshotPath);
    const missingRes = await container.app.request(
      makeAuthReq(token, `/api/workspaces/${workspace.id}/local-path/resolve`, {
        kind: 'artifact',
        artifactId: art.id,
      }),
    );
    expect((await missingRes.json()) as ResolveLocalPathResponse).toEqual({
      status: 'missing',
      originalPath: realTmpImg,
    });
  });
});
