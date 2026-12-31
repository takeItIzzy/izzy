import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BootstrapResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { probeHostMediaToolchain } from '../media/mediaCapabilities';
import type { ProviderAdapter } from '../providers/types';

function makeStubAdapter(id: 'codex' | 'antigravity'): ProviderAdapter {
  return {
    id,
    capabilities: {
      nativeFork: false,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
    },
    checkHealth: async () => ({ provider: id, available: true, authenticated: true }),
    listModels: async () => [],
    openSession: async (input) => ({
      provider: id,
      providerSessionId: `ps_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn: async function* () {},
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('probeHostMediaToolchain & bootstrap mediaCapabilities', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  it('prefers h264_videotoolbox on macOS and respects IZZY_FFMPEG_BIN / IZZY_FFPROBE_BIN', async () => {
    const calls: string[] = [];
    const tc = await probeHostMediaToolchain({
      platform: 'darwin',
      env: {
        IZZY_FFMPEG_BIN: '/custom/ffmpeg',
        IZZY_FFPROBE_BIN: '/custom/ffprobe',
      },
      loadSharp: async () => ({ default: () => ({}) }),
      fileExists: async (p) => p === '/usr/bin/sips' || p === '/usr/bin/avconvert' || p === '/usr/bin/qlmanage',
      runExec: async (bin, args) => {
        calls.push(`${bin} ${args.join(' ')}`);
        if (args[0] === '-hide_banner') {
          return 'V....D libx264\nV....D h264_videotoolbox\n';
        }
        return 'version 7.0';
      },
    });

    expect(calls).toContain('/custom/ffmpeg -version');
    expect(calls).toContain('/custom/ffprobe -version');
    expect(tc.sharpAvailable).toBe(true);
    expect(tc.sipsPath).toBe('/usr/bin/sips');
    expect(tc.ffmpegPath).toBe('/custom/ffmpeg');
    expect(tc.ffprobePath).toBe('/custom/ffprobe');
    expect(tc.videoEncoder).toBe('h264_videotoolbox');
    expect(tc.avconvertPath).toBe('/usr/bin/avconvert');
    expect(tc.qlmanagePath).toBe('/usr/bin/qlmanage');
    expect(tc.capabilities).toEqual({
      imageWebp: true,
      videoPoster: true,
      videoPreview: true,
    });
  });

  it('falls back to libx264 on Linux and ignores macOS tools', async () => {
    const tc = await probeHostMediaToolchain({
      platform: 'linux',
      env: {},
      loadSharp: async () => {
        throw new Error('sharp missing');
      },
      fileExists: async () => true,
      runExec: async (bin, args) => {
        if (bin === 'ffmpeg' && args[0] === '-hide_banner') {
          return 'V....D h264_videotoolbox\nV....D libx264\n';
        }
        return 'ok';
      },
    });

    expect(tc.sharpAvailable).toBe(false);
    expect(tc.sipsPath).toBeNull();
    expect(tc.avconvertPath).toBeNull();
    expect(tc.qlmanagePath).toBeNull();
    expect(tc.videoEncoder).toBe('libx264');
    expect(tc.capabilities).toEqual({
      imageWebp: false,
      videoPoster: true,
      videoPreview: true,
    });
  });

  it('degrades cleanly on macOS with only native tools and on Linux with no tools', async () => {
    const macNative = await probeHostMediaToolchain({
      platform: 'darwin',
      env: {},
      loadSharp: async () => ({}),
      fileExists: async () => true,
      runExec: async () => {
        throw new Error('ENOENT');
      },
    });
    expect(macNative.videoEncoder).toBeNull();
    expect(macNative.capabilities).toEqual({
      imageWebp: false,
      videoPoster: true,
      videoPreview: true,
    });

    const bareLinux = await probeHostMediaToolchain({
      platform: 'linux',
      env: {},
      loadSharp: async () => {
        throw new Error('missing');
      },
      fileExists: async () => true,
      runExec: async () => {
        throw new Error('ENOENT');
      },
    });
    expect(bareLinux.capabilities).toEqual({
      imageWebp: false,
      videoPoster: false,
      videoPreview: false,
    });
  });

  it('exposes probed mediaCapabilities via GET /api/bootstrap', async () => {
    const izzyHome = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-boot-media-'));
    tempDirs.push(izzyHome);
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok-media-boot', autoServeTailscale: false }),
      {
        adapters: {
          codex: makeStubAdapter('codex'),
          antigravity: makeStubAdapter('antigravity'),
        },
        mediaProbeDeps: {
          platform: 'darwin',
          env: {},
          loadSharp: async () => ({ default: () => ({}) }),
          fileExists: async () => false,
          runExec: async () => {
            throw new Error('ENOENT');
          },
        },
      },
    );
    try {
      const res = await container.app.request('http://127.0.0.1/api/bootstrap', {
        headers: { authorization: 'Bearer tok-media-boot' },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as BootstrapResponse;
      expect(body.mediaCapabilities).toEqual({
        imageWebp: true,
        videoPoster: false,
        videoPreview: false,
      });
    } finally {
      await container.close();
    }
  });
});
