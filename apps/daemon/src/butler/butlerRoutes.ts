import {
  CreateButlerMemoryRequestSchema,
  GetButlerStateQuerySchema,
  ListButlerEntriesQuerySchema,
  PatchButlerDispatchModelRequestSchema,
  PatchButlerMemoryRequestSchema,
  PatchButlerModelRequestSchema,
  ResolveButlerConfirmationRequestSchema,
  SendButlerMessageRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import { AppError } from '../http/errors';
import { parseJsonBody } from '../http/validation';
import type { ButlerActionExecutor } from './butlerActionExecutor';
import type { ButlerMemoryService } from './butlerMemoryService';
import type { ButlerOrchestrator } from './butlerOrchestrator';

export function createButlerRoutes(deps: {
  readonly orchestrator: ButlerOrchestrator;
  readonly memoryService: ButlerMemoryService;
  readonly actionExecutor: ButlerActionExecutor;
}): Hono {
  const router = new Hono();

  router.get('/butler/state', (c) => {
    const parsed = GetButlerStateQuerySchema.safeParse({
      limit: c.req.query('limit'),
    });
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    return c.json(deps.orchestrator.getBootstrapState(parsed.data.limit));
  });

  router.get('/butler/entries', (c) => {
    const parsed = ListButlerEntriesQuerySchema.safeParse({
      beforeSeq: c.req.query('beforeSeq'),
      limit: c.req.query('limit'),
    });
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query');
    }
    return c.json(deps.orchestrator.listEntries(parsed.data.beforeSeq, parsed.data.limit));
  });

  router.post('/butler/messages', async (c) => {
    const input = await parseJsonBody(c, SendButlerMessageRequestSchema);
    const result = await deps.orchestrator.sendMessage(input.text);
    return c.json(result, 201);
  });

  router.post('/butler/interrupt', async (c) => {
    await deps.orchestrator.interrupt();
    return c.json({ ok: true as const });
  });

  router.patch('/butler/model', async (c) => {
    const input = await parseJsonBody(c, PatchButlerModelRequestSchema);
    const config = deps.orchestrator.updateModel(input);
    return c.json({ config });
  });

  router.patch('/butler/dispatch-model', async (c) => {
    const input = await parseJsonBody(c, PatchButlerDispatchModelRequestSchema);
    const dispatchModel = deps.orchestrator.updateDispatchModel(input.dispatchModel);
    return c.json({ dispatchModel });
  });

  router.post('/butler/confirmations/:id/resolve', async (c) => {
    const input = await parseJsonBody(c, ResolveButlerConfirmationRequestSchema);
    const result = await deps.actionExecutor.resolveByButton(c.req.param('id'), input.decision);
    return c.json(result);
  });

  router.get('/butler/memories', (c) => {
    return c.json({ memories: deps.memoryService.list() });
  });

  router.post('/butler/memories', async (c) => {
    const input = await parseJsonBody(c, CreateButlerMemoryRequestSchema);
    const memory = deps.memoryService.add(input.content, 'user');
    return c.json({ memory }, 201);
  });

  router.patch('/butler/memories/:id', async (c) => {
    const input = await parseJsonBody(c, PatchButlerMemoryRequestSchema);
    const memory = deps.memoryService.update(c.req.param('id'), input.content);
    return c.json({ memory });
  });

  router.delete('/butler/memories/:id', (c) => {
    deps.memoryService.remove(c.req.param('id'));
    return c.body(null, 204);
  });

  return router;
}
