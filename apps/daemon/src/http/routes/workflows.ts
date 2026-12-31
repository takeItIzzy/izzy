import {
  AdoptWorkflowSessionRequestSchema,
  AdvanceWorkflowRunRequestSchema,
  CreateWorkflowRunRequestSchema,
  CreateWorkflowTemplateRequestSchema,
  PatchWorkflowRunGraphRequestSchema,
  PatchWorkflowRunRequestSchema,
  PatchWorkflowRunTabRequestSchema,
  PatchWorkflowTemplateRequestSchema,
  ResolveWorkflowLimitRequestSchema,
  SaveWorkflowRunAsTemplateRequestSchema,
  StartWorkflowRunRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { WorkflowRunService } from '../../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../../workflows/workflowTemplateService';
import { parseJsonBody, parseOptionalJsonBody } from '../validation';

export function createWorkflowRoutes(
  templateService: WorkflowTemplateService,
  runService: WorkflowRunService,
): Hono {
  const router = new Hono();

  router.get('/workflows', (c) => {
    return c.json({ templates: templateService.listTemplates() });
  });

  router.get('/workflows/:id', (c) => {
    return c.json({ template: templateService.getTemplateOrThrow(c.req.param('id')) });
  });

  router.post('/workflows', async (c) => {
    const input = await parseJsonBody(c, CreateWorkflowTemplateRequestSchema);
    const template = templateService.createTemplate(input);
    return c.json({ template }, 201);
  });

  router.patch('/workflows/:id', async (c) => {
    const input = await parseJsonBody(c, PatchWorkflowTemplateRequestSchema);
    const template = templateService.updateTemplate(c.req.param('id'), input);
    return c.json({ template });
  });

  router.post('/workflows/:id/duplicate', (c) => {
    const template = templateService.duplicateTemplate(c.req.param('id'));
    return c.json({ template }, 201);
  });

  router.delete('/workflows/:id', (c) => {
    templateService.deleteTemplate(c.req.param('id'));
    return c.body(null, 204);
  });

  router.get('/workflow-runs', (c) => {
    const workspaceId = c.req.query('workspaceId');
    return c.json({ runs: runService.listRuns(workspaceId || undefined) });
  });

  router.post('/workflow-runs/adopt', async (c) => {
    const input = await parseJsonBody(c, AdoptWorkflowSessionRequestSchema);
    return c.json(await runService.adoptSessionIntoWorkflow(input), 201);
  });

  router.get('/workflow-runs/:id', (c) => {
    return c.json({ run: runService.getRunOrThrow(c.req.param('id')) });
  });

  router.post('/workflow-runs', async (c) => {
    const input = await parseJsonBody(c, CreateWorkflowRunRequestSchema);
    const result = await runService.createRun(input);
    return c.json(result, 201);
  });

  router.post('/workflow-runs/:id/pause', async (c) => {
    const result = await runService.pauseRunTree(c.req.param('id'));
    return c.json(result);
  });

  router.post('/workflow-runs/:id/resume', async (c) => {
    const result = await runService.resumeRunTree(c.req.param('id'));
    return c.json(result);
  });

  router.post('/workflow-runs/:id/terminate', async (c) => {
    const result = await runService.terminateRunTree(c.req.param('id'));
    return c.json(result);
  });

  router.patch('/workflow-runs/:id/graph', async (c) => {
    const input = await parseJsonBody(c, PatchWorkflowRunGraphRequestSchema);
    const run = runService.patchRunGraph(c.req.param('id'), input.graph);
    return c.json({ run });
  });

  router.post('/workflow-runs/:id/advance', async (c) => {
    const input = await parseJsonBody(c, AdvanceWorkflowRunRequestSchema);
    const run = await runService.advanceRunManually(c.req.param('id'), input);
    return c.json({ run });
  });

  router.post('/workflow-runs/:id/resolve-limit', async (c) => {
    const input = await parseJsonBody(c, ResolveWorkflowLimitRequestSchema);
    const result = await runService.resolveLimitTree(c.req.param('id'), input);
    return c.json(result);
  });

  router.post('/workflow-runs/:id/start', async (c) => {
    const input = await parseOptionalJsonBody(c, StartWorkflowRunRequestSchema);
    return c.json(await runService.startDraftRun(c.req.param('id'), input));
  });

  router.post('/workflow-runs/:id/save-template', async (c) => {
    const input = await parseOptionalJsonBody(c, SaveWorkflowRunAsTemplateRequestSchema);
    return c.json(runService.saveRunAsTemplate(c.req.param('id'), input), 201);
  });

  router.patch('/workflow-runs/:id', async (c) => {
    const input = await parseJsonBody(c, PatchWorkflowRunRequestSchema);
    const run = runService.renameRun(c.req.param('id'), input.name);
    return c.json({ run });
  });

  router.patch('/workflow-runs/:id/tab', async (c) => {
    const input = await parseJsonBody(c, PatchWorkflowRunTabRequestSchema);
    const run = runService.patchTabOpen(c.req.param('id'), input.open);
    return c.json({ run });
  });

  return router;
}
