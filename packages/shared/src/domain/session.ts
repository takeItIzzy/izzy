import { z } from 'zod';
import { QuoteReferenceSchema, TurnAnnotationRefSchema } from './annotation';
import { WebAnnotationGroupRefSchema } from './webAnnotation';
import { MessageOriginSchema } from './origin';
import { ProviderIdSchema, ThinkingLevelSchema } from './provider';
import { TaskRefTurnItemSchema } from './task';
import { UserInputTurnItemSchema } from './userInput';
import { WorkflowRunRefTurnItemSchema } from './workflow';

export const SessionKindSchema = z.enum(['primary', 'side', 'workflow_node']);
export type SessionKind = z.infer<typeof SessionKindSchema>;

export const SessionStatusSchema = z.enum(['idle', 'running', 'error']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const TurnStatusSchema = z.enum(['running', 'completed', 'interrupted', 'failed']);
export type TurnStatus = z.infer<typeof TurnStatusSchema>;

export const AttachmentKindSchema = z.enum(['image', 'file']);
export type AttachmentKind = z.infer<typeof AttachmentKindSchema>;

export const SessionSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  kind: SessionKindSchema,
  title: z.string().trim().min(1),
  provider: ProviderIdSchema,
  providerLocked: z.boolean(),
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
  providerSessionId: z.string().optional(),
  parentSessionId: z.string().optional(),
  forkFromTurnId: z.string().optional(),
  anchorId: z.string().optional(),
  workflowNodeRunId: z.string().optional(),
  status: SessionStatusSchema,
  turnCount: z.number().int().nonnegative(),
  lastCompletedTurnSeq: z.number().int().nonnegative().optional(),
  lastReadTurnSeq: z.number().int().nonnegative().optional(),
  openedAt: z.number().int().nonnegative(),
  closedAt: z.number().int().nonnegative().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type Session = z.infer<typeof SessionSchema>;

export const FileAttachmentSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  kind: AttachmentKindSchema,
  name: z.string().trim().min(1),
  mimeType: z.string().trim().min(1),
  sizeBytes: z.number().int().nonnegative(),
  localPath: z.string().trim().min(1),
  assetUrl: z.string().trim().min(1),
});
export type FileAttachment = z.infer<typeof FileAttachmentSchema>;

export const TurnUserMessageSchema = z.object({
  text: z.string(),
  attachments: z.array(FileAttachmentSchema),
  annotations: z.array(TurnAnnotationRefSchema).optional(),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).optional(),
  quotes: z.array(QuoteReferenceSchema).optional(),
  originSessionId: z.string().trim().min(1).optional(),
  origin: MessageOriginSchema.optional(),
});
export type TurnUserMessage = z.infer<typeof TurnUserMessageSchema>;

export const ToolCallPayloadSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  summary: z.string(),
  argsPreview: z.string().optional(),
  outputPreview: z.string().optional(),
  status: z.enum(['running', 'done', 'error']),
  durationMs: z.number().int().nonnegative().optional(),
});
export type ToolCallPayload = z.infer<typeof ToolCallPayloadSchema>;

export const SessionRefTurnItemSchema = z.object({
  id: z.string().trim().min(1),
  seq: z.number().int().nonnegative(),
  type: z.literal('session_ref'),
  sessionId: z.string().trim().min(1),
});
export type SessionRefTurnItem = z.infer<typeof SessionRefTurnItemSchema>;

export const TurnItemSchema = z.discriminatedUnion('type', [
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('reasoning'),
    text: z.string(),
    durationMs: z.number().int().nonnegative().optional(),
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('tool_call'),
    tool: ToolCallPayloadSchema,
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('assistant_text'),
    text: z.string(),
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('artifact_ref'),
    artifactId: z.string().trim().min(1),
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('error'),
    code: z.string().optional(),
    message: z.string(),
  }),
  z.object({
    id: z.string().trim().min(1),
    seq: z.number().int().nonnegative(),
    type: z.literal('user_steer'),
    text: z.string(),
    attachments: z.array(FileAttachmentSchema),
    annotations: z.array(TurnAnnotationRefSchema).optional(),
    webAnnotations: z.array(WebAnnotationGroupRefSchema).optional(),
  }),
  UserInputTurnItemSchema,
  TaskRefTurnItemSchema,
  WorkflowRunRefTurnItemSchema,
  SessionRefTurnItemSchema,
]);
export type TurnItem = z.infer<typeof TurnItemSchema>;

export const TurnCollapsedTraceSummarySchema = z.object({
  stepCount: z.number().int().nonnegative(),
  toolCallCount: z.number().int().nonnegative(),
  reasoningCount: z.number().int().nonnegative(),
  userInputCount: z.number().int().nonnegative(),
  intermediateAssistantCount: z.number().int().nonnegative(),
  hasError: z.boolean(),
  onlyTrace: z.boolean(),
});
export type TurnCollapsedTraceSummary = z.infer<typeof TurnCollapsedTraceSummarySchema>;

export const TurnSchema = z.object({
  id: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  seq: z.number().int().positive(),
  userText: z.string(),
  userAttachments: z.array(FileAttachmentSchema),
  userMessages: z.array(TurnUserMessageSchema).optional(),
  userAnnotations: z.array(TurnAnnotationRefSchema).optional(),
  userWebAnnotations: z.array(WebAnnotationGroupRefSchema).optional(),
  userQuotes: z.array(QuoteReferenceSchema).optional(),
  originSessionId: z.string().trim().min(1).optional(),
  origin: MessageOriginSchema.optional(),
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
  status: TurnStatusSchema,
  gitHeadAfter: z.string().optional(),
  items: z.array(TurnItemSchema),
  collapsedTrace: TurnCollapsedTraceSummarySchema.optional(),
  createdAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().optional(),
});
export type Turn = z.infer<typeof TurnSchema>;

export const QueuedMessageSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string(),
  attachments: z.array(FileAttachmentSchema),
  annotations: z.array(TurnAnnotationRefSchema).optional(),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).optional(),
  originSessionId: z.string().trim().min(1).optional(),
  origin: MessageOriginSchema.optional(),
  createdAt: z.number().int().nonnegative(),
});
export type QueuedMessage = z.infer<typeof QueuedMessageSchema>;

export const QueueBatchSchema = z.object({
  id: z.string().trim().min(1),
  messages: z.array(QueuedMessageSchema).min(1),
});
export type QueueBatch = z.infer<typeof QueueBatchSchema>;

export const SessionQueueStateSchema = z.object({
  batches: z.array(QueueBatchSchema),
  paused: z.boolean(),
});
export type SessionQueueState = z.infer<typeof SessionQueueStateSchema>;

export const DailySessionActivityPointSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sessionCount: z.number().int().nonnegative(),
});
export type DailySessionActivityPoint = z.infer<typeof DailySessionActivityPointSchema>;

export const RecentSessionActivitySchema = z.object({
  days: z.array(DailySessionActivityPointSchema).min(1).max(31),
  todaySessionIds: z.array(z.string().trim().min(1)),
});
export type RecentSessionActivity = z.infer<typeof RecentSessionActivitySchema>;
