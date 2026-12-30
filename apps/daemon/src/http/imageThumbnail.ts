import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const THUMBNAIL_WIDTH_BUCKETS = [120, 240, 480, 720, 1080, 1600] as const;

const THUMBNAILABLE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic',
  'image/tiff',
]);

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

export function isThumbnailableMimeType(mimeType: string): boolean {
  const base = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return THUMBNAILABLE_MIME_TYPES.has(base);
}

export interface ResolvedAssetFile {
  readonly filePath: string;
  readonly mimeType: string;
}

export interface ImageThumbnailResolver {
  resolve(filePath: string, mimeType: string, width: number): Promise<ResolvedAssetFile>;
}

export function createImageThumbnailResolver(opts: {
  readonly cacheDir: string;
  readonly minSourceBytes?: number;
  readonly sipsPath?: string;
}): ImageThumbnailResolver {
  const { cacheDir, minSourceBytes = 32 * 1024, sipsPath = '/usr/bin/sips' } = opts;
  const inFlight = new Map<string, Promise<ResolvedAssetFile>>();

  return {
    async resolve(filePath: string, mimeType: string, width: number): Promise<ResolvedAssetFile> {
      const original: ResolvedAssetFile = { filePath, mimeType };
      if (!isThumbnailableMimeType(mimeType)) {
        return original;
      }

      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        return original;
      }
      if (!stat.isFile() || stat.size <= minSourceBytes) {
        return original;
      }

      const normalizedMime = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
      const isPng = normalizedMime === 'image/png';
      const outFormat = isPng ? 'png' : 'jpeg';
      const outMime = isPng ? 'image/png' : 'image/jpeg';
      const ext = isPng ? 'png' : 'jpg';
      const key = createHash('sha256')
        .update(`${filePath}\0${stat.mtimeMs}\0${stat.size}\0${width}`)
        .digest('hex')
        .slice(0, 24);
      const cachePath = path.join(cacheDir, `${key}.${ext}`);

      try {
        const cachedStat = await fs.stat(cachePath);
        if (cachedStat.isFile() && cachedStat.size > 0) {
          return { filePath: cachePath, mimeType: outMime };
        }
      } catch {
        // Cache miss
      }

      const pending = inFlight.get(cachePath);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResolvedAssetFile> => {
        const tmpPath = path.join(
          cacheDir,
          `.tmp-${key}-${randomBytes(4).toString('hex')}.${ext}`,
        );
        try {
          await fs.mkdir(cacheDir, { recursive: true });
          const args = isPng
            ? ['-s', 'format', outFormat, '-Z', String(width), filePath, '--out', tmpPath]
            : [
                '-s',
                'format',
                outFormat,
                '-s',
                'formatOptions',
                '82',
                '-Z',
                String(width),
                filePath,
                '--out',
                tmpPath,
              ];
          await execFileAsync(sipsPath, args, { timeout: 10_000 });
          const outStat = await fs.stat(tmpPath);
          if (!outStat.isFile() || outStat.size === 0 || outStat.size >= stat.size) {
            await fs.unlink(tmpPath).catch(() => {});
            return original;
          }
          await fs.rename(tmpPath, cachePath);
          return { filePath: cachePath, mimeType: outMime };
        } catch {
          await fs.unlink(tmpPath).catch(() => {});
          return original;
        } finally {
          inFlight.delete(cachePath);
        }
      })();

      inFlight.set(cachePath, buildPromise);
      return buildPromise;
    },
  };
}
