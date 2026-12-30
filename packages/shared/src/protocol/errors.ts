import { z } from 'zod';
import { DirtyFileEntrySchema } from '../domain/workspace';

export const ApiErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'DIRECTORY_HAS_ACTIVE_WORKSPACES',
  'WORKSPACE_ARCHIVED',
  'WORKSPACE_DRAFT_LOCKED',
  'WORKSPACE_SETUP_CANCELLED',
  'WORKSPACE_SETUP_COMMITTED',
  'SESSION_ALREADY_RUNNING',
  'PROVIDER_LOCKED',
  'PROVIDER_UNAVAILABLE',
  'WORKTREE_ARCHIVE_DIRTY',
  'WORKTREE_LRU_DIRTY_BLOCKED',
  'GIT_OPERATION_FAILED',
  'ANNOTATION_NOT_EDITABLE',
  'EMPTY_MESSAGE',
  'SIDE_SESSION_NOT_ALLOWED',
  'USER_INPUT_NOT_PENDING',
  'USER_INPUT_INVALID',
  'WORKFLOW_GRAPH_INVALID',
  'WORKFLOW_NODE_IMMUTABLE',
  'WORKFLOW_INVALID_STATE',
  'WORKFLOW_TEMPLATE_CYCLE',
  'WORKFLOW_MAX_DEPTH_EXCEEDED',
  'WORKFLOW_TEMPLATE_IN_USE',
  'WORKFLOW_EXIT_IN_USE',
  'WORKFLOW_SUBFLOW_ALREADY_ACTIVE',
  'FORBIDDEN',
  'PAIRING_CODE_INVALID',
  'PAIRING_RATE_LIMITED',
  'BUTLER_ALREADY_RUNNING',
  'BUTLER_CONFIRMATION_RESOLVED',
  'BUTLER_MEMORY_LIMIT',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const DirtyArchiveConflictDetailsSchema = z.object({
  workspaceId: z.string().trim().min(1),
  dirtyFiles: z.array(DirtyFileEntrySchema),
  unreferencedCommits: z.number().int().nonnegative(),
});
export type DirtyArchiveConflictDetails = z.infer<typeof DirtyArchiveConflictDetailsSchema>;

export const DirtyLruCandidateSchema = z.object({
  workspaceId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  lastUsedAt: z.number().int().nonnegative(),
  dirtyFiles: z.array(DirtyFileEntrySchema),
  unreferencedCommits: z.number().int().nonnegative(),
});
export type DirtyLruCandidate = z.infer<typeof DirtyLruCandidateSchema>;

export const DirtyLruConflictDetailsSchema = z.object({
  maxWorktrees: z.number().int().positive(),
  dirtyCandidates: z.array(DirtyLruCandidateSchema),
});
export type DirtyLruConflictDetails = z.infer<typeof DirtyLruConflictDetailsSchema>;

export const WorkflowReferenceConflictDetailsSchema = z.object({
  referencedBy: z.array(
    z.object({
      id: z.string().trim().min(1),
      name: z.string().trim().min(1),
    }),
  ),
});
export type WorkflowReferenceConflictDetails = z.infer<
  typeof WorkflowReferenceConflictDetailsSchema
>;

export const ApiErrorResponseSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse<TDetails = unknown> = {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    readonly details?: TDetails;
  };
};
