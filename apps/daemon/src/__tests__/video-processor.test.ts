import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ArtifactMediaMetaResponse, CreateWorkspaceResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createImageProcessor } from '../media/imageProcessor';
import { createMediaCache } from '../media/mediaCache';
import type { HostMediaToolchain } from '../media/mediaCapabilities';
import { createVideoProcessor } from '../media/videoProcessor';

const execFileAsync = promisify(execFile);

function makeToolchain(overrides: Partial<HostMediaToolchain> = {}): HostMediaToolchain {
  return {
    sharpAvailable: true,
    sipsPath: null,
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    videoEncoder: 'h264_videotoolbox',
    avconvertPath: null,
    qlmanagePath: null,
    capabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    ...overrides,
  };
}

describe('VideoProcessor & media HTTP routes', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  async function makeDir(): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-vid-'));
    tempDirs.push(dir);
    return dir;
  }

  it('passes through lightweight faststart H.264 MP4 and remuxes non-faststart without re-encoding', async () => {
    const dir = await makeDir();
    const videoPath = path.join(dir, 'small.mp4');
    await fsp.writeFile(videoPath, Buffer.alloc(100_000, 1));
    const mediaCache = createMediaCache({ rootDir: path.join(dir, 'media') });
    const execCalls: string[] = [];
    let fastStart = true;

    const imageProcessor = createImageProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain(),
    });
    const videoProcessor = createVideoProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain(),
      imageProcessor,
      checkFastStart: async () => fastStart,
      runExec: async (bin, args) => {
        execCalls.push(`${bin} ${args.join(' ')}`);
        if (bin === 'ffprobe') {
          return {
            stdout: JSON.stringify({
              streams: [
                {
                  codec_type: 'video',
                  codec_name: 'h264',
                  width: 1280,
                  height: 720,
                  duration: '5.0',
                  bit_rate: '1500000',
                },
              ],
            }),
            stderr: '',
          };
        }
        const outPath = args[args.length - 1]!;
        await fsp.writeFile(outPath, Buffer.alloc(101_000, 2));
        return { stdout: '', stderr: '' };
      },
    });

    try {
      const metaFast = await videoProcessor.probeMediaMeta(videoPath, 'video/mp4');
      expect(metaFast).toEqual({
        durationSec: 5,
        width: 1280,
        height: 720,
        sizeBytes: 100_000,
        previewStatus: 'passthrough',
        previewSizeBytes: null,
      });
      const passthrough = await videoProcessor.resolvePreviewVideo(videoPath, 'video/mp4');
      expect(passthrough).toEqual({ filePath: videoPath, mimeType: 'video/mp4', variant: 'passthrough' });
      expect(execCalls.filter((c) => c.startsWith('ffmpeg'))).toHaveLength(0);

      // Rewrite file with new size to invalidate probe cache and test remux branch
      fastStart = false;
      await fsp.writeFile(videoPath, Buffer.alloc(102_000, 1));
      const metaRemux = await videoProcessor.probeMediaMeta(videoPath, 'video/mp4');
      expect(metaRemux.previewStatus).toBe('available');
      const remuxed = await videoProcessor.resolvePreviewVideo(videoPath, 'video/mp4');
      expect(remuxed.variant).toBe('preview');
      const remuxCmd = execCalls.find((c) => c.startsWith('ffmpeg'));
      expect(remuxCmd).toContain('-c copy');
      expect(remuxCmd).toContain('+faststart');
    } finally {
      mediaCache.dispose();
    }
  });

  it('transcodes heavy/WebM videos, falls back to avconvert/unavailable, dedups inFlight, and guards output size', async () => {
    const dir = await makeDir();
    const webmPath = path.join(dir, 'heavy.webm');
    await fsp.writeFile(webmPath, Buffer.alloc(200_000, 1));
    const mediaCache = createMediaCache({ rootDir: path.join(dir, 'media') });
    let markTranscodeStarted!: () => void;
    const transcodeStarted = new Promise<void>((resolve) => {
      markTranscodeStarted = resolve;
    });
    let releaseTranscode!: () => void;
    let ffmpegCalls = 0;

    const imageProcessor = createImageProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain({ videoEncoder: 'libx264' }),
    });
    const videoProcessor = createVideoProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain({ videoEncoder: 'libx264' }),
      imageProcessor,
      checkFastStart: async () => false,
      runExec: async (bin, args) => {
        if (bin === 'ffprobe') {
          return {
            stdout: JSON.stringify({
              streams: [{ codec_type: 'video', codec_name: 'vp9', width: 1920, height: 1080, duration: '10' }],
            }),
            stderr: '',
          };
        }
        ffmpegCalls += 1;
        markTranscodeStarted();
        await new Promise<void>((resolve) => {
          releaseTranscode = resolve;
        });
        await fsp.writeFile(args[args.length - 1]!, Buffer.alloc(90_000, 3));
        return { stdout: '', stderr: '' };
      },
    });

    try {
      const p1 = videoProcessor.resolvePreviewVideo(webmPath, 'video/webm');
      const p2 = videoProcessor.resolvePreviewVideo(webmPath, 'video/webm');
      await transcodeStarted;
      const duringMeta = await videoProcessor.probeMediaMeta(webmPath, 'video/webm');
      expect(duringMeta.previewStatus).toBe('processing');
      releaseTranscode();
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(ffmpegCalls).toBe(1);
      expect(r1.variant).toBe('preview');
      expect(r2.filePath).toBe(r1.filePath);

      const readyMeta = await videoProcessor.probeMediaMeta(webmPath, 'video/webm');
      expect(readyMeta.previewStatus).toBe('ready');
      expect(readyMeta.previewSizeBytes).toBe(90_000);
    } finally {
      mediaCache.dispose();
    }

    // macOS avconvert fallback handles MP4/MOV, not WebM; size guard rejects larger output
    const mp4Path = path.join(dir, 'clip.mp4');
    await fsp.writeFile(mp4Path, Buffer.alloc(100_000, 4));
    const fbCache = createMediaCache({ rootDir: path.join(dir, 'fb-media') });
    let avCalls = 0;
    const fbProcessor = createVideoProcessor({
      mediaCache: fbCache,
      getToolchain: async () =>
        makeToolchain({
          ffmpegPath: null,
          ffprobePath: null,
          videoEncoder: null,
          avconvertPath: '/usr/bin/avconvert',
        }),
      imageProcessor: createImageProcessor({
        mediaCache: fbCache,
        getToolchain: async () => makeToolchain({ sharpAvailable: false }),
      }),
      runExec: async (_bin, args) => {
        avCalls += 1;
        const outIdx = args.indexOf('--output');
        await fsp.writeFile(args[outIdx + 1]!, Buffer.alloc(150_000, 5));
        return { stdout: '', stderr: '' };
      },
    });
    try {
      expect((await fbProcessor.probeMediaMeta(webmPath, 'video/webm')).previewStatus).toBe('unavailable');
      expect((await fbProcessor.probeMediaMeta(mp4Path, 'video/mp4')).previewStatus).toBe('available');
      expect((await fbProcessor.resolvePreviewVideo(mp4Path, 'video/mp4')).variant).toBe('original');
      expect(avCalls).toBe(1);
      // Remembered rejection skips re-running avconvert and reports unavailable
      expect((await fbProcessor.probeMediaMeta(mp4Path, 'video/mp4')).previewStatus).toBe('unavailable');
      expect((await fbProcessor.resolvePreviewVideo(mp4Path, 'video/mp4')).variant).toBe('original');
      expect(avCalls).toBe(1);
    } finally {
      fbCache.dispose();
    }
  });

  it('extracts WebP posters and 720p faststart previews with real ffmpeg and serves media HTTP routes', async () => {
    const canRunRealFfmpeg = await Promise.all([
      execFileAsync('ffmpeg', ['-version']),
      execFileAsync('ffprobe', ['-version']),
      execFileAsync('ffmpeg', ['-hide_banner', '-encoders']),
    ])
      .then(([, , encoders]) => /\blibx264\b/.test(encoders.stdout))
      .catch(() => false);
    if (!canRunRealFfmpeg) return;

    const izzyHome = await makeDir();
    const token = 'tok-media-routes';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token, autoServeTailscale: false }),
    );
    try {
      const wsRes = await container.app.request('http://127.0.0.1/api/workspaces', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ directoryId: null }),
      });
      const { workspace } = (await wsRes.json()) as CreateWorkspaceResponse;
      await fsp.mkdir(workspace.sourcePath, { recursive: true });

      // Generate a 1s 1280x720 noisy MP4 fixture via ffmpeg
      const videoPath = path.join(workspace.sourcePath, 'demo.mp4');
      await execFileAsync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1:size=1280x720:rate=15',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-b:v',
        '3000k',
        videoPath,
      ]);

      const videoArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: workspace.primarySessionId,
        filePath: videoPath,
      });

      // Generate a noisy PNG fixture for WebP route check
      const sharp = (await import('sharp')).default;
      const imgPath = path.join(workspace.sourcePath, 'shot.png');
      const pixels = Buffer.allocUnsafe(900 * 600 * 3);
      let seed = 42;
      for (let i = 0; i < pixels.length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels[i] = (seed >>> 24) & 0xff;
      }
      await sharp(pixels, { raw: { width: 900, height: 600, channels: 3 } }).png().toFile(imgPath);
      const imgArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: workspace.primarySessionId,
        filePath: imgPath,
      });

      // Upload image attachment and verify WebP serving
      const form = new FormData();
      form.set('files', new Blob([await fsp.readFile(imgPath)], { type: 'image/png' }), 'shot.png');
      const uploadRes = await container.app.request(
        `http://127.0.0.1/api/workspaces/${workspace.id}/attachments`,
        { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form },
      );
      expect(uploadRes.status).toBe(201);
      const { attachments } = (await uploadRes.json()) as { attachments: Array<{ id: string; assetUrl: string }> };
      const attWebp = await container.app.request(
        `http://127.0.0.1${attachments[0]!.assetUrl}?w=480&fmt=webp`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(attWebp.status).toBe(200);
      expect(attWebp.headers.get('content-type')).toBe('image/webp');

      // Artifact image WebP routes (versioned + unversioned)
      const imgVerWebp = await container.app.request(
        `http://127.0.0.1${imgArt.rawUrl}?w=480&fmt=webp`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(imgVerWebp.status).toBe(200);
      expect(imgVerWebp.headers.get('content-type')).toBe('image/webp');
      expect(imgVerWebp.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');

      const imgLatestWebp = await container.app.request(
        `http://127.0.0.1/api/artifacts/${imgArt.id}/raw?w=480&fmt=webp`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(imgLatestWebp.status).toBe(200);
      expect(imgLatestWebp.headers.get('content-type')).toBe('image/webp');
      expect(imgLatestWebp.headers.get('cache-control')).toBe('no-store');

      // Non-video returns 404 on /poster and /media-meta
      expect(
        (
          await container.app.request(`http://127.0.0.1/api/artifacts/${imgArt.id}/poster`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await container.app.request(`http://127.0.0.1/api/artifacts/${imgArt.id}/media-meta`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
      ).toBe(404);

      // Video poster (WebP)
      const posterRes = await container.app.request(
        `http://127.0.0.1/api/artifacts/${videoArt.id}/versions/${videoArt.latestVersionId}/poster?w=480&fmt=webp`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(posterRes.status).toBe(200);
      expect(posterRes.headers.get('content-type')).toBe('image/webp');
      expect(posterRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
      const posterBuf = Buffer.from(await posterRes.arrayBuffer());
      expect(posterBuf.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(posterBuf.subarray(8, 12).toString('ascii')).toBe('WEBP');

      // Video media-meta
      const metaRes = await container.app.request(
        `http://127.0.0.1/api/artifacts/${videoArt.id}/versions/${videoArt.latestVersionId}/media-meta`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(metaRes.status).toBe(200);
      const meta = (await metaRes.json()) as ArtifactMediaMetaResponse;
      expect(meta.width).toBe(1280);
      expect(meta.height).toBe(720);
      expect(meta.durationSec).toBeGreaterThan(0.5);

      // Video preview route with Range + X-Izzy-Media-Variant header
      const previewRes = await container.app.request(
        `http://127.0.0.1${videoArt.rawUrl}?quality=preview`,
        { headers: { authorization: `Bearer ${token}`, range: 'bytes=0-15' } },
      );
      expect(previewRes.status).toBe(206);
      expect(previewRes.headers.get('x-izzy-media-variant')).toMatch(/^(preview|passthrough|original)$/);
      expect(previewRes.headers.get('content-range')).toMatch(/^bytes 0-15\/\d+$/);

      // Original video without ?quality=preview reports original variant
      const origRes = await container.app.request(
        `http://127.0.0.1/api/artifacts/${videoArt.id}/raw`,
        { method: 'HEAD', headers: { authorization: `Bearer ${token}` } },
      );
      expect(origRes.status).toBe(200);
      expect(origRes.headers.get('x-izzy-media-variant')).toBe('original');
      expect(origRes.body).toBeNull();

      // Local ephemeral preview video routes (/raw?quality=preview, /poster, /media-meta)
      const resolveRes = await container.app.request(
        `http://127.0.0.1/api/workspaces/${workspace.id}/local-path/resolve`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ kind: 'target', rawTarget: videoPath }),
        },
      );
      const resolvedLocal = (await resolveRes.json()) as {
        status: string;
        preview?: { rawUrl: string };
      };
      expect(resolvedLocal.status).toBe('source');
      const localBase = resolvedLocal.preview!.rawUrl.replace(/\/raw$/, '');
      const localMetaRes = await container.app.request(`http://127.0.0.1${localBase}/media-meta`, {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(localMetaRes.status).toBe(200);
      expect(((await localMetaRes.json()) as ArtifactMediaMetaResponse).width).toBe(1280);
      const localPosterRes = await container.app.request(
        `http://127.0.0.1${localBase}/poster?w=480&fmt=webp`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      expect(localPosterRes.status).toBe(200);
      expect(localPosterRes.headers.get('content-type')).toBe('image/webp');
      const localPreviewRes = await container.app.request(
        `http://127.0.0.1${localBase}/raw?quality=preview`,
        { headers: { authorization: `Bearer ${token}`, range: 'bytes=0-15' } },
      );
      expect(localPreviewRes.status).toBe(206);
      expect(localPreviewRes.headers.get('x-izzy-media-variant')).toMatch(
        /^(preview|passthrough|original)$/,
      );
    } finally {
      await container.close();
    }
  });

  it('bounds concurrent poster extractions with its dedicated semaphore', async () => {
    const dir = await makeDir();
    const videos = await Promise.all(
      [1, 2, 3, 4].map(async (idx) => {
        const p = path.join(dir, `clip-${idx}.mp4`);
        await fsp.writeFile(p, Buffer.alloc(16_384, idx));
        return p;
      }),
    );
    const mediaCache = createMediaCache({ rootDir: path.join(dir, 'poster-sem-media') });
    let activeFfmpeg = 0;
    let maxActiveFfmpeg = 0;

    const imageProcessor = createImageProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain({ sharpAvailable: false }),
    });
    const videoProcessor = createVideoProcessor({
      mediaCache,
      getToolchain: async () => makeToolchain({ sharpAvailable: false, ffprobePath: null }),
      imageProcessor,
      maxPosterConcurrency: 2,
      runExec: async (_bin, args) => {
        activeFfmpeg += 1;
        maxActiveFfmpeg = Math.max(maxActiveFfmpeg, activeFfmpeg);
        await new Promise((r) => setTimeout(r, 25));
        await fsp.writeFile(args[args.length - 1]!, Buffer.alloc(128, 9));
        activeFfmpeg -= 1;
        return { stdout: '', stderr: '' };
      },
    });

    try {
      const results = await Promise.all(
        videos.map((v) => videoProcessor.resolvePoster(v, 'video/mp4', 480)),
      );
      expect(results.every((r) => r !== null)).toBe(true);
      expect(maxActiveFfmpeg).toBe(2);
    } finally {
      mediaCache.dispose();
    }
  });
});
