import { z } from 'zod';
import { ProviderIdSchema, ThinkingLevelSchema } from '../domain/provider';
import { SessionSchema } from '../domain/session';
import { WebAnnotationGroupRefSchema } from '../domain/webAnnotation';
import { WorkspaceSchema } from '../domain/workspace';

export const CreatePrimarySessionRequestSchema = z.object({
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
  text: z.string(),
  attachmentIds: z.array(z.string().trim().min(1)).default([]),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).max(100).optional(),
  shareCommentIds: z.array(z.string().trim().min(1)).max(100).optional(),
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type CreatePrimarySessionRequest = z.infer<typeof CreatePrimarySessionRequestSchema>;

export const PatchSessionRequestSchema = z.object({
  title: z.string().trim().min(1).max(120),
});
export type PatchSessionRequest = z.infer<typeof PatchSessionRequestSchema>;

export const PatchSessionResponseSchema = z.object({
  session: SessionSchema,
});
export type PatchSessionResponse = z.infer<typeof PatchSessionResponseSchema>;

export type TabCloseScope = 'single' | 'others' | 'right';

export const CloseSessionScopeSchema = z.enum(['single', 'others', 'right', 'all']);
export type CloseSessionScope = z.infer<typeof CloseSessionScopeSchema>;

export const CloseSessionRequestSchema = z.object({
  scope: CloseSessionScopeSchema.default('single'),
});
export type CloseSessionRequest = z.infer<typeof CloseSessionRequestSchema>;

export const CloseSessionResponseSchema = z.object({
  workspace: WorkspaceSchema,
  closedSessions: z.array(SessionSchema),
});
export type CloseSessionResponse = z.infer<typeof CloseSessionResponseSchema>;

export const ReopenSessionResponseSchema = z.object({
  workspace: WorkspaceSchema,
  session: SessionSchema,
});
export type ReopenSessionResponse = z.infer<typeof ReopenSessionResponseSchema>;
