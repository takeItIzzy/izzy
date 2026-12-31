import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isMp4FastStart } from '../media/mp4BoxInspect';

function makeBox(type: string, payloadSize: number): Buffer {
  const buf = Buffer.alloc(8 + payloadSize, 0);
  buf.writeUInt32BE(8 + payloadSize, 0);
  buf.write(type, 4, 'ascii');
  return buf;
}

function makeLargeBox(type: string, payloadSize: number): Buffer {
  const buf = Buffer.alloc(16 + payloadSize, 0);
  buf.writeUInt32BE(1, 0);
  buf.write(type, 4, 'ascii');
  buf.writeBigUInt64BE(BigInt(16 + payloadSize), 8);
  return buf;
}

describe('isMp4FastStart', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fsp.rm(dir, { recursive: true, force: true })));
  });

  async function writeBin(name: string, data: Buffer): Promise<string> {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'izzy-mp4box-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, name);
    await fsp.writeFile(filePath, data);
    return filePath;
  }

  it('returns true when moov precedes mdat after ftyp', async () => {
    const filePath = await writeBin(
      'fast.mp4',
      Buffer.concat([makeBox('ftyp', 16), makeBox('free', 8), makeBox('moov', 32), makeBox('mdat', 64)]),
    );
    expect(await isMp4FastStart(filePath)).toBe(true);
  });

  it('returns false when mdat precedes moov', async () => {
    const filePath = await writeBin(
      'slow.mp4',
      Buffer.concat([makeBox('ftyp', 16), makeBox('mdat', 64), makeBox('moov', 32)]),
    );
    expect(await isMp4FastStart(filePath)).toBe(false);
  });

  it('supports 64-bit largesize boxes and rejects moov without ftyp', async () => {
    const largeFast = await writeBin(
      'large-fast.mp4',
      Buffer.concat([makeLargeBox('ftyp', 16), makeLargeBox('moov', 24), makeBox('mdat', 16)]),
    );
    expect(await isMp4FastStart(largeFast)).toBe(true);

    const noFtyp = await writeBin('no-ftyp.mp4', Buffer.concat([makeBox('moov', 16), makeBox('mdat', 16)]));
    expect(await isMp4FastStart(noFtyp)).toBe(false);
  });

  it('returns false for size=0 mdat, WebM, corrupt headers, and missing files', async () => {
    const eofMdat = Buffer.alloc(12, 0);
    eofMdat.writeUInt32BE(0, 0);
    eofMdat.write('mdat', 4, 'ascii');
    const sizeZeroPath = await writeBin('zero.mp4', Buffer.concat([makeBox('ftyp', 8), eofMdat]));
    expect(await isMp4FastStart(sizeZeroPath)).toBe(false);

    const webmPath = await writeBin('clip.webm', Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]));
    expect(await isMp4FastStart(webmPath)).toBe(false);

    const corruptPath = await writeBin('corrupt.mp4', Buffer.from([0x00, 0x00, 0x00, 0x04, 0x66, 0x74, 0x79, 0x70]));
    expect(await isMp4FastStart(corruptPath)).toBe(false);

    expect(await isMp4FastStart(`${corruptPath}.missing`)).toBe(false);
  });
});
