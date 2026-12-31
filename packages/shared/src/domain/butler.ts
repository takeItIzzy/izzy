import { z } from 'zod';
import { ArtifactKindSchema } from './artifact';
import { ProviderIdSchema, ThinkingLevelSchema } from './provider';

export const ButlerEntityKindSchema = z.enum([
  'workspace',
  'session',
  'task',
  'workflow_template',
  'workflow_run',
  'artifact',
]);
export type ButlerEntityKind = z.infer<typeof ButlerEntityKindSchema>;

export const ButlerEntityRefSchema = z.object({
  kind: ButlerEntityKindSchema,
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  subtitle: z.string(),
  workspaceId: z.string().trim().min(1).optional(),
  /** Only populated when kind === 'artifact', used for virtual list height estimates and deleted fallback icon. */
  artifactKind: ArtifactKindSchema.optional(),
});
export type ButlerEntityRef = z.infer<typeof ButlerEntityRefSchema>;

export const ButlerWatchModeSchema = z.enum(['notify', 'delegate']);
export type ButlerWatchMode = z.infer<typeof ButlerWatchModeSchema>;

export const ButlerWatchTargetKindSchema = z.enum(['session', 'workflow_run']);
export type ButlerWatchTargetKind = z.infer<typeof ButlerWatchTargetKindSchema>;

export const ButlerActivityStepStatusSchema = z.enum(['running', 'done', 'error']);
export type ButlerActivityStepStatus = z.infer<typeof ButlerActivityStepStatusSchema>;

export const ButlerActivityStepSchema = z.object({
  id: z.string().trim().min(1),
  toolName: z.string().trim().min(1),
  label: z.string().trim().min(1),
  status: ButlerActivityStepStatusSchema,
  startedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().optional(),
});
export type ButlerActivityStep = z.infer<typeof ButlerActivityStepSchema>;

export const ButlerConfirmationStatusSchema = z.enum([
  'pending',
  'confirmed',
  'dismissed',
  'failed',
]);
export type ButlerConfirmationStatus = z.infer<typeof ButlerConfirmationStatusSchema>;

/** Unified proposed action specification validated against BUTLER_ACTION_REGISTRY (plus 'continue_turn'). */
export const ButlerProposedActionSpecSchema = z.object({
  action: z.string().trim().min(1),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type ButlerProposedActionSpec = z.infer<typeof ButlerProposedActionSpecSchema>;

export const ButlerConfirmationSchema = z.object({
  id: z.string().trim().min(1),
  entryId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(1000),
  confirmLabel: z.string().trim().min(1).max(32),
  cancelLabel: z.string().trim().min(1).max(32),
  status: ButlerConfirmationStatusSchema,
  resolvedNote: z.string().optional(),
  createdAt: z.number().int().nonnegative(),
  resolvedAt: z.number().int().nonnegative().optional(),
});
export type ButlerConfirmation = z.infer<typeof ButlerConfirmationSchema>;

export const ButlerBubbleSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string(),
});
export type ButlerBubble = z.infer<typeof ButlerBubbleSchema>;

export const ButlerEntryStatusSchema = z.enum(['running', 'completed', 'interrupted', 'failed']);
export type ButlerEntryStatus = z.infer<typeof ButlerEntryStatusSchema>;

export const ButlerEntrySchema = z.discriminatedUnion('role', [
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().positive(),
    role: z.literal('user'),
    text: z.string(),
    createdAt: z.number().int().nonnegative(),
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().positive(),
    role: z.literal('assistant'),
    segmentId: z.string().trim().min(1),
    provider: ProviderIdSchema,
    modelId: z.string().trim().min(1),
    thinkingLevel: ThinkingLevelSchema,
    status: ButlerEntryStatusSchema,
    bubbles: z.array(ButlerBubbleSchema),
    steps: z.array(ButlerActivityStepSchema),
    entityRefs: z.array(ButlerEntityRefSchema),
    confirmations: z.array(ButlerConfirmationSchema),
    liveStatus: z.string().optional(),
    errorMessage: z.string().optional(),
    createdAt: z.number().int().nonnegative(),
    completedAt: z.number().int().nonnegative().optional(),
  }),
]);
export type ButlerEntry = z.infer<typeof ButlerEntrySchema>;

export const ButlerMemorySourceSchema = z.enum(['user', 'butler']);
export type ButlerMemorySource = z.infer<typeof ButlerMemorySourceSchema>;

export const ButlerMemorySchema = z.object({
  id: z.string().trim().min(1),
  content: z.string().trim().min(1).max(500),
  source: ButlerMemorySourceSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ButlerMemory = z.infer<typeof ButlerMemorySchema>;

export const ButlerModelConfigSchema = z.object({
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
});
export type ButlerModelConfig = z.infer<typeof ButlerModelConfigSchema>;

export const ButlerStateSnapshotSchema = z.object({
  config: ButlerModelConfigSchema,
  dispatchModel: ButlerModelConfigSchema.nullable().optional(),
  isRunning: z.boolean(),
  activeEntryId: z.string().trim().min(1).nullable(),
  pendingConfirmationCount: z.number().int().nonnegative(),
  memoryCount: z.number().int().nonnegative(),
  latestSeq: z.number().int().nonnegative(),
  latestNotifiableSeq: z.number().int().nonnegative().optional(),
  lastReadEntrySeq: z.number().int().nonnegative().optional(),
});
export type ButlerStateSnapshot = z.infer<typeof ButlerStateSnapshotSchema>;
