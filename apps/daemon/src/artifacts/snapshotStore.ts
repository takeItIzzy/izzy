import crypto from 'node:crypto';
import fsSync, { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const COW_FALLBACK_CODES = new Set(['EXDEV', 'ENOTSUP', 'ENOSYS', 'EPERM', 'EOPNOTSUPP']);

export async function copyFileCow(src: string, dst: string): Promise<void> {
  await fs.mkdir(path.dirname(dst), { recursive: true });
  try {
    await fs.copyFile(src, dst, fsConstants.COPYFILE_FICLONE);
  } catch (err) {
    const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
    if (code && COW_FALLBACK_CODES.has(code)) {
      await fs.copyFile(src, dst);
      return;
    }
    throw err;
  }
}

export function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export async function filesHaveSameContent(pathA: string, pathB: string): Promise<boolean> {
  try {
    const [hashA, hashB] = await Promise.all([hashFileSha256(pathA), hashFileSha256(pathB)]);
    return hashA === hashB;
  } catch {
    return false;
  }
}
