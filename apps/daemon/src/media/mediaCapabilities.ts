import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import { promisify } from 'node:util';
import type { MediaCapabilities } from '@izzy/shared';

const execFileAsync = promisify(execFile);

export type VideoEncoderBackend = 'h264_videotoolbox' | 'libx264';

export interface HostMediaToolchain {
  readonly sharpAvailable: boolean;
  readonly sipsPath: string | null;
  readonly ffmpegPath: string | null;
  readonly ffprobePath: string | null;
  readonly videoEncoder: VideoEncoderBackend | null;
  readonly avconvertPath: string | null;
  readonly qlmanagePath: string | null;
  readonly capabilities: MediaCapabilities;
}

export interface MediaCapabilityProbeDeps {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly loadSharp?: () => Promise<unknown>;
  readonly fileExists?: (filePath: string) => Promise<boolean>;
  readonly runExec?: (bin: string, args: readonly string[], timeoutMs: number) => Promise<string>;
}

export interface MediaToolchainProvider {
  ensureReady(): Promise<HostMediaToolchain>;
  getCapabilities(): Promise<MediaCapabilities>;
}

async function defaultLoadSharp(): Promise<unknown> {
  const modName = 'sharp';
  return import(modName);
}

async function defaultFileExists(filePath: string): Promise<boolean> {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function defaultRunExec(
  bin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<string> {
  const { stdout, stderr } = await execFileAsync(bin, [...args], {
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  return `${stdout}\n${stderr}`;
}

function isCallableSharp(mod: unknown): boolean {
  if (typeof mod === 'function') return true;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    return typeof (mod as { default?: unknown }).default === 'function';
  }
  return false;
}

async function probeBinary(
  bin: string,
  runExec: (bin: string, args: readonly string[], timeoutMs: number) => Promise<string>,
): Promise<boolean> {
  try {
    await runExec(bin, ['-version'], 3_000);
    return true;
  } catch {
    return false;
  }
}

async function detectVideoEncoder(
  ffmpegPath: string,
  platform: NodeJS.Platform,
  runExec: (bin: string, args: readonly string[], timeoutMs: number) => Promise<string>,
): Promise<VideoEncoderBackend | null> {
  let output: string;
  try {
    output = await runExec(ffmpegPath, ['-hide_banner', '-encoders'], 3_000);
  } catch {
    return null;
  }
  const hasVideoToolbox = /\bh264_videotoolbox\b/.test(output);
  const hasLibx264 = /\blibx264\b/.test(output);
  if (platform === 'darwin') {
    if (hasVideoToolbox) return 'h264_videotoolbox';
    if (hasLibx264) return 'libx264';
    return null;
  }
  return hasLibx264 ? 'libx264' : null;
}

export async function probeHostMediaToolchain(
  deps: MediaCapabilityProbeDeps = {},
): Promise<HostMediaToolchain> {
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const loadSharp = deps.loadSharp ?? defaultLoadSharp;
  const fileExists = deps.fileExists ?? defaultFileExists;
  const runExec = deps.runExec ?? defaultRunExec;
  const isDarwin = platform === 'darwin';

  const ffmpegCandidate = env.IZZY_FFMPEG_BIN?.trim() || 'ffmpeg';
  const ffprobeCandidate = env.IZZY_FFPROBE_BIN?.trim() || 'ffprobe';

  const [sharpAvailable, hasSips, hasAvconvert, hasQlmanage, hasFfmpeg, hasFfprobe] =
    await Promise.all([
      loadSharp().then(isCallableSharp).catch(() => false),
      isDarwin ? fileExists('/usr/bin/sips') : Promise.resolve(false),
      isDarwin ? fileExists('/usr/bin/avconvert') : Promise.resolve(false),
      isDarwin ? fileExists('/usr/bin/qlmanage') : Promise.resolve(false),
      probeBinary(ffmpegCandidate, runExec),
      probeBinary(ffprobeCandidate, runExec),
    ]);

  const ffmpegPath = hasFfmpeg ? ffmpegCandidate : null;
  const ffprobePath = hasFfprobe ? ffprobeCandidate : null;
  const sipsPath = hasSips ? '/usr/bin/sips' : null;
  const avconvertPath = hasAvconvert ? '/usr/bin/avconvert' : null;
  const qlmanagePath = hasQlmanage ? '/usr/bin/qlmanage' : null;
  const videoEncoder = ffmpegPath
    ? await detectVideoEncoder(ffmpegPath, platform, runExec)
    : null;

  const capabilities: MediaCapabilities = {
    imageWebp: sharpAvailable,
    videoPoster: Boolean(ffmpegPath || qlmanagePath),
    videoPreview: Boolean((ffmpegPath && videoEncoder) || avconvertPath),
  };

  return {
    sharpAvailable,
    sipsPath,
    ffmpegPath,
    ffprobePath,
    videoEncoder,
    avconvertPath,
    qlmanagePath,
    capabilities,
  };
}

export function createMediaToolchainProvider(
  depsOrToolchain?: MediaCapabilityProbeDeps | HostMediaToolchain,
): MediaToolchainProvider {
  const isPrecomputed =
    depsOrToolchain !== undefined &&
    'capabilities' in depsOrToolchain &&
    'sharpAvailable' in depsOrToolchain;

  let cachedPromise: Promise<HostMediaToolchain> | null = isPrecomputed
    ? Promise.resolve(depsOrToolchain)
    : null;

  const ensureReady = (): Promise<HostMediaToolchain> => {
    if (!cachedPromise) {
      cachedPromise = probeHostMediaToolchain(depsOrToolchain as MediaCapabilityProbeDeps);
    }
    return cachedPromise;
  };

  return {
    ensureReady,
    async getCapabilities(): Promise<MediaCapabilities> {
      return (await ensureReady()).capabilities;
    },
  };
}
