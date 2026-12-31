import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MediaCache, MediaCacheNamespace } from './mediaCache';
import type { HostMediaToolchain } from './mediaCapabilities';
import { AsyncSemaphore } from './semaphore';

const execFileAsync = promisify(execFile);

export const THUMBNAIL_WIDTH_BUCKETS = [120, 240, 480, 720, 1080, 1600] as const;

const THUMBNAILABLE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic',
  'image/tiff',
]);

export type ImageOutputFormat = 'webp';

export function parseThumbnailWidth(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const clamped = Math.max(64, Math.min(1600, parsed));
  for (const bucket of THUMBNAIL_WIDTH_BUCKETS) {
    if (clamped <= bucket) return bucket;
  }
  return THUMBNAIL_WIDTH_BUCKETS[THUMBNAIL_WIDTH_BUCKETS.length - 1]!;
}

export function parseImageFormat(raw: string | undefined): ImageOutputFormat | undefined {
  return raw?.trim().toLowerCase() === 'webp' ? 'webp' : undefined;
}

export function isThumbnailableMimeType(mimeType: string): boolean {
  const base = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return THUMBNAILABLE_MIME_TYPES.has(base);
}

export interface ResolvedAssetFile {
  readonly filePath: string;
  readonly mimeType: string;
}

export interface ImageResolveOptions {
  readonly width?: number | null;
  readonly format?: ImageOutputFormat;
}

export interface EncodeDerivedImageOptions {
  readonly namespace: MediaCacheNamespace;
  readonly cacheKey: string;
  readonly width: number;
  readonly format?: ImageOutputFormat;
}

export interface ImageProcessor {
  resolve(
    filePath: string,
    mimeType: string,
    opts?: ImageResolveOptions,
  ): Promise<ResolvedAssetFile>;
  encodeDerivedImage(
    srcPath: string,
    opts: EncodeDerivedImageOptions,
  ): Promise<ResolvedAssetFile | null>;
}

interface SharpPipeline {
  rotate(): SharpPipeline;
  resize(opts: { width: number; fit: 'inside'; withoutEnlargement: true }): SharpPipeline;
  webp(opts: { quality: number }): SharpPipeline;
  png(opts: { compressionLevel: number }): SharpPipeline;
  jpeg(opts: { quality: number }): SharpPipeline;
  toFile(filePath: string): Promise<unknown>;
}

type SharpFn = (input: string) => SharpPipeline;

async function defaultLoadSharpFn(): Promise<SharpFn | null> {
  try {
    const modName = 'sharp';
    const mod = (await import(modName)) as { default?: unknown };
    if (typeof mod?.default === 'function') return mod.default as SharpFn;
    if (typeof mod === 'function') return mod as unknown as SharpFn;
    return null;
  } catch {
    return null;
  }
}

interface OutputSpec {
  readonly backend: 'sharp' | 'sips';
  readonly ext: 'webp' | 'png' | 'jpg';
  readonly mimeType: string;
}

function chooseOutputSpec(
  normalizedMime: string,
  width: number | null | undefined,
  format: ImageOutputFormat | undefined,
  toolchain: HostMediaToolchain,
): OutputSpec | null {
  if (toolchain.sharpAvailable) {
    if (format === 'webp' || normalizedMime === 'image/webp') {
      return { backend: 'sharp', ext: 'webp', mimeType: 'image/webp' };
    }
    if (normalizedMime === 'image/png') {
      return { backend: 'sharp', ext: 'png', mimeType: 'image/png' };
    }
    return { backend: 'sharp', ext: 'jpg', mimeType: 'image/jpeg' };
  }
  if (toolchain.sipsPath && width) {
    if (normalizedMime === 'image/png') {
      return { backend: 'sips', ext: 'png', mimeType: 'image/png' };
    }
    return { backend: 'sips', ext: 'jpg', mimeType: 'image/jpeg' };
  }
  return null;
}

export function createImageProcessor(opts: {
  readonly mediaCache: MediaCache;
  readonly getToolchain: () => Promise<HostMediaToolchain>;
  readonly minSourceBytes?: number;
  readonly maxConcurrency?: number;
  readonly loadSharpFn?: () => Promise<SharpFn | null>;
  readonly runSips?: (sipsPath: string, args: readonly string[], timeoutMs: number) => Promise<void>;
}): ImageProcessor {
  const {
    mediaCache,
    getToolchain,
    minSourceBytes = 32 * 1024,
    maxConcurrency = 4,
    loadSharpFn = defaultLoadSharpFn,
    runSips = async (sipsPath, args, timeoutMs) => {
      await execFileAsync(sipsPath, [...args], { timeout: timeoutMs });
    },
  } = opts;
  const semaphore = new AsyncSemaphore(maxConcurrency);
  const inFlight = new Map<string, Promise<ResolvedAssetFile>>();
  let cachedSharpFn: Promise<SharpFn | null> | null = null;

  const getSharp = (): Promise<SharpFn | null> => {
    if (!cachedSharpFn) {
      cachedSharpFn = loadSharpFn().catch(() => null);
    }
    return cachedSharpFn;
  };

  async function runSharpEncode(
    sharpFn: SharpFn,
    srcPath: string,
    destPath: string,
    ext: 'webp' | 'png' | 'jpg',
    width: number | null | undefined,
  ): Promise<void> {
    let pipeline = sharpFn(srcPath).rotate();
    if (width && width > 0) {
      pipeline = pipeline.resize({ width, fit: 'inside', withoutEnlargement: true });
    }
    if (ext === 'webp') {
      pipeline = pipeline.webp({ quality: 80 });
    } else if (ext === 'png') {
      pipeline = pipeline.png({ compressionLevel: 8 });
    } else {
      pipeline = pipeline.jpeg({ quality: 82 });
    }
    await pipeline.toFile(destPath);
  }

  async function runSipsEncode(
    sipsPath: string,
    srcPath: string,
    destPath: string,
    ext: 'png' | 'jpg',
    width: number,
  ): Promise<void> {
    const format = ext === 'png' ? 'png' : 'jpeg';
    const args =
      ext === 'png'
        ? ['-s', 'format', format, '-Z', String(width), srcPath, '--out', destPath]
        : [
            '-s',
            'format',
            format,
            '-s',
            'formatOptions',
            '82',
            '-Z',
            String(width),
            srcPath,
            '--out',
            destPath,
          ];
    await runSips(sipsPath, args, 10_000);
  }

  return {
    async resolve(
      filePath: string,
      mimeType: string,
      resolveOpts: ImageResolveOptions = {},
    ): Promise<ResolvedAssetFile> {
      const original: ResolvedAssetFile = { filePath, mimeType };
      const width = resolveOpts.width ?? null;
      const format = resolveOpts.format;
      if (!width && !format) {
        return original;
      }
      if (!isThumbnailableMimeType(mimeType)) {
        return original;
      }

      let stat;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        return original;
      }
      if (!stat.isFile() || stat.size <= minSourceBytes) {
        return original;
      }

      const toolchain = await getToolchain();
      const normalizedMime = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
      const spec = chooseOutputSpec(normalizedMime, width, format, toolchain);
      if (!spec) {
        return original;
      }

      const key = createHash('sha256')
        .update(`${filePath}\0${stat.mtimeMs}\0${stat.size}\0${width ?? 'orig'}\0${spec.ext}`)
        .digest('hex')
        .slice(0, 24);
      const filename = `${key}.${spec.ext}`;

      const hit = await mediaCache.getHit('images', filename);
      if (hit) {
        return { filePath: hit.filePath, mimeType: spec.mimeType };
      }

      const pending = inFlight.get(filename);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResolvedAssetFile> => {
        try {
          return await semaphore.run(async () => {
            const recheck = await mediaCache.getHit('images', filename);
            if (recheck) {
              return { filePath: recheck.filePath, mimeType: spec.mimeType };
            }

            const tmpPath = await mediaCache.createTempPath('images', key, spec.ext);
            try {
              if (spec.backend === 'sharp') {
                const sharpFn = await getSharp();
                if (sharpFn) {
                  await runSharpEncode(sharpFn, filePath, tmpPath, spec.ext, width);
                } else if (toolchain.sipsPath && width) {
                  const fallbackExt = normalizedMime === 'image/png' ? 'png' : 'jpg';
                  const fallbackMime = fallbackExt === 'png' ? 'image/png' : 'image/jpeg';
                  const fallbackTmp = await mediaCache.createTempPath('images', key, fallbackExt);
                  try {
                    await runSipsEncode(toolchain.sipsPath, filePath, fallbackTmp, fallbackExt, width);
                    const fbStat = await fsp.stat(fallbackTmp);
                    if (!fbStat.isFile() || fbStat.size === 0 || fbStat.size >= stat.size) {
                      await fsp.unlink(fallbackTmp).catch(() => {});
                      return original;
                    }
                    const fbCommitted = await mediaCache.commitTempFile(
                      fallbackTmp,
                      'images',
                      `${key}.${fallbackExt}`,
                    );
                    return fbCommitted
                      ? { filePath: fbCommitted.filePath, mimeType: fallbackMime }
                      : original;
                  } catch {
                    await fsp.unlink(fallbackTmp).catch(() => {});
                    return original;
                  }
                } else {
                  return original;
                }
              } else if (toolchain.sipsPath && width) {
                await runSipsEncode(
                  toolchain.sipsPath,
                  filePath,
                  tmpPath,
                  spec.ext === 'png' ? 'png' : 'jpg',
                  width,
                );
              } else {
                return original;
              }

              const outStat = await fsp.stat(tmpPath);
              if (!outStat.isFile() || outStat.size === 0 || outStat.size >= stat.size) {
                await fsp.unlink(tmpPath).catch(() => {});
                return original;
              }
              const committed = await mediaCache.commitTempFile(tmpPath, 'images', filename);
              return committed ? { filePath: committed.filePath, mimeType: spec.mimeType } : original;
            } catch {
              await fsp.unlink(tmpPath).catch(() => {});
              return original;
            }
          });
        } finally {
          inFlight.delete(filename);
        }
      })();

      inFlight.set(filename, buildPromise);
      return buildPromise;
    },

    async encodeDerivedImage(
      srcPath: string,
      encodeOpts: EncodeDerivedImageOptions,
    ): Promise<ResolvedAssetFile | null> {
      const toolchain = await getToolchain();
      const wantWebp = encodeOpts.format === 'webp' && toolchain.sharpAvailable;
      const ext: 'webp' | 'jpg' = wantWebp ? 'webp' : 'jpg';
      const mimeType = wantWebp ? 'image/webp' : 'image/jpeg';
      const filename = `${encodeOpts.cacheKey}.${ext}`;

      const hit = await mediaCache.getHit(encodeOpts.namespace, filename);
      if (hit) {
        return { filePath: hit.filePath, mimeType };
      }

      return semaphore.run(async () => {
        const tmpPath = await mediaCache.createTempPath(encodeOpts.namespace, encodeOpts.cacheKey, ext);
        try {
          if (toolchain.sharpAvailable) {
            const sharpFn = await getSharp();
            if (sharpFn) {
              await runSharpEncode(sharpFn, srcPath, tmpPath, ext, encodeOpts.width);
              const committed = await mediaCache.commitTempFile(
                tmpPath,
                encodeOpts.namespace,
                filename,
              );
              return committed ? { filePath: committed.filePath, mimeType } : null;
            }
          }
          if (toolchain.sipsPath) {
            const jpgFilename = `${encodeOpts.cacheKey}.jpg`;
            const jpgTmp =
              ext === 'jpg'
                ? tmpPath
                : await mediaCache.createTempPath(encodeOpts.namespace, encodeOpts.cacheKey, 'jpg');
            try {
              await runSipsEncode(toolchain.sipsPath, srcPath, jpgTmp, 'jpg', encodeOpts.width);
              const committed = await mediaCache.commitTempFile(
                jpgTmp,
                encodeOpts.namespace,
                jpgFilename,
              );
              return committed ? { filePath: committed.filePath, mimeType: 'image/jpeg' } : null;
            } catch {
              await fsp.unlink(jpgTmp).catch(() => {});
              return null;
            }
          }
          const srcExt = path.extname(srcPath).toLowerCase();
          if (srcExt === '.jpg' || srcExt === '.jpeg') {
            await fsp.copyFile(srcPath, tmpPath);
            const committed = await mediaCache.commitTempFile(
              tmpPath,
              encodeOpts.namespace,
              `${encodeOpts.cacheKey}.jpg`,
            );
            return committed ? { filePath: committed.filePath, mimeType: 'image/jpeg' } : null;
          }
          return null;
        } catch {
          await fsp.unlink(tmpPath).catch(() => {});
          return null;
        }
      });
    },
  };
}
