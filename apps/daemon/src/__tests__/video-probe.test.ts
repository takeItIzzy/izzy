import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createImageProcessor } from '../media/imageProcessor';
import { createMediaCache } from '../media/mediaCache';
import type { HostMediaToolchain } from '../media/mediaCapabilities';
import {
  buildTranscodeArgs,
  choosePreviewStrategy,
  PREVIEW_GOP_FRAMES,
  type RawVideoProbe,
} from '../media/videoProbe';
import { createVideoProcessor } from '../media/videoProcessor';

const execFileAsync = promisify(execFile);

function makeToolchain(overrides: Partial<HostMediaToolchain> = {}): HostMediaToolchain {
  return {
    sharpAvailable: false,
    sipsPath: null,
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    videoEncoder: 'h264_videotoolbox',
    avconvertPath: null,
    qlmanagePath: null,
    capabilities: { imageWebp: false, videoPoster: true, videoPreview: true },
    ...overrides,
  };
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

describe('videoProbe strategy and adaptive transcode args', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  async function makeDir(): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-vprobe-'));
    tempDirs.push(dir);
    return dir;
  }

  it('chooses preview strategy based on codec, height, bitrate, and faststart', () => {
    const tc = makeToolchain();
    const base: RawVideoProbe = {
      durationSec: 85.2,
      width: 1440,
      height: 900,
      videoCodec: 'h264',
      bitRate: 505_516,
      fastStart: true,
    };

    expect(choosePreviewStrategy(true, true, base, tc)).toBe('ffmpeg_transcode');
    expect(choosePreviewStrategy(true, true, { ...base, bitRate: 350_000 }, tc)).toBe(
      'passthrough',
    );
    expect(
      choosePreviewStrategy(true, true, { ...base, bitRate: 350_000, fastStart: false }, tc),
    ).toBe('remux');
    expect(
      choosePreviewStrategy(
        true,
        true,
        { ...base, width: 1280, height: 720, bitRate: 1_500_000 },
        tc,
      ),
    ).toBe('passthrough');
    expect(
      choosePreviewStrategy(false, false, { ...base, videoCodec: 'vp9', bitRate: 300_000 }, tc),
    ).toBe('ffmpeg_transcode');
    expect(
      choosePreviewStrategy(true, true, { ...base, videoCodec: 'hevc', bitRate: 300_000 }, tc),
    ).toBe('ffmpeg_transcode');
  });

  it('builds source-aware adaptive bitrate args with shorter GOP for videotoolbox and libx264', () => {
    const vtLow = buildTranscodeArgs('in.mp4', 'out.mp4', 'h264_videotoolbox', 505_516);
    expect(getFlagValue(vtLow, '-c:v')).toBe('h264_videotoolbox');
    expect(getFlagValue(vtLow, '-b:v')).toBe('354k');
    expect(getFlagValue(vtLow, '-maxrate')).toBe('478k');
    expect(getFlagValue(vtLow, '-bufsize')).toBe('956k');
    expect(getFlagValue(vtLow, '-g')).toBe(String(PREVIEW_GOP_FRAMES));

    const vtHigh = buildTranscodeArgs('in.mp4', 'out.mp4', 'h264_videotoolbox', 25_000_000);
    expect(getFlagValue(vtHigh, '-b:v')).toBe('1800k');
    expect(getFlagValue(vtHigh, '-maxrate')).toBe('2400k');
    expect(getFlagValue(vtHigh, '-bufsize')).toBe('3600k');
    expect(getFlagValue(vtHigh, '-g')).toBe(String(PREVIEW_GOP_FRAMES));

    const vtNull = buildTranscodeArgs('in.mp4', 'out.mp4', 'h264_videotoolbox', null);
    expect(getFlagValue(vtNull, '-b:v')).toBe('1800k');
    expect(getFlagValue(vtNull, '-maxrate')).toBe('2400k');
    expect(getFlagValue(vtNull, '-bufsize')).toBe('3600k');
    expect(getFlagValue(vtNull, '-g')).toBe(String(PREVIEW_GOP_FRAMES));

    const x264Low = buildTranscodeArgs('in.mp4', 'out.mp4', 'libx264', 600_000);
    expect(getFlagValue(x264Low, '-c:v')).toBe('libx264');
    expect(getFlagValue(x264Low, '-crf')).toBe('26');
    expect(getFlagValue(x264Low, '-maxrate')).toBe('510k');
    expect(getFlagValue(x264Low, '-bufsize')).toBe('1020k');
    expect(getFlagValue(x264Low, '-g')).toBe(String(PREVIEW_GOP_FRAMES));

    const x264Null = buildTranscodeArgs('in.mp4', 'out.mp4', 'libx264', null);
    expect(getFlagValue(x264Null, '-crf')).toBe('26');
    expect(getFlagValue(x264Null, '-maxrate')).toBe('2000k');
    expect(getFlagValue(x264Null, '-bufsize')).toBe('4000k');
    expect(getFlagValue(x264Null, '-g')).toBe(String(PREVIEW_GOP_FRAMES));
  });

  it('shrinks a low-bitrate 1440x900 faststart H.264 MP4 into a preview with real ffmpeg', async () => {
    const canRunRealFfmpeg = await Promise.all([
      execFileAsync('ffmpeg', ['-version']),
      execFileAsync('ffprobe', ['-version']),
      execFileAsync('ffmpeg', ['-hide_banner', '-encoders']),
    ])
      .then(([, , encoders]) => /\blibx264\b/.test(encoders.stdout))
      .catch(() => false);
    if (!canRunRealFfmpeg) return;

    const dir = await makeDir();
    const inputPath = path.join(dir, 'screen-1440x900.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=duration=6:size=1440x900:rate=30',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-b:v',
      '650k',
      '-maxrate',
      '700k',
      '-bufsize',
      '1400k',
      '-movflags',
      '+faststart',
      inputPath,
    ]);

    const origStat = await fsp.stat(inputPath);
    const mediaCache = createMediaCache({ rootDir: path.join(dir, 'media') });
    const toolchain = makeToolchain({ videoEncoder: 'libx264' });
    const imageProcessor = createImageProcessor({
      mediaCache,
      getToolchain: async () => toolchain,
    });
    const videoProcessor = createVideoProcessor({
      mediaCache,
      getToolchain: async () => toolchain,
      imageProcessor,
    });

    try {
      const resolved = await videoProcessor.resolvePreviewVideo(inputPath, 'video/mp4');
      expect(resolved.variant).toBe('preview');
      const outStat = await fsp.stat(resolved.filePath);
      expect(outStat.size).toBeLessThan(origStat.size);
    } finally {
      mediaCache.dispose();
    }
  });
});
