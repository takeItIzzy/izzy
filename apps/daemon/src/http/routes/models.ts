import { RefreshModelsRequestSchema } from '@izzy/shared';
import { Hono } from 'hono';
import type { ModelCatalogService } from '../../services/modelCatalogService';
import { parseJsonBody } from '../validation';

export function createModelRoutes(modelCatalogService: ModelCatalogService): Hono {
  const router = new Hono();

  router.post('/models/refresh', async (c) => {
    const rawText = await c.req.text();
    const provider = rawText.trim()
      ? (await parseJsonBody(c, RefreshModelsRequestSchema)).provider
      : undefined;
    const result = await modelCatalogService.refreshAll(provider);
    return c.json(result);
  });

  return router;
}
