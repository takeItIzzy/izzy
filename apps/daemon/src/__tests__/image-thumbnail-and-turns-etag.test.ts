import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import {
  createImageProcessor,
  isThumbnailableMimeType,
  parseImageFormat,
  parseThumbnailWidth,
} from '../media/imageProcessor';
import { createMediaCache } from '../media/mediaCache';
import type { HostMediaToolchain } from '../media/mediaCapabilities';

const execFileAsync = promisify(execFile);

function makeToolchain(overrides: Partial<HostMediaToolchain> = {}): HostMediaToolchain {
  return {
    sharpAvailable: false,
    sipsPath: null,
    ffmpegPath: null,
    ffprobePath: null,
    videoEncoder: null,
    avconvertPath: null,
    qlmanagePath: null,
    capabilities: { imageWebp: false, videoPoster: false, videoPreview: false },
    ...overrides,
  };
}

async function generateNoisyPng(dir: string): Promise<string> {
  const srcPath = path.join(dir, 'large.bmp');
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
  const pngPath = path.join(dir, 'large.png');
  await execFileAsync('/usr/bin/sips', ['-s', 'format', 'png', srcPath, '--out', pngPath]);
  return pngPath;
}

describe('image processor and turns ETag revalidation', () => {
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

  it('snaps thumbnail widths, parses WebP format, and restricts thumbnailable MIME types', () => {
    expect(parseThumbnailWidth(undefined)).toBeNull();
    expect(parseThumbnailWidth('abc')).toBeNull();
    expect(parseThumbnailWidth('0')).toBeNull();
    expect(parseThumbnailWidth('-50')).toBeNull();
    expect(parseThumbnailWidth('10')).toBe(120);
    expect(parseThumbnailWidth('200')).toBe(240);
    expect(parseThumbnailWidth('480')).toBe(480);
    expect(parseThumbnailWidth('900')).toBe(1080);
    expect(parseThumbnailWidth('5000')).toBe(1600);

    expect(parseImageFormat(undefined)).toBeUndefined();
    expect(parseImageFormat('avif')).toBeUndefined();
    expect(parseImageFormat('webp')).toBe('webp');
    expect(parseImageFormat(' WEBP ')).toBe('webp');

    expect(isThumbnailableMimeType('image/png')).toBe(true);
    expect(isThumbnailableMimeType('image/jpeg; charset=binary')).toBe(true);
    expect(isThumbnailableMimeType('image/webp')).toBe(true);
    expect(isThumbnailableMimeType('image/svg+xml')).toBe(false);
    expect(isThumbnailableMimeType('image/gif')).toBe(false);
    expect(isThumbnailableMimeType('video/mp4')).toBe(false);
  });

  it('passes through SVG, small files, and falls back when neither sharp nor sips is available', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-'));
    tempDirs.push(tmp);
    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });

    const svgPath = path.join(tmp, 'icon.svg');
    await fs.writeFile(svgPath, '<svg></svg>'.repeat(5000), 'utf8');

    const smallPng = path.join(tmp, 'tiny.png');
    await fs.writeFile(smallPng, Buffer.alloc(1024, 1));

    const largePng = path.join(tmp, 'big.png');
    await fs.writeFile(largePng, Buffer.alloc(64 * 1024, 2));

    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain(),
    });

    try {
      expect(await processor.resolve(svgPath, 'image/svg+xml', { width: 240, format: 'webp' })).toEqual({
        filePath: svgPath,
        mimeType: 'image/svg+xml',
      });
      expect(await processor.resolve(smallPng, 'image/png', { width: 240, format: 'webp' })).toEqual({
        filePath: smallPng,
        mimeType: 'image/png',
      });
      expect(await processor.resolve(largePng, 'image/png', { width: 240, format: 'webp' })).toEqual({
        filePath: largePng,
        mimeType: 'image/png',
      });
    } finally {
      mediaCache.dispose();
    }
  });

  it('converts oversized PNG to WebP via sharp, deduplicates concurrent calls, and guards size growth', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-sharp-'));
    tempDirs.push(tmp);
    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });

    const sharpMod = await import('sharp');
    const sharp = sharpMod.default;
    const pngPath = path.join(tmp, 'noisy.png');
    const width = 1000;
    const height = 600;
    const pixels = Buffer.allocUnsafe(width * height * 3);
    let seed = 0x51a7b3c1;
    for (let i = 0; i < pixels.length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = (seed >>> 24) & 0xff;
    }
    await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(pngPath);
    const origStat = await fs.stat(pngPath);

    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () =>
        makeToolchain({
          sharpAvailable: true,
          capabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
        }),
    });

    try {
      const [first, concurrent] = await Promise.all([
        processor.resolve(pngPath, 'image/png', { width: 480, format: 'webp' }),
        processor.resolve(pngPath, 'image/png', { width: 480, format: 'webp' }),
      ]);
      expect(first.mimeType).toBe('image/webp');
      expect(concurrent.filePath).toBe(first.filePath);
      expect(first.filePath).toContain(path.join('media', 'images'));

      const outBuf = await fs.readFile(first.filePath);
      expect(outBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(outBuf.subarray(8, 12).toString('ascii')).toBe('WEBP');
      expect(outBuf.byteLength).toBeLessThan(origStat.size);

      // Guard: if encoded output >= source size, return original
      const solidPath = path.join(tmp, 'solid.png');
      const paddedSolid = await sharp({
        create: { width: 1200, height: 800, channels: 3, background: { r: 20, g: 40, b: 80 } },
      })
        .png({ compressionLevel: 9 })
        .toBuffer();
      await fs.writeFile(solidPath, paddedSolid);
      // Force >32KB small-compressible image: create a sharp mock that emits oversized output
      const bigFile = path.join(tmp, 'bigger-guard.png');
      await fs.writeFile(bigFile, Buffer.alloc(40 * 1024, 1));
      const guardCache = createMediaCache({ rootDir: path.join(tmp, 'guard-media') });
      const guardProcessor = createImageProcessor({
        mediaCache: guardCache,
        getToolchain: async () =>
          makeToolchain({
            sharpAvailable: true,
            capabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
          }),
        loadSharpFn: async () => () => ({
          rotate() { return this; },
          resize() { return this; },
          webp() { return this; },
          png() { return this; },
          jpeg() { return this; },
          async toFile(dest: string) {
            await fs.writeFile(dest, Buffer.alloc(50 * 1024, 9));
          },
        }),
      });
      try {
        expect(
          await guardProcessor.resolve(bigFile, 'image/png', { width: 480, format: 'webp' }),
        ).toEqual({ filePath: bigFile, mimeType: 'image/png' });
      } finally {
        guardCache.dispose();
      }
    } finally {
      mediaCache.dispose();
    }
  });

  it('falls back to sips on macOS when sharp is unavailable and reuses cached thumbnails', async () => {
    const hasSips = await fs
      .access('/usr/bin/sips')
      .then(() => true)
      .catch(() => false);
    if (!hasSips) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-sips-'));
    tempDirs.push(tmp);
    const pngPath = await generateNoisyPng(tmp);
    const origStat = await fs.stat(pngPath);
    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });

    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain({ sharpAvailable: false, sipsPath: '/usr/bin/sips' }),
    });

    try {
      const first = await processor.resolve(pngPath, 'image/png', { width: 240, format: 'webp' });
      expect(first.mimeType).toBe('image/png');
      expect(first.filePath).not.toBe(pngPath);
      const thumbStat = await fs.stat(first.filePath);
      expect(thumbStat.size).toBeLessThan(origStat.size);

      const second = await processor.resolve(pngPath, 'image/png', { width: 240, format: 'webp' });
      expect(second.filePath).toBe(first.filePath);
    } finally {
      mediaCache.dispose();
    }
  });

  it('routes image/heic directly to sips even when sharp is available and caches the fallback result', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-heic-'));
    tempDirs.push(tmp);
    const heicPath = path.join(tmp, 'photo.heic');
    await fs.writeFile(heicPath, Buffer.alloc(64 * 1024, 3));
    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });
    let sharpCalls = 0;
    let sipsCalls = 0;

    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () =>
        makeToolchain({
          sharpAvailable: true,
          sipsPath: '/usr/bin/sips',
          capabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
        }),
      loadSharpFn: async () => () => {
        sharpCalls += 1;
        throw new Error('HEIC unsupported');
      },
      runSips: async (_bin, args) => {
        sipsCalls += 1;
        await fs.writeFile(args[args.length - 1]!, Buffer.alloc(16 * 1024, 7));
      },
    });

    try {
      const first = await processor.resolve(heicPath, 'image/heic', { width: 480, format: 'webp' });
      expect(first.mimeType).toBe('image/jpeg');
      expect(first.filePath).toMatch(/\.jpg$/);
      expect(sharpCalls).toBe(0);
      expect(sipsCalls).toBe(1);

      const second = await processor.resolve(heicPath, 'image/heic', { width: 480, format: 'webp' });
      expect(second).toEqual(first);
      expect(sharpCalls).toBe(0);
      expect(sipsCalls).toBe(1);
    } finally {
      mediaCache.dispose();
    }
  });

  it('falls back to sips and hits cache when sharp throws at encode time', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-fb-cache-'));
    tempDirs.push(tmp);
    const imgPath = path.join(tmp, 'sample.png');
    await fs.writeFile(imgPath, Buffer.alloc(64 * 1024, 4));
    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });
    let sharpCalls = 0;
    let sipsCalls = 0;

    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () =>
        makeToolchain({
          sharpAvailable: true,
          sipsPath: '/usr/bin/sips',
          capabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
        }),
      loadSharpFn: async () => () => ({
        rotate() { return this; },
        resize() { return this; },
        webp() { return this; },
        png() { return this; },
        jpeg() { return this; },
        async toFile() {
          sharpCalls += 1;
          throw new Error('decode failed');
        },
      }),
      runSips: async (_bin, args) => {
        sipsCalls += 1;
        await fs.writeFile(args[args.length - 1]!, Buffer.alloc(12 * 1024, 8));
      },
    });

    try {
      const first = await processor.resolve(imgPath, 'image/png', { width: 480, format: 'webp' });
      expect(first.mimeType).toBe('image/png');
      expect(sharpCalls).toBe(1);
      expect(sipsCalls).toBe(1);

      const second = await processor.resolve(imgPath, 'image/png', { width: 480, format: 'webp' });
      expect(second).toEqual(first);
      expect(sharpCalls).toBe(1);
      expect(sipsCalls).toBe(1);
    } finally {
      mediaCache.dispose();
    }
  });

  it('does not return cached non-WebP PNG when requesting WebP with healthy sharp', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-thumb-no-collision-'));
    tempDirs.push(tmp);
    const sharpMod = await import('sharp');
    const sharp = sharpMod.default;
    const pngPath = path.join(tmp, 'photo.png');
    const width = 1000;
    const height = 600;
    const pixels = Buffer.allocUnsafe(width * height * 3);
    let seed = 0x2468ace1;
    for (let i = 0; i < pixels.length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = (seed >>> 24) & 0xff;
    }
    await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(pngPath);

    const mediaCache = createMediaCache({ rootDir: path.join(tmp, 'media') });
    let sipsCalls = 0;
    const processor = createImageProcessor({
      mediaCache,
      getToolchain: async () =>
        makeToolchain({
          sharpAvailable: true,
          sipsPath: '/usr/bin/sips',
          capabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
        }),
      runSips: async () => {
        sipsCalls += 1;
        throw new Error('sips should not be invoked when sharp is healthy');
      },
    });

    try {
      const pngRes = await processor.resolve(pngPath, 'image/png', { width: 480 });
      expect(pngRes.mimeType).toBe('image/png');
      expect(pngRes.filePath).toMatch(/\.png$/);

      const webpRes = await processor.resolve(pngPath, 'image/png', { width: 480, format: 'webp' });
      expect(webpRes.mimeType).toBe('image/webp');
      expect(webpRes.filePath).toMatch(/\.webp$/);
      const webpBuf = await fs.readFile(webpRes.filePath);
      expect(webpBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(webpBuf.subarray(8, 12).toString('ascii')).toBe('WEBP');
      expect(sipsCalls).toBe(0);
    } finally {
      mediaCache.dispose();
    }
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
