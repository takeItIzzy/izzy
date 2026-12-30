import { CreateDirectoryRequestSchema, PatchDirectoryRequestSchema } from '@izzy/shared';
import { Hono } from 'hono';
import type { DirectoryService } from '../../services/directoryService';
import { parseJsonBody } from '../validation';

export function createDirectoryRoutes(directoryService: DirectoryService): Hono {
  const router = new Hono();

  router.post('/directories', async (c) => {
    const input = await parseJsonBody(c, CreateDirectoryRequestSchema);
    const directory = await directoryService.addDirectory(input.path);
    return c.json({ directory }, 201);
  });

  router.patch('/directories/:id', async (c) => {
    const id = c.req.param('id');
    const input = await parseJsonBody(c, PatchDirectoryRequestSchema);
    if (input.collapsed !== undefined) {
      const directory = directoryService.setCollapsed(id, input.collapsed);
      return c.json({ directory });
    }
    const existing = directoryService.listAll().find((d) => d.id === id);
    if (!existing) {
      return c.json({ error: { code: 'NOT_FOUND', message: `Directory not found: ${id}` } }, 404);
    }
    return c.json({ directory: existing });
  });

  router.delete('/directories/:id', (c) => {
    directoryService.removeDirectory(c.req.param('id'));
    return c.body(null, 204);
  });

  return router;
}
