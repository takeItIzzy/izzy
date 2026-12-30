import { z } from 'zod';

/** Observable backend workspace provisioning stages streamed over WS. */
export const WorkspaceSetupStageSchema = z.enum([
  'lru_evict',
  'worktree_create',
  'scratch_dir',
  'session_connect',
]);
export type WorkspaceSetupStage = z.infer<typeof WorkspaceSetupStageSchema>;

export const WorkspaceSetupStageStatusSchema = z.enum(['running', 'done', 'error']);
export type WorkspaceSetupStageStatus = z.infer<typeof WorkspaceSetupStageStatusSchema>;
