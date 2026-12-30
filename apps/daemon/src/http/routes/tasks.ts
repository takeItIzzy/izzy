import {
  CreateTaskRequestSchema,
  LinkTaskWorkspaceRequestSchema,
  ListTasksQuerySchema,
  MoveTaskRequestSchema,
  PatchTaskRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { TaskService } from '../../services/taskService';
import { parseJsonBody, parseOptionalJsonBody, parseQueryParams } from '../validation';

export function createTaskRoutes(taskService: TaskService): Hono {
  const router = new Hono();

  router.get('/tasks', (c) => {
    const query = parseQueryParams(c, ListTasksQuerySchema);
    const tasks = taskService.listTasks(query);
    return c.json({ tasks });
  });

  router.post('/tasks', async (c) => {
    const input = await parseOptionalJsonBody(c, CreateTaskRequestSchema);
    const task = taskService.createTask(input);
    return c.json({ task }, 201);
  });

  router.post('/tasks/archive-completed', (c) => {
    const tasks = taskService.archiveCompletedTasks();
    return c.json({ tasks });
  });

  router.patch('/tasks/:id', async (c) => {
    const input = await parseJsonBody(c, PatchTaskRequestSchema);
    const task = taskService.updateTask(c.req.param('id'), input);
    return c.json({ task });
  });

  router.post('/tasks/:id/move', async (c) => {
    const input = await parseJsonBody(c, MoveTaskRequestSchema);
    const result = taskService.moveTask(c.req.param('id'), input.status, input.targetIndex);
    return c.json(result);
  });

  router.post('/tasks/:id/archive', (c) => {
    const task = taskService.archiveTask(c.req.param('id'));
    return c.json({ task });
  });

  router.post('/tasks/:id/unarchive', (c) => {
    const task = taskService.unarchiveTask(c.req.param('id'));
    return c.json({ task });
  });

  router.delete('/tasks/:id', (c) => {
    taskService.deleteTask(c.req.param('id'));
    return c.body(null, 204);
  });

  router.post('/tasks/:id/workspaces', async (c) => {
    const input = await parseJsonBody(c, LinkTaskWorkspaceRequestSchema);
    const task = taskService.linkWorkspace(c.req.param('id'), input.workspaceId);
    return c.json({ task });
  });

  router.delete('/tasks/:id/workspaces/:workspaceId', (c) => {
    const task = taskService.unlinkWorkspace(c.req.param('id'), c.req.param('workspaceId'));
    return c.json({ task });
  });

  return router;
}
