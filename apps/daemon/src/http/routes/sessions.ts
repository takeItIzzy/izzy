import {
  CloseSessionRequestSchema,
  DirectSendQueuedMessageRequestSchema,
  EnqueueMessageRequestSchema,
  ListTurnsQuerySchema,
  PatchSessionModelRequestSchema,
  PatchSessionRequestSchema,
  ReplaceQueueRequestSchema,
  ResolveUserInputRequestSchema,
  ResumeSessionRequestSchema,
  SendTurnRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { SessionService } from '../../services/sessionService';
import type { SessionOrchestrator } from '../../sessions/sessionOrchestrator';
import { appendServerTiming } from '../serverTiming';
import { parseJsonBody, parseOptionalJsonBody, parseQueryParams } from '../validation';

export function createSessionRoutes(
  sessionService: SessionService,
  orchestrator: SessionOrchestrator,
): Hono {
  const router = new Hono();

  router.get('/sessions/:id/turns', (c) => {
    const dbStart = performance.now();
    const sessionId = c.req.param('id');
    const query = parseQueryParams(c, ListTurnsQuerySchema);
    const { etag } = sessionService.computeTurnsEtag(
      sessionId,
      query.beforeSeq,
      query.limit,
      query.mode,
    );
    const ifNoneMatch = c.req.header('if-none-match');
    if (etag && ifNoneMatch && ifNoneMatch === etag) {
      const headers = new Headers({ ETag: etag, 'Cache-Control': 'no-cache' });
      appendServerTiming(headers, 'db', performance.now() - dbStart);
      return c.body(null, 304, Object.fromEntries(headers.entries()));
    }
    const result = sessionService.listTurns(sessionId, query.beforeSeq, query.limit, query.mode);
    const headers = new Headers({ 'Cache-Control': 'no-cache' });
    if (etag) headers.set('ETag', etag);
    appendServerTiming(headers, 'db', performance.now() - dbStart);
    return c.json(result, 200, Object.fromEntries(headers.entries()));
  });

  router.get('/turns/:turnId/items', (c) => {
    const dbStart = performance.now();
    const result = sessionService.getTurnItems(c.req.param('turnId'));
    const headers = new Headers({
      'Cache-Control':
        result.status !== 'running' ? 'private, max-age=31536000, immutable' : 'no-cache',
    });
    appendServerTiming(headers, 'db', performance.now() - dbStart);
    return c.json({ turnId: result.turnId, items: result.items }, 200, Object.fromEntries(headers.entries()));
  });

  router.patch('/sessions/:id', async (c) => {
    const input = await parseJsonBody(c, PatchSessionRequestSchema);
    const session = sessionService.renameSession(c.req.param('id'), input.title);
    return c.json({ session });
  });

  router.post('/sessions/:id/close', async (c) => {
    const input = await parseOptionalJsonBody(c, CloseSessionRequestSchema);
    const result = sessionService.closeSessions(c.req.param('id'), input.scope ?? 'single');
    return c.json(result);
  });

  router.post('/sessions/:id/reopen', (c) => {
    const result = sessionService.reopenSession(c.req.param('id'));
    return c.json(result);
  });

  router.patch('/sessions/:id/model', async (c) => {
    const input = await parseJsonBody(c, PatchSessionModelRequestSchema);
    const session = sessionService.updateModel(c.req.param('id'), input);
    return c.json({ session });
  });

  router.post('/sessions/:id/turns', async (c) => {
    const input = await parseJsonBody(c, SendTurnRequestSchema);
    const result = await orchestrator.sendTurn(c.req.param('id'), input);
    return c.json(result, 202);
  });

  router.post('/sessions/:id/resume', async (c) => {
    const input = await parseOptionalJsonBody(c, ResumeSessionRequestSchema);
    const result = await orchestrator.resumeSession(c.req.param('id'), input);
    return c.json(result, 202);
  });

  router.post('/sessions/:id/interrupt', async (c) => {
    await orchestrator.interruptSession(c.req.param('id'));
    return c.json({ ok: true as const });
  });

  router.post('/sessions/:id/user-input', async (c) => {
    const input = await parseJsonBody(c, ResolveUserInputRequestSchema);
    const result = await orchestrator.resolveUserInput(c.req.param('id'), input);
    return c.json(result);
  });

  router.post('/sessions/:id/queue', async (c) => {
    const input = await parseJsonBody(c, EnqueueMessageRequestSchema);
    const result = await orchestrator.enqueueMessage(c.req.param('id'), input);
    return c.json(result, 201);
  });

  router.put('/sessions/:id/queue', async (c) => {
    const input = await parseJsonBody(c, ReplaceQueueRequestSchema);
    const result = orchestrator.replaceQueue(c.req.param('id'), input);
    return c.json(result);
  });

  router.post('/sessions/:id/queue/resume', async (c) => {
    const result = await orchestrator.resumeQueue(c.req.param('id'));
    return c.json(result);
  });

  router.post('/sessions/:id/queue/direct-send', async (c) => {
    const input = await parseJsonBody(c, DirectSendQueuedMessageRequestSchema);
    const result = await orchestrator.directSendQueuedMessage(c.req.param('id'), input);
    return c.json(result, 202);
  });

  return router;
}
