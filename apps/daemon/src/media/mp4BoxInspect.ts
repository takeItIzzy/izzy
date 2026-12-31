import fsp from 'node:fs/promises';

const MAX_BOX_STEPS = 64;
const HEADER_BUF_SIZE = 16;

function isPrintableBoxType(buf: Buffer, offset: number): boolean {
  for (let i = 0; i < 4; i += 1) {
    const code = buf[offset + i]!;
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/**
 * Inspects top-level ISO BMFF boxes to check whether `moov` appears before `mdat`
 * (and after `ftyp`), indicating progressive-ready fast-start MP4 layout.
 */
export async function isMp4FastStart(filePath: string): Promise<boolean> {
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(filePath, 'r');
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 8) return false;

    const fileSize = BigInt(stat.size);
    const header = Buffer.allocUnsafe(HEADER_BUF_SIZE);
    let offset = 0n;
    let seenFtyp = false;

    for (let step = 0; step < MAX_BOX_STEPS && offset + 8n <= fileSize; step += 1) {
      const readLen = Number(
        fileSize - offset < BigInt(HEADER_BUF_SIZE) ? fileSize - offset : BigInt(HEADER_BUF_SIZE),
      );
      const { bytesRead } = await handle.read(header, 0, readLen, Number(offset));
      if (bytesRead < 8) return false;
      if (!isPrintableBoxType(header, 4)) return false;

      const size32 = header.readUInt32BE(0);
      const boxType = header.subarray(4, 8).toString('ascii');

      let boxSize: bigint;
      if (size32 === 1) {
        if (bytesRead < 16) return false;
        boxSize = header.readBigUInt64BE(8);
        if (boxSize < 16n) return false;
      } else if (size32 === 0) {
        boxSize = fileSize - offset;
      } else {
        if (size32 < 8) return false;
        boxSize = BigInt(size32);
      }

      if (boxSize <= 0n || offset + boxSize > fileSize) {
        return false;
      }

      if (boxType === 'ftyp') {
        seenFtyp = true;
      } else if (boxType === 'moov') {
        return seenFtyp;
      } else if (boxType === 'mdat') {
        return false;
      }

      offset += boxSize;
    }

    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}
