import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  preferredImageExtension,
  sniffImageMimeType,
  sniffImageMimeTypeFromFile,
} from '../attachments/imageMimeSniff';

function makeIsoBmffHeader(majorBrand: string, compatibleBrands: string[] = []): Buffer {
  const size = 16 + compatibleBrands.length * 4;
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(size, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write(majorBrand, 8, 'ascii');
  buf.writeUInt32BE(0, 12);
  compatibleBrands.forEach((brand, idx) => {
    buf.write(brand, 16 + idx * 4, 'ascii');
  });
  return buf;
}

function makeBmpHeader(dibHeaderSize = 40): Buffer {
  const buf = Buffer.alloc(18);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(1024, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(dibHeaderSize, 14);
  return buf;
}

describe('imageMimeSniff', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('detects supported binary image headers accurately', () => {
    expect(
      sniffImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])),
    ).toBe('image/png');
    expect(sniffImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBe(
      'image/jpeg',
    );
    expect(sniffImageMimeType(Buffer.from('GIF87a\x01\x00', 'binary'))).toBe('image/gif');
    expect(sniffImageMimeType(Buffer.from('GIF89a\x01\x00', 'binary'))).toBe('image/gif');
    expect(sniffImageMimeType(Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'binary'))).toBe(
      'image/webp',
    );
    expect(sniffImageMimeType(makeIsoBmffHeader('avif'))).toBe('image/avif');
    expect(sniffImageMimeType(makeIsoBmffHeader('mif1', ['heic', 'avif']))).toBe('image/avif');
    expect(sniffImageMimeType(makeIsoBmffHeader('heic'))).toBe('image/heic');
    expect(sniffImageMimeType(makeIsoBmffHeader('mif1', ['mif1', 'heic']))).toBe('image/heic');
    expect(sniffImageMimeType(Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08]))).toBe('image/tiff');
    expect(sniffImageMimeType(Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00]))).toBe('image/tiff');
    expect(sniffImageMimeType(makeBmpHeader(40))).toBe('image/bmp');
  });

  it('returns null for short, text, or ambiguous non-image payloads', () => {
    expect(sniffImageMimeType(Buffer.alloc(0))).toBeNull();
    expect(sniffImageMimeType(Buffer.from('tiny-png-payload'))).toBeNull();
    expect(sniffImageMimeType(new Uint8Array([137, 80, 78, 71]))).toBeNull();
    expect(sniffImageMimeType(Buffer.from('BM25 search engine ranking notes'))).toBeNull();
    expect(sniffImageMimeType(makeIsoBmffHeader('isom', ['mp42']))).toBeNull();
  });

  it('sniffs real files and returns null for missing paths without throwing', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-sniff-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const jpegPath = path.join(tmp, 'fake.png');
    await fs.writeFile(jpegPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    expect(await sniffImageMimeTypeFromFile(jpegPath)).toBe('image/jpeg');

    const missingPath = path.join(tmp, 'does-not-exist.png');
    expect(await sniffImageMimeTypeFromFile(missingPath)).toBeNull();
  });

  it('preserves matching aliases and normalizes mismatched or empty extensions', () => {
    expect(preferredImageExtension('image/jpeg', '.jpeg')).toBe('.jpeg');
    expect(preferredImageExtension('image/jpeg', '.jpg')).toBe('.jpg');
    expect(preferredImageExtension('image/tiff', '.tif')).toBe('.tif');
    expect(preferredImageExtension('image/jpeg', '.png')).toBe('.jpg');
    expect(preferredImageExtension('image/webp', '')).toBe('.webp');
    expect(preferredImageExtension('image/svg+xml', '.svg')).toBe('.svg');
  });
});
