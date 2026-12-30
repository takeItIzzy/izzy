import { randomBytes } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LIMIT_LABEL,
  type AttachmentKind,
  type FileAttachment,
  type IngestLocalAttachmentItem,
} from '@izzy/shared';
import { copyFileCow } from '../artifacts/snapshotStore';
import type { DaemonConfig } from '../config';
import { AttachmentRepo } from '../db/repos/attachmentRepo';
import { newShortId } from '../db/repos/id';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import { preferredImageExtension, sniffImageMimeTypeFromFile } from './imageMimeSniff';

export { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_LIMIT_LABEL };

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.tgz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
};

function sanitizeExtension(filename: string): string {
  const ext = path.extname(filename).slice(0, 16);
  return /^\.[a-zA-Z0-9]+$/.test(ext) ? ext.toLowerCase() : '';
}

export function inferMimeType(filename: string, provided?: string): string {
  const cleaned = provided?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (cleaned && cleaned !== 'application/octet-stream') {
    return cleaned;
  }
  const ext = sanitizeExtension(filename);
  return MIME_BY_EXT[ext] ?? (cleaned || 'application/octet-stream');
}

async function resolveAttachmentMimeAndExt(opts: {
  readonly filePath: string;
  readonly filename: string;
  readonly providedMimeType?: string;
  readonly currentExt: string;
}): Promise<{ readonly mimeType: string; readonly ext: string }> {
  const inferred = inferMimeType(opts.filename, opts.providedMimeType);
  if (!inferred.startsWith('image/') && inferred !== 'application/octet-stream') {
    return { mimeType: inferred, ext: opts.currentExt };
  }
  const sniffed = await sniffImageMimeTypeFromFile(opts.filePath);
  if (!sniffed) {
    return { mimeType: inferred, ext: opts.currentExt };
  }
  return {
    mimeType: sniffed,
    ext: preferredImageExtension(sniffed, opts.currentExt),
  };
}

function oversizedError(displayName: string): AppError {
  return new AppError(
    400,
    'VALIDATION_ERROR',
    `Attachment "${displayName}" exceeds maximum size of ${MAX_ATTACHMENT_LIMIT_LABEL}`,
  );
}

async function writeChunk(ws: fsSync.WriteStream, chunk: Uint8Array): Promise<void> {
  if (ws.write(chunk)) return;
  await new Promise<void>((resolve, reject) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.off('drain', onDrain);
      ws.off('error', onError);
    };
    ws.once('drain', onDrain);
    ws.once('error', onError);
  });
}

async function closeWriteStream(ws: fsSync.WriteStream): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    ws.end((err?: Error | null) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function destroyWriteStreamAndWait(ws: fsSync.WriteStream): Promise<void> {
  if (ws.closed) return;
  await new Promise<void>((resolve) => {
    ws.once('close', () => resolve());
    ws.destroy();
  });
}

export async function writeWebStreamToTempFile(
  stream: ReadableStream<Uint8Array>,
  tmpPath: string,
  maxBytes: number,
  displayName: string,
): Promise<number> {
  const reader = stream.getReader();
  const ws = fsSync.createWriteStream(tmpPath);
  let streamErr: Error | null = null;
  const onWsError = (err: Error) => {
    streamErr = err;
  };
  ws.on('error', onWsError);

  let written = 0;
  try {
    while (true) {
      if (streamErr) throw streamErr;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      written += value.byteLength;
      if (written > maxBytes) {
        await reader.cancel().catch(() => {});
        throw oversizedError(displayName);
      }
      await writeChunk(ws, value);
    }
    if (streamErr) throw streamErr;
    await closeWriteStream(ws);
    return written;
  } catch (err) {
    await destroyWriteStreamAndWait(ws);
    await reader.cancel().catch(() => {});
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  } finally {
    ws.off('error', onWsError);
    reader.releaseLock();
  }
}

export class AttachmentService {
  constructor(
    private readonly config: DaemonConfig,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly attachmentRepo: AttachmentRepo,
  ) {}

  private requireWritableWorkspace(workspaceId: string): void {
    const workspace = this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }
    if (workspace.status === 'archived') {
      throw new AppError(
        409,
        'WORKSPACE_ARCHIVED',
        'Cannot upload attachments to an archived workspace',
      );
    }
  }

  private buildAttachmentRecord(opts: {
    id: string;
    workspaceId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    localPath: string;
  }): FileAttachment {
    const kind: AttachmentKind = opts.mimeType.startsWith('image/') ? 'image' : 'file';
    return {
      id: opts.id,
      workspaceId: opts.workspaceId,
      kind,
      name: opts.name,
      mimeType: opts.mimeType,
      sizeBytes: opts.sizeBytes,
      localPath: opts.localPath,
      assetUrl: `/api/attachments/${opts.id}/raw`,
    };
  }

  async saveUploadedFiles(workspaceId: string, files: readonly File[]): Promise<FileAttachment[]> {
    this.requireWritableWorkspace(workspaceId);
    if (files.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'No attachment files uploaded');
    }

    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        throw oversizedError(file.name);
      }
    }

    const dirPath = path.join(this.config.attachmentsDir, workspaceId);
    await fs.mkdir(dirPath, { recursive: true });

    const created: FileAttachment[] = [];
    const writtenPaths: string[] = [];
    const now = Date.now();

    try {
      for (const file of files) {
        const id = newShortId('att');
        const safeExt = sanitizeExtension(file.name);
        const tmpPath = path.join(dirPath, `.tmp-${id}-${randomBytes(4).toString('hex')}`);
        const displayName = file.name || `${id}${safeExt}`;
        let sizeBytes: number;
        let localPath: string;
        let mimeType: string;

        try {
          if (typeof file.stream === 'function') {
            sizeBytes = await writeWebStreamToTempFile(
              file.stream(),
              tmpPath,
              MAX_ATTACHMENT_BYTES,
              displayName,
            );
          } else {
            const bytes = Buffer.from(await file.arrayBuffer());
            if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
              throw oversizedError(displayName);
            }
            await fs.writeFile(tmpPath, bytes);
            sizeBytes = bytes.byteLength;
          }

          const resolved = await resolveAttachmentMimeAndExt({
            filePath: tmpPath,
            filename: displayName,
            providedMimeType: file.type,
            currentExt: safeExt,
          });
          mimeType = resolved.mimeType;
          localPath = path.join(dirPath, `${id}${resolved.ext}`);
          await fs.rename(tmpPath, localPath);
        } catch (err) {
          await fs.unlink(tmpPath).catch(() => {});
          throw err;
        }
        writtenPaths.push(localPath);

        const attachment = this.buildAttachmentRecord({
          id,
          workspaceId,
          name: displayName,
          mimeType,
          sizeBytes,
          localPath,
        });
        created.push(this.attachmentRepo.insert(attachment, now));
      }
      return created;
    } catch (err) {
      await Promise.all(writtenPaths.map((p) => fs.unlink(p).catch(() => {})));
      throw err;
    }
  }

  async saveUploadedStream(
    workspaceId: string,
    opts: {
      readonly name: string;
      readonly mimeType?: string;
      readonly declaredSizeBytes?: number;
      readonly body: ReadableStream<Uint8Array> | null;
    },
  ): Promise<FileAttachment> {
    this.requireWritableWorkspace(workspaceId);
    const rawName = opts.name.trim() || 'attachment';
    const baseName = path.basename(rawName) || 'attachment';

    if (opts.declaredSizeBytes !== undefined && opts.declaredSizeBytes > MAX_ATTACHMENT_BYTES) {
      throw oversizedError(baseName);
    }

    const dirPath = path.join(this.config.attachmentsDir, workspaceId);
    await fs.mkdir(dirPath, { recursive: true });

    const id = newShortId('att');
    const safeExt = sanitizeExtension(baseName);
    const tmpPath = path.join(dirPath, `.tmp-${id}-${randomBytes(4).toString('hex')}`);

    let sizeBytes = 0;
    let localPath: string;
    let mimeType: string;
    try {
      if (opts.body) {
        sizeBytes = await writeWebStreamToTempFile(
          opts.body,
          tmpPath,
          MAX_ATTACHMENT_BYTES,
          baseName,
        );
      } else {
        await fs.writeFile(tmpPath, Buffer.alloc(0));
      }
      const resolved = await resolveAttachmentMimeAndExt({
        filePath: tmpPath,
        filename: baseName,
        providedMimeType: opts.mimeType,
        currentExt: safeExt,
      });
      mimeType = resolved.mimeType;
      localPath = path.join(dirPath, `${id}${resolved.ext}`);
      await fs.rename(tmpPath, localPath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }

    const attachment = this.buildAttachmentRecord({
      id,
      workspaceId,
      name: baseName,
      mimeType,
      sizeBytes,
      localPath,
    });
    return this.attachmentRepo.insert(attachment, Date.now());
  }

  async ingestLocalFiles(
    workspaceId: string,
    entries: readonly IngestLocalAttachmentItem[],
  ): Promise<FileAttachment[]> {
    this.requireWritableWorkspace(workspaceId);
    if (entries.length === 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'No local attachment files provided');
    }

    const validated: Array<{
      readonly srcPath: string;
      readonly displayName: string;
      readonly mimeType: string;
      readonly ext: string;
      readonly sizeBytes: number;
    }> = [];

    for (const entry of entries) {
      const rawPath = entry.path.trim();
      if (!rawPath || rawPath.includes('\0') || !path.isAbsolute(rawPath)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Local attachment path must be absolute');
      }
      let stat: fsSync.Stats;
      try {
        stat = await fs.stat(rawPath);
      } catch {
        throw new AppError(404, 'NOT_FOUND', `Local attachment not found: ${rawPath}`);
      }
      if (!stat.isFile()) {
        throw new AppError(400, 'VALIDATION_ERROR', `Local attachment is not a file: ${rawPath}`);
      }
      const displayName = path.basename(entry.name?.trim() || rawPath) || 'attachment';
      if (stat.size > MAX_ATTACHMENT_BYTES) {
        throw oversizedError(displayName);
      }
      const safeExt = sanitizeExtension(displayName);
      const resolved = await resolveAttachmentMimeAndExt({
        filePath: rawPath,
        filename: displayName,
        providedMimeType: entry.mimeType,
        currentExt: safeExt,
      });
      validated.push({
        srcPath: rawPath,
        displayName,
        mimeType: resolved.mimeType,
        ext: resolved.ext,
        sizeBytes: stat.size,
      });
    }

    const dirPath = path.join(this.config.attachmentsDir, workspaceId);
    await fs.mkdir(dirPath, { recursive: true });

    const created: FileAttachment[] = [];
    const writtenPaths: string[] = [];
    const now = Date.now();

    try {
      for (const item of validated) {
        const id = newShortId('att');
        const localPath = path.join(dirPath, `${id}${item.ext}`);
        await copyFileCow(item.srcPath, localPath);
        writtenPaths.push(localPath);

        const attachment = this.buildAttachmentRecord({
          id,
          workspaceId,
          name: item.displayName,
          mimeType: item.mimeType,
          sizeBytes: item.sizeBytes,
          localPath,
        });
        created.push(this.attachmentRepo.insert(attachment, now));
      }
      return created;
    } catch (err) {
      await Promise.all(writtenPaths.map((p) => fs.unlink(p).catch(() => {})));
      throw err;
    }
  }

  getAttachment(id: string): FileAttachment {
    const found = this.attachmentRepo.findById(id);
    if (!found) {
      throw new AppError(404, 'NOT_FOUND', `Attachment not found: ${id}`);
    }
    return found;
  }
}
