import {
  CreateAnnotationRequestSchema,
  PatchAnnotationRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { AnnotationService } from '../../services/annotationService';
import { parseJsonBody } from '../validation';

export function createAnnotationRoutes(annotationService: AnnotationService): Hono {
  const router = new Hono();

  router.get('/sessions/:id/annotations', (c) => {
    const result = annotationService.listBySession(c.req.param('id'));
    return c.json(result);
  });

  router.post('/sessions/:id/annotations', async (c) => {
    const input = await parseJsonBody(c, CreateAnnotationRequestSchema);
    const result = annotationService.create(c.req.param('id'), input);
    return c.json(result, 201);
  });

  router.delete('/sessions/:id/annotations/pending', (c) => {
    const result = annotationService.clearPending(c.req.param('id'));
    return c.json(result);
  });

  router.patch('/annotations/:id', async (c) => {
    const input = await parseJsonBody(c, PatchAnnotationRequestSchema);
    const result = annotationService.updateComment(c.req.param('id'), input.comment);
    return c.json(result);
  });

  router.delete('/annotations/:id', (c) => {
    annotationService.deleteById(c.req.param('id'));
    return c.body(null, 204);
  });

  return router;
}
