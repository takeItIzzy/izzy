import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMediaCache } from '../media/mediaCache';

describe('MediaCache', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  async function makeCacheDir(): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-media-cache-'));
    tempDirs.push(dir);
    return dir;
  }

  it('evicts least-recently-used entries across images, posters, and videos sharing one pool', async () => {
    const rootDir = await makeCacheDir();
    const baseNow = Date.now();
    const cache = createMediaCache({
      rootDir,
      maxBytes: 250,
      evictThrottleMs: 60_000,
      now: () => baseNow + 60_000,
    });
    try {
      const imgHit = await cache.writeBuffer('images', 'img1', 'webp', Buffer.alloc(100, 1));
      const posterHit = await cache.writeBuffer('posters', 'pos1', 'jpg', Buffer.alloc(100, 2));
      const vidHit = await cache.writeBuffer('videos', 'vid1', 'mp4', Buffer.alloc(100, 3));
      expect(imgHit?.sizeBytes).toBe(100);
      expect(posterHit?.sizeBytes).toBe(100);
      expect(vidHit?.sizeBytes).toBe(100);

      // Wait briefly for any initial background eviction triggered by first commit
      await cache.evictNow();

      // Re-create deterministic ages: img1 oldest on disk, pos1 middle, vid1 newest
      const imgHit2 = await cache.writeBuffer('images', 'img1', 'webp', Buffer.alloc(100, 1));
      const posterHit2 = await cache.writeBuffer('posters', 'pos1', 'jpg', Buffer.alloc(100, 2));
      const vidHit2 = await cache.writeBuffer('videos', 'vid1', 'mp4', Buffer.alloc(100, 3));
      await fsp.utimes(imgHit2!.filePath, new Date(baseNow - 30_000), new Date(baseNow - 30_000));
      await fsp.utimes(posterHit2!.filePath, new Date(baseNow - 20_000), new Date(baseNow - 20_000));
      await fsp.utimes(vidHit2!.filePath, new Date(baseNow - 10_000), new Date(baseNow - 10_000));

      // Refresh img1 access time so pos1 becomes the oldest entry
      await cache.getHit('images', 'img1.webp');
      await new Promise((r) => setTimeout(r, 25));

      const result = await cache.evictNow();
      expect(result.totalBytes).toBeLessThanOrEqual(250);
      expect(await cache.getHit('posters', 'pos1.jpg')).toBeNull();
      expect(await cache.getHit('images', 'img1.webp')).not.toBeNull();
      expect(await cache.getHit('videos', 'vid1.mp4')).not.toBeNull();
    } finally {
      cache.dispose();
    }
  });

  it('commits temp files atomically and cleans up stale .tmp-* files', async () => {
    const rootDir = await makeCacheDir();
    const baseNow = Date.now();
    const cache = createMediaCache({
      rootDir,
      maxBytes: 1024,
      evictThrottleMs: 60_000,
      now: () => baseNow,
    });
    try {
      const staleTmp = await cache.createTempPath('videos', 'stale', 'mp4');
      await fsp.writeFile(staleTmp, Buffer.alloc(64, 9));
      const oldDate = new Date(baseNow - 15 * 60_000);
      await fsp.utimes(staleTmp, oldDate, oldDate);

      const freshTmp = await cache.createTempPath('images', 'fresh', 'webp');
      await fsp.writeFile(freshTmp, Buffer.alloc(32, 7));

      const result = await cache.evictNow();
      expect(result.removedFiles).toBe(1);
      expect(result.freedBytes).toBe(64);
      await expect(fsp.access(staleTmp)).rejects.toThrow();
      await expect(fsp.access(freshTmp)).resolves.toBeUndefined();

      const commitTmp = await cache.createTempPath('posters', 'p1', 'webp');
      await fsp.writeFile(commitTmp, Buffer.alloc(48, 5));
      const committed = await cache.commitTempFile(commitTmp, 'posters', 'p1.webp');
      expect(committed?.sizeBytes).toBe(48);
      await expect(fsp.access(commitTmp)).rejects.toThrow();
      expect(await cache.getHit('posters', 'p1.webp')).not.toBeNull();
    } finally {
      cache.dispose();
    }
  });

  it('handles concurrent writes and evictions safely without leaving totalBytes above limit', async () => {
    const rootDir = await makeCacheDir();
    let clock = Date.now();
    const cache = createMediaCache({
      rootDir,
      maxBytes: 300,
      evictThrottleMs: 0,
      now: () => {
        clock += 100;
        return clock;
      },
    });
    try {
      await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          cache.writeBuffer('images', `k${idx}`, 'webp', Buffer.alloc(100, idx)),
        ),
      );
      const res = await cache.evictNow();
      expect(res.totalBytes).toBeLessThanOrEqual(300);
    } finally {
      cache.dispose();
    }
  });
});
