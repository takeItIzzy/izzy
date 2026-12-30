import fs from 'node:fs/promises';

export const SNIFF_HEADER_BYTES = 64;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const AVIF_BRANDS = new Set(['avif', 'avis']);
const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
]);
const BMP_DIB_HEADER_SIZES = new Set([12, 40, 52, 56, 108, 124]);

const IMAGE_EXTENSIONS_BY_MIME: Readonly<Record<string, readonly string[]>> = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'image/heic': ['.heic', '.heif'],
  'image/avif': ['.avif'],
  'image/tiff': ['.tiff', '.tif'],
  'image/bmp': ['.bmp'],
};

function startsWithBytes(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false;
  }
  return true;
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

export function sniffImageMimeType(bytes: Uint8Array): string | null {
  const len = bytes.length;
  if (startsWithBytes(bytes, PNG_SIGNATURE)) return 'image/png';
  if (len >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    len >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    len >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    len >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const majorBrand = readAscii4(bytes, 8);
    if (AVIF_BRANDS.has(majorBrand)) return 'image/avif';
    if (HEIC_BRANDS.has(majorBrand)) return 'image/heic';
    if (majorBrand === 'mif1' || majorBrand === 'msf1') {
      const boxSize =
        ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
      const end = Math.min(len, boxSize >= 16 ? boxSize : len);
      let hasHeicBrand = false;
      for (let offset = 16; offset + 4 <= end; offset += 4) {
        const brand = readAscii4(bytes, offset);
        if (AVIF_BRANDS.has(brand)) return 'image/avif';
        if (HEIC_BRANDS.has(brand)) hasHeicBrand = true;
      }
      if (hasHeicBrand) return 'image/heic';
    }
  }
  if (
    len >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
      (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
  ) {
    return 'image/tiff';
  }
  if (
    len >= 18 &&
    bytes[0] === 0x42 &&
    bytes[1] === 0x4d &&
    bytes[6] === 0x00 &&
    bytes[7] === 0x00 &&
    bytes[8] === 0x00 &&
    bytes[9] === 0x00
  ) {
    const dibHeaderSize =
      (bytes[14]! | (bytes[15]! << 8) | (bytes[16]! << 16) | (bytes[17]! << 24)) >>> 0;
    if (BMP_DIB_HEADER_SIZES.has(dibHeaderSize)) return 'image/bmp';
  }
  return null;
}

export async function sniffImageMimeTypeFromFile(filePath: string): Promise<string | null> {
  try {
    const handle = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(SNIFF_HEADER_BYTES);
      const { bytesRead } = await handle.read(buf, 0, SNIFF_HEADER_BYTES, 0);
      return sniffImageMimeType(buf.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

export function preferredImageExtension(mimeType: string, currentExt: string): string {
  const candidates = IMAGE_EXTENSIONS_BY_MIME[mimeType];
  if (!candidates || candidates.length === 0) return currentExt;
  if (candidates.includes(currentExt.toLowerCase())) return currentExt;
  return candidates[0]!;
}
