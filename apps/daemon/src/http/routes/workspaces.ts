import {
  ActivateWorkspaceRequestSchema,
  ArchiveWorkspaceRequestSchema,
  CancelWorkspaceSetupRequestSchema,
  CreatePrimarySessionRequestSchema,
  CreateSideSessionRequestSchema,
  CreateWorkspaceRequestSchema,
  PatchWorkspaceRequestSchema,
  UnarchiveWorkspaceRequestSchema,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { WorkspaceService } from '../../services/workspaceService';
import type { WorkspaceSetupService } from '../../services/workspaceSetupService';
import type { SessionOrchestrator } from '../../sessions/sessionOrchestrator';
import type { WorktreeService } from '../../worktree/worktreeService';
import { parseJsonBody, parseOptionalJsonBody } from '../validation';

export function createWorkspaceRoutes(
  workspaceService: WorkspaceService,
  worktreeService: WorktreeService,
  orchestrator: SessionOrchestrator,
  workspaceSetupService: WorkspaceSetupService,
): Hono {
  const router = new Hono();

  router.post('/workspaces', async (c) => {
    const input = await parseJsonBody(c, CreateWorkspaceRequestSchema);
    const result = workspaceService.createDraftWorkspace(input);
    return c.json(result, 201);
  });

  router.patch('/workspaces/:id', async (c) => {
    const input = await parseJsonBody(c, PatchWorkspaceRequestSchema);
    const result = await workspaceService.patchWorkspace(c.req.param('id'), input);
    return c.json(result);
  });

  router.post('/workspaces/:id/activate', async (c) => {
    const input = await parseOptionalJsonBody(c, ActivateWorkspaceRequestSchema);
    const result = await worktreeService.activateWorkspace(
      c.req.param('id'),
      input.forceEvictWorkspaceId,
    );
    return c.json(result);
  });

  router.post('/workspaces/:id/archive', async (c) => {
    const input = await parseOptionalJsonBody(c, ArchiveWorkspaceRequestSchema);
    const result = await worktreeService.archiveWorkspace(
      c.req.param('id'),
      Boolean(input.forceDiscardDirty),
    );
    return c.json(result);
  });

  router.post('/workspaces/:id/unarchive', async (c) => {
    const input = await parseOptionalJsonBody(c, UnarchiveWorkspaceRequestSchema);
    const result = await worktreeService.unarchiveWorkspace(
      c.req.param('id'),
      input.forceEvictWorkspaceId,
    );
    return c.json(result);
  });

  router.post('/workspaces/:id/cancel-setup', async (c) => {
    const input = await parseOptionalJsonBody(c, CancelWorkspaceSetupRequestSchema);
    const result = await workspaceSetupService.cancelWorkspaceSetup(c.req.param('id'), input);
    return c.json(result);
  });

  router.get('/workspaces/:id/diff-stat', async (c) => {
    const result = await worktreeService.getWorkspaceDiffStat(c.req.param('id'));
    return c.json(result);
  });

  router.post('/workspaces/:id/sessions', async (c) => {
    const input = await parseJsonBody(c, CreatePrimarySessionRequestSchema);
    const result = await orchestrator.createAndSendPrimarySession(c.req.param('id'), input);
    return c.json(result, 202);
  });

  router.post('/workspaces/:id/side-sessions', async (c) => {
    const input = await parseJsonBody(c, CreateSideSessionRequestSchema);
    const result = await orchestrator.createAndSendSideSession(c.req.param('id'), input);
    return c.json(result, 202);
  });

  return router;
}
