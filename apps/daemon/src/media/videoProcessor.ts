import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ArtifactMediaMetaResponse, ArtifactMediaPreviewStatus } from '@izzy/shared';
import { AppError } from '../http/errors';
import type { ImageOutputFormat, ImageProcessor, ResolvedAssetFile } from './imageProcessor';
import type { MediaCache } from './mediaCache';
import type { HostMediaToolchain } from './mediaCapabilities';
import { isMp4FastStart } from './mp4BoxInspect';
import { AsyncSemaphore } from './semaphore';
import {
  buildTranscodeArgs,
  choosePreviewStrategy,
  isMp4MimeOrExt,
  isQuicktimeOrMp4,
  isVideoMimeType,
  parseFfprobeOutput,
  type RawVideoProbe,
} from './videoProbe';

export { isVideoMimeType };

const execFileAsync = promisify(execFile);

const MAX_PROBE_CACHE = 512;
const MAX_REJECTED_KEYS = 512;
const TRANSCODE_TIMEOUT_MS = 120_000;
const POSTER_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 10_000;
const REMUX_OVERHEAD_MIN_BYTES = 64 * 1024;

export type VideoPreviewVariant = 'preview' | 'passthrough' | 'original';

export interface ResolvedVideoFile extends ResolvedAssetFile {
  readonly variant: VideoPreviewVariant;
}

export interface VideoProcessor {
  probeMediaMeta(filePath: string, mimeType: string): Promise<ArtifactMediaMetaResponse>;
  resolvePoster(
    filePath: string,
    mimeType: string,
    width?: number,
    format?: ImageOutputFormat,
  ): Promise<ResolvedAssetFile | null>;
  resolvePreviewVideo(filePath: string, mimeType: string): Promise<ResolvedVideoFile>;
}

export type MediaExecFn = (
  bin: string,
  args: readonly string[],
  timeoutMs: number,
) => Promise<{ stdout: string; stderr: string }>;

async function defaultMediaExec(
  bin: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(bin, [...args], {
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 4 * 1024 * 1024,
  });
}

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function addBoundedSet<K>(set: Set<K>, key: K, limit: number): void {
  if (set.has(key)) set.delete(key);
  set.add(key);
  while (set.size > limit) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

function computePreviewKey(filePath: string, mtimeMs: number, sizeBytes: number): string {
  return createHash('sha256')
    .update(`v2\0preview\0${filePath}\0${mtimeMs}\0${sizeBytes}`)
    .digest('hex')
    .slice(0, 24);
}

function computePosterKey(
  filePath: string,
  mtimeMs: number,
  sizeBytes: number,
  width: number,
  ext: string,
): string {
  return createHash('sha256')
    .update(`v1\0poster\0${filePath}\0${mtimeMs}\0${sizeBytes}\0${width}\0${ext}`)
    .digest('hex')
    .slice(0, 24);
}

export function createVideoProcessor(opts: {
  readonly mediaCache: MediaCache;
  readonly getToolchain: () => Promise<HostMediaToolchain>;
  readonly imageProcessor: ImageProcessor;
  readonly maxConcurrency?: number;
  readonly maxPosterConcurrency?: number;
  readonly runExec?: MediaExecFn;
  readonly checkFastStart?: (filePath: string) => Promise<boolean>;
}): VideoProcessor {
  const {
    mediaCache,
    getToolchain,
    imageProcessor,
    maxConcurrency = 2,
    maxPosterConcurrency = 4,
    runExec = defaultMediaExec,
    checkFastStart = isMp4FastStart,
  } = opts;
  const semaphore = new AsyncSemaphore(maxConcurrency);
  const posterSemaphore = new AsyncSemaphore(maxPosterConcurrency);
  const probeCache = new Map<string, RawVideoProbe>();
  const rejectedKeys = new Set<string>();
  const posterInFlight = new Map<string, Promise<ResolvedAssetFile | null>>();
  const previewInFlight = new Map<string, Promise<ResolvedVideoFile>>();

  async function statVideo(filePath: string) {
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      throw new AppError(404, 'NOT_FOUND', 'Video asset not found on disk');
    }
    if (!stat.isFile()) {
      throw new AppError(404, 'NOT_FOUND', 'Video asset path is not a regular file');
    }
    return stat;
  }

  async function probeRaw(
    filePath: string,
    mimeType: string,
    mtimeMs: number,
    sizeBytes: number,
    toolchain: HostMediaToolchain,
  ): Promise<RawVideoProbe> {
    const cacheKey = `${filePath}\0${mtimeMs}\0${sizeBytes}`;
    const cached = probeCache.get(cacheKey);
    if (cached) {
      setBoundedMap(probeCache, cacheKey, cached, MAX_PROBE_CACHE);
      return cached;
    }

    const isMp4 = isMp4MimeOrExt(mimeType, filePath);
    const fastStart = isMp4 ? await checkFastStart(filePath).catch(() => false) : false;

    let base: Omit<RawVideoProbe, 'fastStart'> = {
      durationSec: null,
      width: null,
      height: null,
      videoCodec: null,
      bitRate: null,
    };
    if (toolchain.ffprobePath) {
      try {
        const { stdout } = await runExec(
          toolchain.ffprobePath,
          ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
          PROBE_TIMEOUT_MS,
        );
        base = parseFfprobeOutput(stdout, sizeBytes);
      } catch {
        // Keep null metadata on ffprobe failure
      }
    }

    const result: RawVideoProbe = { ...base, fastStart };
    setBoundedMap(probeCache, cacheKey, result, MAX_PROBE_CACHE);
    return result;
  }

  async function findFirstPng(dir: string): Promise<string | null> {
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const pngName = names.find((n) => n.toLowerCase().endsWith('.png'));
    return pngName ? path.join(dir, pngName) : null;
  }

  return {
    async probeMediaMeta(filePath: string, mimeType: string): Promise<ArtifactMediaMetaResponse> {
      const stat = await statVideo(filePath);
      const toolchain = await getToolchain();
      const probe = await probeRaw(filePath, mimeType, stat.mtimeMs, stat.size, toolchain);
      const previewKey = computePreviewKey(filePath, stat.mtimeMs, stat.size);
      const hit = await mediaCache.getHit('videos', `${previewKey}.mp4`);
      const isMp4 = isMp4MimeOrExt(mimeType, filePath);
      const isMp4OrMov = isQuicktimeOrMp4(mimeType, filePath);

      let previewStatus: ArtifactMediaPreviewStatus;
      let previewSizeBytes: number | null = null;
      if (hit) {
        previewStatus = 'ready';
        previewSizeBytes = hit.sizeBytes;
      } else if (previewInFlight.has(previewKey)) {
        previewStatus = 'processing';
      } else {
        const strategy = choosePreviewStrategy(isMp4, isMp4OrMov, probe, toolchain);
        if (strategy === 'passthrough') {
          previewStatus = 'passthrough';
        } else if (rejectedKeys.has(previewKey) || strategy === 'none') {
          previewStatus = 'unavailable';
        } else {
          previewStatus = 'available';
        }
      }

      return {
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        sizeBytes: stat.size,
        previewStatus,
        previewSizeBytes,
      };
    },

    async resolvePoster(
      filePath: string,
      mimeType: string,
      width = 480,
      format?: ImageOutputFormat,
    ): Promise<ResolvedAssetFile | null> {
      if (!isVideoMimeType(mimeType)) return null;
      let stat;
      try {
        stat = await statVideo(filePath);
      } catch {
        return null;
      }
      const toolchain = await getToolchain();
      if (!toolchain.ffmpegPath && !toolchain.qlmanagePath) {
        return null;
      }

      const targetExt = format === 'webp' && toolchain.sharpAvailable ? 'webp' : 'jpg';
      const targetMime = targetExt === 'webp' ? 'image/webp' : 'image/jpeg';
      const key = computePosterKey(filePath, stat.mtimeMs, stat.size, width, targetExt);
      const filename = `${key}.${targetExt}`;

      const hit = await mediaCache.getHit('posters', filename);
      if (hit) {
        return { filePath: hit.filePath, mimeType: targetMime };
      }

      const pending = posterInFlight.get(filename);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResolvedAssetFile | null> => {
        try {
          return await posterSemaphore.run(async () => {
            const recheck = await mediaCache.getHit('posters', filename);
            if (recheck) {
              return { filePath: recheck.filePath, mimeType: targetMime };
            }
            if (toolchain.ffmpegPath) {
              const probe = await probeRaw(filePath, mimeType, stat.mtimeMs, stat.size, toolchain);
              const primarySeek = probe.durationSec !== null && probe.durationSec < 0.5 ? '0' : '0.5';
              const tmpFrame = await mediaCache.createTempPath('posters', `${key}-frame`, 'jpg');
              try {
                const extractAt = async (seek: string): Promise<boolean> => {
                  try {
                    await runExec(
                      toolchain.ffmpegPath!,
                      ['-y', '-ss', seek, '-i', filePath, '-frames:v', '1', '-q:v', '2', tmpFrame],
                      POSTER_TIMEOUT_MS,
                    );
                    const frameStat = await fsp.stat(tmpFrame);
                    return frameStat.isFile() && frameStat.size > 0;
                  } catch {
                    return false;
                  }
                };
                const ok =
                  (await extractAt(primarySeek)) || (primarySeek !== '0' && (await extractAt('0')));
                if (ok) {
                  return await imageProcessor.encodeDerivedImage(tmpFrame, {
                    namespace: 'posters',
                    cacheKey: key,
                    width,
                    format,
                  });
                }
              } finally {
                await fsp.unlink(tmpFrame).catch(() => {});
              }
            }

            if (toolchain.qlmanagePath) {
              const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-qlposter-'));
              try {
                await runExec(
                  toolchain.qlmanagePath,
                  ['-t', '-s', String(width), '-o', tmpDir, filePath],
                  POSTER_TIMEOUT_MS,
                );
                const generatedPng = await findFirstPng(tmpDir);
                if (generatedPng) {
                  return await imageProcessor.encodeDerivedImage(generatedPng, {
                    namespace: 'posters',
                    cacheKey: key,
                    width,
                    format,
                  });
                }
              } catch {
                return null;
              } finally {
                await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
              }
            }

            return null;
          });
        } finally {
          posterInFlight.delete(filename);
        }
      })();

      posterInFlight.set(filename, buildPromise);
      return buildPromise;
    },

    async resolvePreviewVideo(filePath: string, mimeType: string): Promise<ResolvedVideoFile> {
      const stat = await statVideo(filePath);
      const original: ResolvedVideoFile = { filePath, mimeType, variant: 'original' };
      const key = computePreviewKey(filePath, stat.mtimeMs, stat.size);
      const filename = `${key}.mp4`;

      const hit = await mediaCache.getHit('videos', filename);
      if (hit) {
        return { filePath: hit.filePath, mimeType: 'video/mp4', variant: 'preview' };
      }
      if (rejectedKeys.has(key)) {
        return original;
      }

      const pending = previewInFlight.get(key);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResolvedVideoFile> => {
        try {
          const toolchain = await getToolchain();
          const probe = await probeRaw(filePath, mimeType, stat.mtimeMs, stat.size, toolchain);
          const isMp4 = isMp4MimeOrExt(mimeType, filePath);
          const isMp4OrMov = isQuicktimeOrMp4(mimeType, filePath);
          const strategy = choosePreviewStrategy(isMp4, isMp4OrMov, probe, toolchain);
          if (strategy === 'passthrough') {
            return { filePath, mimeType, variant: 'passthrough' };
          }
          if (strategy === 'none') {
            return original;
          }

          return await semaphore.run(async () => {
            const recheck = await mediaCache.getHit('videos', filename);
            if (recheck) {
              return { filePath: recheck.filePath, mimeType: 'video/mp4', variant: 'preview' };
            }
            const tmpOut = await mediaCache.createTempPath('videos', key, 'mp4');
            try {
              if (strategy === 'remux') {
                await runExec(
                  toolchain.ffmpegPath!,
                  ['-y', '-i', filePath, '-c', 'copy', '-movflags', '+faststart', tmpOut],
                  TRANSCODE_TIMEOUT_MS,
                );
              } else if (strategy === 'ffmpeg_transcode') {
                await runExec(
                  toolchain.ffmpegPath!,
                  buildTranscodeArgs(filePath, tmpOut, toolchain.videoEncoder!, probe.bitRate),
                  TRANSCODE_TIMEOUT_MS,
                );
              } else {
                await runExec(
                  toolchain.avconvertPath!,
                  ['--source', filePath, '--output', tmpOut, '--preset', 'Preset1280x720', '--replace'],
                  TRANSCODE_TIMEOUT_MS,
                );
              }

              const outStat = await fsp.stat(tmpOut);
              const maxAllowedBytes =
                strategy === 'remux'
                  ? Math.max(stat.size + REMUX_OVERHEAD_MIN_BYTES, Math.floor(stat.size * 1.02))
                  : stat.size - 1;
              if (!outStat.isFile() || outStat.size === 0 || outStat.size > maxAllowedBytes) {
                await fsp.unlink(tmpOut).catch(() => {});
                addBoundedSet(rejectedKeys, key, MAX_REJECTED_KEYS);
                return original;
              }

              const committed = await mediaCache.commitTempFile(tmpOut, 'videos', filename);
              return committed
                ? { filePath: committed.filePath, mimeType: 'video/mp4', variant: 'preview' }
                : original;
            } catch {
              await fsp.unlink(tmpOut).catch(() => {});
              return original;
            }
          });
        } finally {
          previewInFlight.delete(key);
        }
      })();

      previewInFlight.set(key, buildPromise);
      return buildPromise;
    },
  };
}
