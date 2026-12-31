import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serveFileWithRangeRequest } from '../http/rangeStream';

describe('serveFileWithRangeRequest', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  async function writeFixture(content: string): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-range-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'sample.mp4');
    await fsp.writeFile(filePath, content, 'utf8');
    return filePath;
  }

  it('serves full 200 responses with Accept-Ranges and extra headers', async () => {
    const filePath = await writeFixture('0123456789abcdef');
    const res = await serveFileWithRangeRequest(new Request('http://127.0.0.1/video.mp4'), {
      filePath,
      mimeType: 'video/mp4',
      cacheControl: 'private, max-age=3600',
      extraHeaders: { 'X-Custom': 'yes' },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-length')).toBe('16');
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(res.headers.get('x-custom')).toBe('yes');
    expect(await res.text()).toBe('0123456789abcdef');
  });

  it('serves 206 partial, open-ended, and suffix ranges and 416 for invalid ranges', async () => {
    const filePath = await writeFixture('0123456789abcdef');

    const partial = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', { headers: { range: 'bytes=2-5' } }),
      { filePath, mimeType: 'video/mp4' },
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 2-5/16');
    expect(partial.headers.get('content-length')).toBe('4');
    expect(await partial.text()).toBe('2345');

    const openEnded = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', { headers: { range: 'bytes=12-' } }),
      { filePath, mimeType: 'video/mp4' },
    );
    expect(openEnded.status).toBe(206);
    expect(openEnded.headers.get('content-range')).toBe('bytes 12-15/16');
    expect(openEnded.headers.get('content-length')).toBe('4');
    expect(await openEnded.text()).toBe('cdef');

    const suffix = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', { headers: { range: 'bytes=-3' } }),
      { filePath, mimeType: 'video/mp4' },
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 13-15/16');
    expect(await suffix.text()).toBe('def');

    const invalid = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', { headers: { range: 'bytes=99-120' } }),
      { filePath, mimeType: 'video/mp4' },
    );
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get('content-range')).toBe('bytes */16');
    expect(invalid.body).toBeNull();
  });

  it('short-circuits HEAD requests without creating a file read stream', async () => {
    const filePath = await writeFixture('0123456789abcdef');
    const createReadStreamSpy = vi.spyOn(fs, 'createReadStream');

    const headFull = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', { method: 'HEAD' }),
      { filePath, mimeType: 'video/mp4', cacheControl: 'no-store' },
    );
    expect(headFull.status).toBe(200);
    expect(headFull.body).toBeNull();
    expect(headFull.headers.get('accept-ranges')).toBe('bytes');
    expect(headFull.headers.get('content-length')).toBe('16');
    expect(headFull.headers.get('cache-control')).toBe('no-store');

    const headPartial = await serveFileWithRangeRequest(
      new Request('http://127.0.0.1/video.mp4', {
        method: 'HEAD',
        headers: { range: 'bytes=4-7' },
      }),
      { filePath, mimeType: 'video/mp4' },
    );
    expect(headPartial.status).toBe(206);
    expect(headPartial.body).toBeNull();
    expect(headPartial.headers.get('content-range')).toBe('bytes 4-7/16');
    expect(headPartial.headers.get('content-length')).toBe('4');

    expect(createReadStreamSpy).not.toHaveBeenCalled();
  });

  it('handles 0-byte files and throws 404 AppError for missing files', async () => {
    const emptyPath = await writeFixture('');
    const emptyRes = await serveFileWithRangeRequest(new Request('http://127.0.0.1/empty.mp4'), {
      filePath: emptyPath,
      mimeType: 'video/mp4',
    });
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get('content-length')).toBe('0');
    expect((await emptyRes.arrayBuffer()).byteLength).toBe(0);

    await expect(
      serveFileWithRangeRequest(new Request('http://127.0.0.1/missing.mp4'), {
        filePath: `${emptyPath}.missing`,
        mimeType: 'video/mp4',
      }),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
