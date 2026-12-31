import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export type MediaCacheNamespace = 'images' | 'posters' | 'videos';

const ALL_NAMESPACES: readonly MediaCacheNamespace[] = ['images', 'posters', 'videos'];
const STALE_TMP_MAX_AGE_MS = 10 * 60_000;

export const DEFAULT_MEDIA_CACHE_MAX_BYTES = 500 * 1024 * 1024;
export const DEFAULT_MEDIA_CACHE_EVICT_THROTTLE_MS = 30_000;

export interface MediaCacheOptions {
  readonly rootDir: string;
  readonly maxBytes?: number;
  readonly evictThrottleMs?: number;
  readonly now?: () => number;
}

export interface MediaCacheHit {
  readonly filePath: string;
  readonly sizeBytes: number;
}

export interface MediaCacheEvictionResult {
  readonly removedFiles: number;
  readonly freedBytes: number;
  readonly totalBytes: number;
}

interface CacheFileEntry {
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly lastAccessMs: number;
}

export class MediaCache {
  readonly rootDir: string;
  private readonly maxBytes: number;
  private readonly evictThrottleMs: number;
  private readonly now: () => number;
  private lastEvictAt = 0;
  private evictTimer: NodeJS.Timeout | null = null;
  private evictInFlight: Promise<MediaCacheEvictionResult> | null = null;
  private evictPendingRerun = false;
  private disposed = false;

  constructor(opts: MediaCacheOptions) {
    this.rootDir = opts.rootDir;
    this.maxBytes = opts.maxBytes ?? DEFAULT_MEDIA_CACHE_MAX_BYTES;
    this.evictThrottleMs = opts.evictThrottleMs ?? DEFAULT_MEDIA_CACHE_EVICT_THROTTLE_MS;
    this.now = opts.now ?? (() => Date.now());
  }

  getNamespaceDir(ns: MediaCacheNamespace): string {
    return path.join(this.rootDir, ns);
  }

  getEntryPath(ns: MediaCacheNamespace, filename: string): string {
    return path.join(this.rootDir, ns, filename);
  }

  async getHit(ns: MediaCacheNamespace, filename: string): Promise<MediaCacheHit | null> {
    const filePath = this.getEntryPath(ns, filename);
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      return null;
    }
    if (!stat.isFile() || stat.size <= 0) {
      return null;
    }
    const ts = new Date(this.now());
    void fsp.utimes(filePath, ts, ts).catch(() => {});
    return { filePath, sizeBytes: stat.size };
  }

  async createTempPath(ns: MediaCacheNamespace, key: string, ext: string): Promise<string> {
    const dir = this.getNamespaceDir(ns);
    await fsp.mkdir(dir, { recursive: true });
    return path.join(dir, `.tmp-${key}-${randomBytes(4).toString('hex')}.${ext}`);
  }

  async commitTempFile(
    tmpPath: string,
    ns: MediaCacheNamespace,
    filename: string,
  ): Promise<MediaCacheHit | null> {
    let stat;
    try {
      stat = await fsp.stat(tmpPath);
    } catch {
      return null;
    }
    if (!stat.isFile() || stat.size <= 0) {
      await fsp.unlink(tmpPath).catch(() => {});
      return null;
    }
    const destDir = this.getNamespaceDir(ns);
    const destPath = this.getEntryPath(ns, filename);
    await fsp.mkdir(destDir, { recursive: true });
    await fsp.rename(tmpPath, destPath);
    this.scheduleEviction();
    return { filePath: destPath, sizeBytes: stat.size };
  }

  async writeBuffer(
    ns: MediaCacheNamespace,
    key: string,
    ext: string,
    buf: Uint8Array,
  ): Promise<MediaCacheHit | null> {
    if (buf.byteLength <= 0) return null;
    const tmpPath = await this.createTempPath(ns, key, ext);
    try {
      await fsp.writeFile(tmpPath, buf);
      return await this.commitTempFile(tmpPath, ns, `${key}.${ext}`);
    } catch {
      await fsp.unlink(tmpPath).catch(() => {});
      return null;
    }
  }

  scheduleEviction(): void {
    if (this.disposed) return;
    const current = this.now();
    if (this.evictThrottleMs <= 0 || current - this.lastEvictAt >= this.evictThrottleMs) {
      if (this.evictTimer) {
        clearTimeout(this.evictTimer);
        this.evictTimer = null;
      }
      void this.evictNow().catch(() => {});
      return;
    }
    if (this.evictTimer) return;
    const delayMs = Math.max(1, this.evictThrottleMs - (current - this.lastEvictAt));
    this.evictTimer = setTimeout(() => {
      this.evictTimer = null;
      if (!this.disposed) {
        void this.evictNow().catch(() => {});
      }
    }, delayMs);
    this.evictTimer.unref?.();
  }

  evictNow(): Promise<MediaCacheEvictionResult> {
    if (this.evictInFlight) {
      this.evictPendingRerun = true;
      return this.evictInFlight;
    }
    const run = (async (): Promise<MediaCacheEvictionResult> => {
      let result: MediaCacheEvictionResult = { removedFiles: 0, freedBytes: 0, totalBytes: 0 };
      try {
        do {
          this.evictPendingRerun = false;
          this.lastEvictAt = this.now();
          result = await this.performEviction();
        } while (this.evictPendingRerun && !this.disposed);
        return result;
      } finally {
        this.evictInFlight = null;
      }
    })();
    this.evictInFlight = run;
    return run;
  }

  dispose(): void {
    this.disposed = true;
    if (this.evictTimer) {
      clearTimeout(this.evictTimer);
      this.evictTimer = null;
    }
  }

  private async performEviction(): Promise<MediaCacheEvictionResult> {
    const current = this.now();
    const staleTmpBeforeMs = current - STALE_TMP_MAX_AGE_MS;
    const entries: CacheFileEntry[] = [];
    let removedFiles = 0;
    let freedBytes = 0;
    let totalBytes = 0;

    for (const ns of ALL_NAMESPACES) {
      const dir = this.getNamespaceDir(ns);
      let names: string[];
      try {
        names = await fsp.readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        const filePath = path.join(dir, name);
        let stat;
        try {
          stat = await fsp.stat(filePath);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;
        if (name.startsWith('.tmp-')) {
          if (stat.mtimeMs < staleTmpBeforeMs) {
            try {
              await fsp.unlink(filePath);
              removedFiles += 1;
              freedBytes += stat.size;
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code !== 'ENOENT') continue;
            }
          }
          continue;
        }
        totalBytes += stat.size;
        entries.push({
          filePath,
          sizeBytes: stat.size,
          lastAccessMs: Math.max(stat.mtimeMs, stat.atimeMs),
        });
      }
    }

    if (totalBytes <= this.maxBytes) {
      return { removedFiles, freedBytes, totalBytes };
    }

    entries.sort((a, b) => a.lastAccessMs - b.lastAccessMs || a.filePath.localeCompare(b.filePath));
    for (const entry of entries) {
      if (totalBytes <= this.maxBytes) break;
      try {
        await fsp.unlink(entry.filePath);
        totalBytes -= entry.sizeBytes;
        freedBytes += entry.sizeBytes;
        removedFiles += 1;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          totalBytes = Math.max(0, totalBytes - entry.sizeBytes);
        }
      }
    }

    return { removedFiles, freedBytes, totalBytes: Math.max(0, totalBytes) };
  }
}

export function createMediaCache(opts: MediaCacheOptions): MediaCache {
  return new MediaCache(opts);
}
