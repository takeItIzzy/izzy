import crypto from 'node:crypto';
import {
  CreateShareRequestSchema,
  ListShareCommentsQuerySchema,
  MarkShareCommentsReadRequestSchema,
  PatchShareCommentRequestSchema,
  PatchShareRequestSchema,
  PreflightShareRequestSchema,
  VerifyShareDomainRequestSchema,
  type ShareDomainConfig,
  type VerifyShareDomainResponse,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { ShareService } from '../../shares/shareService';
import { requireDaemonBearer, type AuthVariables } from '../authMiddleware';
import { AppError } from '../errors';
import { serveFileWithRange } from '../rangeStream';
import { parseJsonBody, parseOptionalJsonBody, parseQueryParams } from '../validation';

const IMMUTABLE_CACHE_CONTROL = 'private, max-age=31536000, immutable';

export function createShareRoutes(
  shareService: ShareService,
  opts?: {
    readonly verifyDomain?: (config: ShareDomainConfig) => Promise<VerifyShareDomainResponse>;
  },
): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  if (opts?.verifyDomain) {
    const verifyDomain = opts.verifyDomain;
    router.post('/mobile/remote/share-domain/verify', requireDaemonBearer, async (c) => {
      const body = await parseJsonBody(c, VerifyShareDomainRequestSchema);
      const res = await verifyDomain(body.config);
      return c.json(res);
    });
  }

  router.post('/workspaces/:id/shares/preflight', async (c) => {
    const body = await parseJsonBody(c, PreflightShareRequestSchema);
    const report = await shareService.runPreflight(c.req.param('id'), body.target, {
      runRuntimeProbe: body.runRuntimeProbe,
    });
    return c.json({ report });
  });

  router.get('/workspaces/:id/shares', (c) => {
    const includeRevoked = c.req.query('includeRevoked') === '1';
    const shares = shareService.listWorkspaceShares(c.req.param('id'), includeRevoked);
    return c.json({ shares });
  });

  router.post('/workspaces/:id/shares', async (c) => {
    const body = await parseJsonBody(c, CreateShareRequestSchema);
    const result = await shareService.createShare(c.req.param('id'), body);
    return c.json(result, 201);
  });

  router.patch('/shares/:shareId', async (c) => {
    const body = await parseJsonBody(c, PatchShareRequestSchema);
    const share = shareService.updateShare(c.req.param('shareId'), body);
    return c.json({ share });
  });

  router.delete('/shares/:shareId', async (c) => {
    await shareService.deleteShare(c.req.param('shareId'));
    return c.body(null, 204);
  });

  router.get('/shares/:shareId/comments', (c) => {
    const query = parseQueryParams(c, ListShareCommentsQuerySchema);
    const comments = shareService.listComments(c.req.param('shareId'), query.status);
    const payload = { comments };
    const etag = `"${crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex').slice(0, 16)}"`;
    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return c.body(null, 304, { ETag: etag, 'Cache-Control': 'no-cache' });
    }
    return c.json(payload, 200, { ETag: etag, 'Cache-Control': 'no-cache' });
  });

  router.post('/shares/:shareId/comments/mark-read', async (c) => {
    const body = await parseOptionalJsonBody(c, MarkShareCommentsReadRequestSchema);
    const result = shareService.markCommentsRead(c.req.param('shareId'), body.commentIds);
    return c.json(result);
  });

  router.patch('/share-comments/:commentId', async (c) => {
    const body = await parseJsonBody(c, PatchShareCommentRequestSchema);
    const result = shareService.updateCommentStatus(c.req.param('commentId'), body.status);
    return c.json(result);
  });

  router.delete('/share-comments/:commentId', async (c) => {
    await shareService.deleteComment(c.req.param('commentId'));
    return c.body(null, 204);
  });

  router.get('/share-comments/:commentId/snapshot', async (c) => {
    const row = shareService.getCommentSnapshot(c.req.param('commentId'));
    if (!row?.snapshotPath) {
      throw new AppError(404, 'NOT_FOUND', 'Comment snapshot not found');
    }
    return serveFileWithRange(c, {
      filePath: row.snapshotPath,
      mimeType: 'image/jpeg',
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
  });

  return router;
}
