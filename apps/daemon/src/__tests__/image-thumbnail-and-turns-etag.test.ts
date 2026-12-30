import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import {
  createImageThumbnailResolver,
  isThumbnailableMimeType,
  parseThumbnailWidth,
} from '../http/imageThumbnail';

describe('image thumbnails and turns ETag revalidation', () => {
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

  it('snaps thumbnail widths to bounded buckets and restricts thumbnailable MIME types', () => {
    expect(parseThumbnailWidth(undefined)).toBeNull();
    expect(parseThumbnailWidth('abc')).toBeNull();
    expect(parseThumbnailWidth('0')).toBeNull();
    expect(parseThumbnailWidth('-50')).toBeNull();
    expect(parseThumbnailWidth('10')).toBe(120);
    expect(parseThumbnailWidth('200')).toBe(240);
    expect(parseThumbnailWidth('480')).toBe(480);
    expect(parseThumbnailWidth('900')).toBe(1080);
    expect(parseThumbnailWidth('5000')).toBe(1600);

    expect(isThumbnailableMimeType('image/png')).toBe(true);
    expect(isThumbnailableMimeType('image/jpeg; charset=binary')).toBe(true);
    expect(isThumbnailableMimeType('image/webp')).toBe(true);
    expect(isThumbnailableMimeType('image/svg+xml')).toBe(false);
    expect(isThumbnailableMimeType('image/gif')).toBe(false);
    expect(isThumbnailableMimeType('video/mp4')).toBe(false);
  });

  it('passes through SVG, small files, and falls back gracefully when sips binary is missing', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-'));
    tempDirs.push(tmp);
    const cacheDir = path.join(tmp, 'cache');

    const svgPath = path.join(tmp, 'icon.svg');
    await fs.writeFile(svgPath, '<svg></svg>'.repeat(5000), 'utf8');

    const smallPng = path.join(tmp, 'tiny.png');
    await fs.writeFile(smallPng, Buffer.alloc(1024, 1));

    const largePng = path.join(tmp, 'big.png');
    await fs.writeFile(largePng, Buffer.alloc(64 * 1024, 2));

    const resolver = createImageThumbnailResolver({
      cacheDir,
      sipsPath: '/nonexistent/sips-bin',
    });

    expect(await resolver.resolve(svgPath, 'image/svg+xml', 240)).toEqual({
      filePath: svgPath,
      mimeType: 'image/svg+xml',
    });
    expect(await resolver.resolve(smallPng, 'image/png', 240)).toEqual({
      filePath: smallPng,
      mimeType: 'image/png',
    });
    expect(await resolver.resolve(largePng, 'image/png', 240)).toEqual({
      filePath: largePng,
      mimeType: 'image/png',
    });
  });

  it('downscales oversized PNG images via sips and reuses cached thumbnails', async () => {
    const hasSips = await fs
      .access('/usr/bin/sips')
      .then(() => true)
      .catch(() => false);
    if (!hasSips) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-sips-'));
    tempDirs.push(tmp);
    const cacheDir = path.join(tmp, 'cache');
    const srcPath = path.join(tmp, 'large.bmp');
    // Uncompressed 1000x600 24-bit BMP (~1.8 MB) generated in pure JS with zero dependencies
    const width = 1000;
    const height = 600;
    const rowSize = Math.ceil((width * 3) / 4) * 4;
    const pixelBytes = rowSize * height;
    const bmp = Buffer.alloc(54 + pixelBytes);
    bmp.write('BM', 0, 'ascii');
    bmp.writeUInt32LE(bmp.length, 2);
    bmp.writeUInt32LE(54, 10);
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(width, 18);
    bmp.writeInt32LE(height, 22);
    bmp.writeUInt16LE(1, 26);
    bmp.writeUInt16LE(24, 28);
    bmp.writeUInt32LE(pixelBytes, 34);
    let seed = 0x12345678;
    const nextByte = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 24) & 0xff;
    };
    for (let y = 0; y < height; y += 1) {
      const base = 54 + y * rowSize;
      for (let x = 0; x < width; x += 1) {
        bmp[base + x * 3] = nextByte();
        bmp[base + x * 3 + 1] = nextByte();
        bmp[base + x * 3 + 2] = nextByte();
      }
    }
    await fs.writeFile(srcPath, bmp);

    // Convert BMP fixture to real PNG via sips
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const pngPath = path.join(tmp, 'large.png');
    await promisify(execFile)('/usr/bin/sips', ['-s', 'format', 'png', srcPath, '--out', pngPath]);
    const origStat = await fs.stat(pngPath);

    const resolver = createImageThumbnailResolver({ cacheDir });
    const first = await resolver.resolve(pngPath, 'image/png', 240);
    expect(first.mimeType).toBe('image/png');
    expect(first.filePath).not.toBe(pngPath);
    const thumbStat = await fs.stat(first.filePath);
    expect(thumbStat.size).toBeLessThan(origStat.size);

    const second = await resolver.resolve(pngPath, 'image/png', 240);
    expect(second.filePath).toBe(first.filePath);
  });

  it('returns weak ETag and 304 Not Modified on unchanged settled turns, and updates ETag on new turn', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-etag-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-etag' });
    const container = createDaemonContainer(config);
    containers.push(container);

    container.workspaceRepo.insert({
      id: 'ws_etag',
      directoryId: null,
      primarySessionId: 'ses_etag',
      activeSessionId: 'ses_etag',
      title: 'ETag WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    container.sessionRepo.insert({
      id: 'ses_etag',
      workspaceId: 'ws_etag',
      kind: 'primary',
      title: 'ETag Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 10,
    });
    container.turnRepo.insertTurn({
      id: 'trn_e1',
      sessionId: 'ses_etag',
      seq: 1,
      userText: 'hi',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [{ id: 'ea1', seq: 1, type: 'assistant_text', text: 'hello' }],
      createdAt: 1,
      completedAt: 10,
    });

    const first = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_etag/turns?limit=20&mode=summary',
      { headers: { authorization: 'Bearer tok-etag' } },
    );
    expect(first.status).toBe(200);
    const etag1 = first.headers.get('etag');
    expect(etag1).toMatch(/^W\/"turns:ses_etag:summary:latest:20:/);
    expect(first.headers.get('cache-control')).toBe('no-cache');

    const revalidated = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_etag/turns?limit=20&mode=summary',
      {
        headers: {
          authorization: 'Bearer tok-etag',
          'if-none-match': etag1!,
        },
      },
    );
    expect(revalidated.status).toBe(304);
    expect(revalidated.headers.get('etag')).toBe(etag1);

    // Adding a running turn suppresses ETag
    container.turnRepo.insertTurn({
      id: 'trn_e2',
      sessionId: 'ses_etag',
      seq: 2,
      userText: 'next',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: 20,
    });
    const whileRunning = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_etag/turns?limit=20&mode=summary',
      {
        headers: {
          authorization: 'Bearer tok-etag',
          'if-none-match': etag1!,
        },
      },
    );
    expect(whileRunning.status).toBe(200);
    expect(whileRunning.headers.get('etag')).toBeNull();

    // Completing turn 2 produces a distinct ETag
    container.turnRepo.updateTurnStatus('trn_e2', 'completed', 30);
    const afterComplete = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_etag/turns?limit=20&mode=summary',
      {
        headers: {
          authorization: 'Bearer tok-etag',
          'if-none-match': etag1!,
        },
      },
    );
    expect(afterComplete.status).toBe(200);
    const etag2 = afterComplete.headers.get('etag');
    expect(etag2).toBeTruthy();
    expect(etag2).not.toBe(etag1);
  });
});
