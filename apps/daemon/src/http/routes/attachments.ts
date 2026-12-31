import { IngestLocalAttachmentsRequestSchema } from '@izzy/shared';
import { Hono } from 'hono';
import type { AttachmentService } from '../../attachments/attachmentService';
import { requireDaemonBearer, type AuthVariables } from '../authMiddleware';
import { AppError } from '../errors';
import {
  parseImageFormat,
  parseThumbnailWidth,
  type ImageProcessor,
} from '../../media/imageProcessor';
import { serveFileWithRange } from '../rangeStream';
import { parseJsonBody } from '../validation';

function collectUploadedFiles(body: Record<string, unknown>): File[] {
  const files: File[] = [];
  for (const val of Object.values(body)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item instanceof File) files.push(item);
      }
    } else if (val instanceof File) {
      files.push(val);
    }
  }
  return files;
}

function decodeAttachmentNameHeader(raw: string | undefined): string {
  if (!raw) return 'attachment';
  const trimmed = raw.trim();
  if (!trimmed) return 'attachment';
  try {
    return decodeURIComponent(trimmed).trim() || 'attachment';
  } catch {
    return trimmed;
  }
}

function parseContentLength(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

export function createAttachmentRoutes(
  attachmentService: AttachmentService,
  imageProcessor?: ImageProcessor,
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.post('/workspaces/:id/attachments', async (c) => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.parseBody({ all: true })) as Record<string, unknown>;
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request must be valid multipart/form-data');
    }

    const files = collectUploadedFiles(body);
    const attachments = await attachmentService.saveUploadedFiles(c.req.param('id'), files);
    return c.json({ attachments }, 201);
  });

  router.post('/workspaces/:id/attachments/upload', async (c) => {
    const name = decodeAttachmentNameHeader(c.req.header('x-attachment-name'));
    const mimeType = c.req.header('content-type');
    const declaredSizeBytes = parseContentLength(c.req.header('content-length'));
    const attachment = await attachmentService.saveUploadedStream(c.req.param('id'), {
      name,
      mimeType,
      declaredSizeBytes,
      body: c.req.raw.body,
    });
    return c.json({ attachment }, 201);
  });

  router.post('/workspaces/:id/attachments/local', requireDaemonBearer, async (c) => {
    const parsed = await parseJsonBody(c, IngestLocalAttachmentsRequestSchema);
    const attachments = await attachmentService.ingestLocalFiles(c.req.param('id'), parsed.files);
    return c.json({ attachments }, 201);
  });

  router.get('/attachments/:id/raw', async (c) => {
    const att = attachmentService.getAttachment(c.req.param('id'));
    const width = parseThumbnailWidth(c.req.query('w'));
    const format = parseImageFormat(c.req.query('fmt'));
    const resolved =
      (width || format) && imageProcessor
        ? await imageProcessor.resolve(att.localPath, att.mimeType, { width, format })
        : { filePath: att.localPath, mimeType: att.mimeType };
    return serveFileWithRange(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      cacheControl: 'private, max-age=31536000, immutable',
    });
  });

  return router;
}
