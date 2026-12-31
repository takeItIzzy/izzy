import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FileAttachment } from '@izzy/shared';
import { sniffImageMimeType } from '../../attachments/imageMimeSniff';
import { isThumbnailableMimeType } from '../../media/imageProcessor';
import type { SessionAccessMode } from '../types';

const execFileAsync = promisify(execFile);

/** 20 MiB raw bytes (~26.7 MiB base64) stays safely below agy acp's 30MB inline media limit. */
export const ANTIGRAVITY_INLINE_MEDIA_BUDGET_BYTES = 20 * 1024 * 1024;
export const SINGLE_IMAGE_PASSTHROUGH_MAX_BYTES = 1.5 * 1024 * 1024;

export interface VisionResizeTier {
  readonly maxDimension: number;
  readonly quality: number;
}

export const VISION_RESIZE_TIERS: readonly VisionResizeTier[] = [
  { maxDimension: 1600, quality: 82 },
  { maxDimension: 1024, quality: 72 },
  { maxDimension: 768, quality: 65 },
];

export interface ResizedVisionImage {
  readonly bytes: Buffer;
  readonly mimeType: string;
}

export interface VisionImageResizer {
  resize(
    att: FileAttachment,
    tier: VisionResizeTier,
  ): Promise<ResizedVisionImage | null>;
}

export interface PreparedAcpImage {
  readonly inlineBlock?: {
    readonly type: 'image';
    readonly mimeType: string;
    readonly data: string;
  };
  readonly resized: boolean;
  readonly omitted: boolean;
  readonly originalMimeType?: string;
}

export interface PrepareAcpImagesOptions {
  readonly accessMode?: SessionAccessMode;
  readonly budgetBytes?: number;
  readonly passthroughMaxBytes?: number;
  readonly cacheDir?: string;
  readonly resizer?: VisionImageResizer;
}

export function createSipsVisionResizer(opts: {
  readonly cacheDir: string;
  readonly sipsPath?: string;
}): VisionImageResizer {
  const sipsPath = opts.sipsPath ?? '/usr/bin/sips';
  const inFlight = new Map<string, Promise<ResizedVisionImage | null>>();

  return {
    async resize(att: FileAttachment, tier: VisionResizeTier): Promise<ResizedVisionImage | null> {
      if (!isThumbnailableMimeType(att.mimeType)) return null;

      let stat;
      try {
        stat = await fs.stat(att.localPath);
      } catch {
        return null;
      }
      if (!stat.isFile() || stat.size === 0) return null;

      const key = createHash('sha256')
        .update(
          `${att.localPath}\0${stat.mtimeMs}\0${stat.size}\0${tier.maxDimension}\0${tier.quality}`,
        )
        .digest('hex')
        .slice(0, 24);
      const cachePath = path.join(opts.cacheDir, `${key}.jpg`);

      try {
        const cachedStat = await fs.stat(cachePath);
        if (cachedStat.isFile() && cachedStat.size > 0 && cachedStat.size < stat.size) {
          return { bytes: await fs.readFile(cachePath), mimeType: 'image/jpeg' };
        }
      } catch {
        // Cache miss
      }

      const pending = inFlight.get(cachePath);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResizedVisionImage | null> => {
        const tmpPath = path.join(
          opts.cacheDir,
          `.tmp-${key}-${randomBytes(4).toString('hex')}.jpg`,
        );
        try {
          await fs.mkdir(opts.cacheDir, { recursive: true });
          await execFileAsync(
            sipsPath,
            [
              '-s',
              'format',
              'jpeg',
              '-s',
              'formatOptions',
              String(tier.quality),
              '-Z',
              String(tier.maxDimension),
              att.localPath,
              '--out',
              tmpPath,
            ],
            { timeout: 15_000 },
          );
          const outStat = await fs.stat(tmpPath);
          if (!outStat.isFile() || outStat.size === 0 || outStat.size >= stat.size) {
            await fs.unlink(tmpPath).catch(() => {});
            return null;
          }
          await fs.rename(tmpPath, cachePath);
          return { bytes: await fs.readFile(cachePath), mimeType: 'image/jpeg' };
        } catch {
          await fs.unlink(tmpPath).catch(() => {});
          return null;
        } finally {
          inFlight.delete(cachePath);
        }
      })();

      inFlight.set(cachePath, buildPromise);
      return buildPromise;
    },
  };
}

interface ImageCandidate {
  readonly att: FileAttachment;
  bytes: Buffer;
  mimeType: string;
  resized: boolean;
  readonly originalMimeType: string;
}

function sumBytes(items: readonly ImageCandidate[]): number {
  let total = 0;
  for (const item of items) {
    total += item.bytes.byteLength;
  }
  return total;
}

export async function prepareAcpImageAttachments(
  images: readonly FileAttachment[],
  opts: PrepareAcpImagesOptions = {},
): Promise<Map<string, PreparedAcpImage>> {
  const result = new Map<string, PreparedAcpImage>();
  if (images.length === 0) return result;

  const budgetBytes = opts.budgetBytes ?? ANTIGRAVITY_INLINE_MEDIA_BUDGET_BYTES;
  const passthroughMaxBytes = opts.passthroughMaxBytes ?? SINGLE_IMAGE_PASSTHROUGH_MAX_BYTES;
  const resizer =
    opts.resizer ?? (opts.cacheDir ? createSipsVisionResizer({ cacheDir: opts.cacheDir }) : null);

  const candidates: ImageCandidate[] = [];
  for (const att of images) {
    const bytes = await fs.readFile(att.localPath);
    const detectedMimeType = sniffImageMimeType(bytes) ?? att.mimeType;
    candidates.push({
      att: detectedMimeType === att.mimeType ? att : { ...att, mimeType: detectedMimeType },
      bytes,
      mimeType: detectedMimeType,
      resized: false,
      originalMimeType: detectedMimeType,
    });
  }

  let totalRaw = sumBytes(candidates);
  const needsResize =
    totalRaw > budgetBytes || candidates.some((item) => item.bytes.byteLength > passthroughMaxBytes);

  if (needsResize && resizer) {
    for (let tierIdx = 0; tierIdx < VISION_RESIZE_TIERS.length; tierIdx += 1) {
      const tier = VISION_RESIZE_TIERS[tierIdx]!;
      const mustShrinkAll = totalRaw > budgetBytes;
      for (const item of candidates) {
        if (!mustShrinkAll && item.bytes.byteLength <= passthroughMaxBytes) continue;
        const resized = await resizer.resize(item.att, tier);
        if (resized && resized.bytes.byteLength < item.bytes.byteLength) {
          item.bytes = resized.bytes;
          item.mimeType = resized.mimeType;
          item.resized = true;
        }
      }
      totalRaw = sumBytes(candidates);
      if (totalRaw <= budgetBytes) break;
    }
  }

  let usedBytes = 0;
  let omittedCount = 0;
  for (const item of candidates) {
    if (usedBytes + item.bytes.byteLength <= budgetBytes) {
      usedBytes += item.bytes.byteLength;
      result.set(item.att.id, {
        inlineBlock: {
          type: 'image',
          mimeType: item.mimeType,
          data: item.bytes.toString('base64'),
        },
        resized: item.resized,
        omitted: false,
        originalMimeType: item.originalMimeType,
      });
    } else {
      omittedCount += 1;
      result.set(item.att.id, {
        resized: item.resized,
        omitted: true,
        originalMimeType: item.originalMimeType,
      });
    }
  }

  if (opts.accessMode === 'mcp-only' && omittedCount > 0) {
    throw new Error('图片总大小超过 Antigravity 30MB 限制，请减少图片数量或大小后重试');
  }

  return result;
}
