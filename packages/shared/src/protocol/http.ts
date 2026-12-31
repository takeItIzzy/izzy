import { z } from 'zod';
import {
  AnnotationSchema,
  QuoteReferenceSchema,
  TextQuoteAnchorSchema,
} from '../domain/annotation';
import { WebAnnotationGroupRefSchema } from '../domain/webAnnotation';
import { ShareDomainConfigSchema, ShareMetaSchema } from '../domain/share';
import { ArtifactCanvasLayoutSchema, ArtifactMetaSchema, TurnArtifactBindingSchema } from '../domain/artifact';
import { ButlerStateSnapshotSchema } from '../domain/butler';
import { PairedDeviceSchema } from '../domain/mobile';
import { MessageOriginSchema } from '../domain/origin';
import { ModelDescriptorSchema, ProviderHealthSchema, ProviderIdSchema, ThinkingLevelSchema } from '../domain/provider';
import {
  FileAttachmentSchema,
  QueueBatchSchema,
  RecentSessionActivitySchema,
  SessionQueueStateSchema,
  SessionSchema,
  TurnItemSchema,
  TurnSchema,
} from '../domain/session';
import { TaskSchema } from '../domain/task';
import { WorkflowRunSchema, WorkflowTemplateSchema } from '../domain/workflow';
import {
  PendingUserInputRequestSchema,
  UserInputAnswerSchema,
  UserInputResolutionStatusSchema,
} from '../domain/userInput';
import { WorkDirectorySchema, WorkspaceSchema } from '../domain/workspace';
import { AuthMeResponseSchema } from './httpMobile';
import { MediaCapabilitiesSchema } from './httpArtifacts';
import { SpeechCapabilitiesSchema } from './speech';

export const EvictedWorkspaceRefSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
});
export type EvictedWorkspaceRef = z.infer<typeof EvictedWorkspaceRefSchema>;

export const BootstrapResponseSchema = z.object({
  directories: z.array(WorkDirectorySchema),
  workspaces: z.array(WorkspaceSchema),
  sessions: z.array(SessionSchema),
  providers: z.array(ProviderHealthSchema),
  models: z.array(ModelDescriptorSchema),
  activeWorktreeCount: z.number().int().nonnegative(),
  maxWorktrees: z.number().int().positive(),
  queuesBySession: z.record(z.string(), SessionQueueStateSchema).optional(),
  pendingUserInputsBySession: z.record(z.string(), PendingUserInputRequestSchema).optional(),
  tasks: z.array(TaskSchema),
  workflowTemplates: z.array(WorkflowTemplateSchema),
  workflowRuns: z.array(WorkflowRunSchema),
  butlerSummary: ButlerStateSnapshotSchema.optional(),
  auth: AuthMeResponseSchema.optional(),
  artifacts: z.array(ArtifactMetaSchema).optional(),
  pairedDevices: z.array(PairedDeviceSchema).optional(),
  recentSessionActivity: RecentSessionActivitySchema.optional(),
  speechToText: SpeechCapabilitiesSchema.optional(),
  mediaCapabilities: MediaCapabilitiesSchema.optional(),
  shares: z.array(ShareMetaSchema).optional(),
  shareDomainConfig: ShareDomainConfigSchema.nullable().optional(),
});
export type BootstrapResponse = z.infer<typeof BootstrapResponseSchema>;

export const RefreshModelsRequestSchema = z.object({
  provider: ProviderIdSchema.optional(),
});
export type RefreshModelsRequest = z.infer<typeof RefreshModelsRequestSchema>;

export const RefreshModelsResponseSchema = z.object({
  providers: z.array(ProviderHealthSchema),
  models: z.array(ModelDescriptorSchema),
});
export type RefreshModelsResponse = z.infer<typeof RefreshModelsResponseSchema>;

export const CreateDirectoryRequestSchema = z.object({
  path: z.string().trim().min(1),
});
export type CreateDirectoryRequest = z.infer<typeof CreateDirectoryRequestSchema>;

export const CreateDirectoryResponseSchema = z.object({
  directory: WorkDirectorySchema,
});
export type CreateDirectoryResponse = z.infer<typeof CreateDirectoryResponseSchema>;

export const PatchDirectoryRequestSchema = z.object({
  collapsed: z.boolean().optional(),
});
export type PatchDirectoryRequest = z.infer<typeof PatchDirectoryRequestSchema>;

export const PatchDirectoryResponseSchema = z.object({
  directory: WorkDirectorySchema,
});
export type PatchDirectoryResponse = z.infer<typeof PatchDirectoryResponseSchema>;

export const CreateWorkspaceRequestSchema = z.object({
  directoryId: z.string().trim().min(1).nullable().optional(),
  provider: ProviderIdSchema.optional(),
  modelId: z.string().trim().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type CreateWorkspaceRequest = z.infer<typeof CreateWorkspaceRequestSchema>;

export const CreateWorkspaceResponseSchema = z.object({
  workspace: WorkspaceSchema,
  session: SessionSchema,
});
export type CreateWorkspaceResponse = z.infer<typeof CreateWorkspaceResponseSchema>;

export const ActivateWorkspaceRequestSchema = z.object({
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type ActivateWorkspaceRequest = z.infer<typeof ActivateWorkspaceRequestSchema>;

export const ActivateWorkspaceResponseSchema = z.object({
  workspace: WorkspaceSchema,
  evictedWorkspace: EvictedWorkspaceRefSchema.optional(),
  fallbackWarning: z.string().optional(),
});
export type ActivateWorkspaceResponse = z.infer<typeof ActivateWorkspaceResponseSchema>;

export const PatchWorkspaceTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('directory'), directoryId: z.string().trim().min(1) }),
  z.object({ kind: z.literal('path'), path: z.string().trim().min(1) }),
  z.object({ kind: z.literal('scratch') }),
]);
export type PatchWorkspaceTarget = z.infer<typeof PatchWorkspaceTargetSchema>;

export const PatchWorkspaceRequestSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  target: PatchWorkspaceTargetSchema.optional(),
  activeSessionId: z.string().trim().min(1).nullable().optional(),
});
export type PatchWorkspaceRequest = z.infer<typeof PatchWorkspaceRequestSchema>;

export const PatchWorkspaceResponseSchema = z.object({
  workspace: WorkspaceSchema,
  directory: WorkDirectorySchema.optional(),
});
export type PatchWorkspaceResponse = z.infer<typeof PatchWorkspaceResponseSchema>;

export const ArchiveWorkspaceRequestSchema = z.object({
  forceDiscardDirty: z.boolean().optional(),
});
export type ArchiveWorkspaceRequest = z.infer<typeof ArchiveWorkspaceRequestSchema>;

export const ArchiveWorkspaceResponseSchema = z.object({
  workspace: WorkspaceSchema,
});
export type ArchiveWorkspaceResponse = z.infer<typeof ArchiveWorkspaceResponseSchema>;

export const UnarchiveWorkspaceRequestSchema = z.object({
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type UnarchiveWorkspaceRequest = z.infer<typeof UnarchiveWorkspaceRequestSchema>;

export const UnarchiveWorkspaceResponseSchema = z.object({
  workspace: WorkspaceSchema,
  directory: WorkDirectorySchema.optional(),
  evictedWorkspace: EvictedWorkspaceRefSchema.optional(),
  fallbackWarning: z.string().optional(),
});
export type UnarchiveWorkspaceResponse = z.infer<typeof UnarchiveWorkspaceResponseSchema>;

export const CancelWorkspaceSetupRequestSchema = z.object({
  removeDirectoryId: z.string().trim().min(1).optional(),
});
export type CancelWorkspaceSetupRequest = z.infer<typeof CancelWorkspaceSetupRequestSchema>;

export const CancelWorkspaceSetupResponseSchema = z.object({
  cancelled: z.literal(true),
  workspaceId: z.string().trim().min(1),
  removedDirectoryId: z.string().trim().min(1).optional(),
});
export type CancelWorkspaceSetupResponse = z.infer<typeof CancelWorkspaceSetupResponseSchema>;

export const WorkspaceDiffStatResponseSchema = z.object({
  available: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export type WorkspaceDiffStatResponse = z.infer<typeof WorkspaceDiffStatResponseSchema>;

export const ListTurnsModeSchema = z.enum(['full', 'summary']);
export type ListTurnsMode = z.infer<typeof ListTurnsModeSchema>;

export const ListTurnsQuerySchema = z.object({
  beforeSeq: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  mode: ListTurnsModeSchema.default('full'),
});
export type ListTurnsQuery = z.infer<typeof ListTurnsQuerySchema>;

export const ListTurnsResponseSchema = z.object({
  turns: z.array(TurnSchema),
  hasMore: z.boolean(),
});
export type ListTurnsResponse = z.infer<typeof ListTurnsResponseSchema>;

export const GetTurnItemsResponseSchema = z.object({
  turnId: z.string().trim().min(1),
  items: z.array(TurnItemSchema),
});
export type GetTurnItemsResponse = z.infer<typeof GetTurnItemsResponseSchema>;

export const PatchSessionModelRequestSchema = z.object({
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
});
export type PatchSessionModelRequest = z.infer<typeof PatchSessionModelRequestSchema>;

export const PatchSessionModelResponseSchema = z.object({
  session: SessionSchema,
});
export type PatchSessionModelResponse = z.infer<typeof PatchSessionModelResponseSchema>;

export const SendTurnRequestSchema = z.object({
  text: z.string(),
  attachmentIds: z.array(z.string().trim().min(1)).default([]),
  annotationIds: z.array(z.string().trim().min(1)).optional(),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).max(100).optional(),
  shareCommentIds: z.array(z.string().trim().min(1)).max(100).optional(),
  quotes: z.array(QuoteReferenceSchema).optional(),
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type SendTurnRequest = z.infer<typeof SendTurnRequestSchema>;

export const SendTurnResponseSchema = z.object({
  turn: TurnSchema,
  workspace: WorkspaceSchema,
  session: SessionSchema,
  steered: z.boolean().optional(),
  evictedWorkspace: EvictedWorkspaceRefSchema.optional(),
  fallbackWarning: z.string().optional(),
});
export type SendTurnResponse = z.infer<typeof SendTurnResponseSchema>;

export const EnqueueMessageRequestSchema = z.object({
  text: z.string(),
  attachmentIds: z.array(z.string().trim().min(1)).default([]),
  annotationIds: z.array(z.string().trim().min(1)).optional(),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).max(100).optional(),
  shareCommentIds: z.array(z.string().trim().min(1)).max(100).optional(),
});
export type EnqueueMessageRequest = z.infer<typeof EnqueueMessageRequestSchema>;

export const QueueMessageInputSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string(),
  attachmentIds: z.array(z.string().trim().min(1)).default([]),
  annotationIds: z.array(z.string().trim().min(1)).optional(),
  webAnnotations: z.array(WebAnnotationGroupRefSchema).max(100).optional(),
  shareCommentIds: z.array(z.string().trim().min(1)).max(100).optional(),
  originSessionId: z.string().trim().min(1).optional(),
  origin: MessageOriginSchema.optional(),
  createdAt: z.number().int().nonnegative(),
});
export type QueueMessageInput = z.infer<typeof QueueMessageInputSchema>;

export const QueueBatchInputSchema = z.object({
  id: z.string().trim().min(1),
  messages: z.array(QueueMessageInputSchema).min(1),
});
export type QueueBatchInput = z.infer<typeof QueueBatchInputSchema>;

export const ReplaceQueueRequestSchema = z.object({
  batches: z.array(QueueBatchInputSchema),
  paused: z.boolean().optional(),
});
export type ReplaceQueueRequest = z.infer<typeof ReplaceQueueRequestSchema>;

export const DirectSendQueuedMessageRequestSchema = z.object({
  messageId: z.string().trim().min(1),
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type DirectSendQueuedMessageRequest = z.infer<typeof DirectSendQueuedMessageRequestSchema>;

export const SessionQueueResponseSchema = z.object({
  sessionId: z.string().trim().min(1),
  batches: z.array(QueueBatchSchema),
  paused: z.boolean(),
});
export type SessionQueueResponse = z.infer<typeof SessionQueueResponseSchema>;

export const InterruptTurnResponseSchema = z.object({
  ok: z.literal(true),
});
export type InterruptTurnResponse = z.infer<typeof InterruptTurnResponseSchema>;

export const ResumeSessionRequestSchema = z.object({
  text: z.string().max(4000).optional(),
});
export type ResumeSessionRequest = z.infer<typeof ResumeSessionRequestSchema>;

export const ResolveUserInputRequestSchema = z.discriminatedUnion('action', [
  z.object({
    requestId: z.string().trim().min(1),
    action: z.literal('submit'),
    answers: z.record(z.string(), UserInputAnswerSchema),
  }),
  z.object({
    requestId: z.string().trim().min(1),
    action: z.literal('skip'),
    answers: z.record(z.string(), UserInputAnswerSchema).optional(),
  }),
]);
export type ResolveUserInputRequest = z.infer<typeof ResolveUserInputRequestSchema>;

export const ResolveUserInputResponseSchema = z.object({
  ok: z.literal(true),
  status: UserInputResolutionStatusSchema,
  itemId: z.string().trim().min(1),
});
export type ResolveUserInputResponse = z.infer<typeof ResolveUserInputResponseSchema>;

export const UploadAttachmentsResponseSchema = z.object({
  attachments: z.array(FileAttachmentSchema),
});
export type UploadAttachmentsResponse = z.infer<typeof UploadAttachmentsResponseSchema>;

export const UploadAttachmentResponseSchema = z.object({
  attachment: FileAttachmentSchema,
});
export type UploadAttachmentResponse = z.infer<typeof UploadAttachmentResponseSchema>;

export const IngestLocalAttachmentItemSchema = z.object({
  path: z.string().trim().min(1),
  name: z.string().trim().min(1).optional(),
  mimeType: z.string().trim().min(1).optional(),
});
export type IngestLocalAttachmentItem = z.infer<typeof IngestLocalAttachmentItemSchema>;

export const IngestLocalAttachmentsRequestSchema = z.object({
  files: z.array(IngestLocalAttachmentItemSchema).min(1),
});
export type IngestLocalAttachmentsRequest = z.infer<typeof IngestLocalAttachmentsRequestSchema>;

export const ListArtifactsResponseSchema = z.object({
  artifacts: z.array(ArtifactMetaSchema),
  turnBindings: z.array(TurnArtifactBindingSchema).optional(),
});
export type ListArtifactsResponse = z.infer<typeof ListArtifactsResponseSchema>;

export const ArtifactCanvasLayoutUpdateItemSchema = z.object({
  artifactId: z.string().trim().min(1),
  layout: ArtifactCanvasLayoutSchema,
});
export type ArtifactCanvasLayoutUpdateItem = z.infer<typeof ArtifactCanvasLayoutUpdateItemSchema>;

export const PatchArtifactsCanvasLayoutRequestSchema = z.object({
  updates: z.array(ArtifactCanvasLayoutUpdateItemSchema).min(1).max(500),
});
export type PatchArtifactsCanvasLayoutRequest = z.infer<
  typeof PatchArtifactsCanvasLayoutRequestSchema
>;

export const PatchArtifactsCanvasLayoutResponseSchema = z.object({
  artifacts: z.array(ArtifactMetaSchema),
});
export type PatchArtifactsCanvasLayoutResponse = z.infer<
  typeof PatchArtifactsCanvasLayoutResponseSchema
>;

export const ResolveWorkspaceMediaRefSchema = z.object({
  rawTarget: z.string().trim().min(1).max(2048),
  label: z.string().max(300).optional(),
});
export type ResolveWorkspaceMediaRef = z.infer<typeof ResolveWorkspaceMediaRefSchema>;

export const ResolveWorkspaceMediaRequestSchema = z.object({
  refs: z.array(ResolveWorkspaceMediaRefSchema).min(1).max(50),
  readOnly: z.boolean().optional(),
  turnId: z.string().trim().min(1).optional(),
});
export type ResolveWorkspaceMediaRequest = z.infer<typeof ResolveWorkspaceMediaRequestSchema>;

export const ResolveWorkspaceMediaResponseSchema = z.object({
  resolved: z.record(z.string(), ArtifactMetaSchema),
  unresolved: z.array(z.string()),
  turnBindings: z.array(TurnArtifactBindingSchema).optional(),
});
export type ResolveWorkspaceMediaResponse = z.infer<typeof ResolveWorkspaceMediaResponseSchema>;

export const ListAnnotationsResponseSchema = z.object({
  annotations: z.array(AnnotationSchema),
});
export type ListAnnotationsResponse = z.infer<typeof ListAnnotationsResponseSchema>;

export const CreateAnnotationRequestSchema = z.object({
  anchor: TextQuoteAnchorSchema,
  comment: z.string().max(4000).optional(),
});
export type CreateAnnotationRequest = z.infer<typeof CreateAnnotationRequestSchema>;

export const CreateAnnotationResponseSchema = z.object({
  annotation: AnnotationSchema,
});
export type CreateAnnotationResponse = z.infer<typeof CreateAnnotationResponseSchema>;

export const PatchAnnotationRequestSchema = z.object({
  comment: z.string().max(4000),
});
export type PatchAnnotationRequest = z.infer<typeof PatchAnnotationRequestSchema>;

export const PatchAnnotationResponseSchema = z.object({
  annotation: AnnotationSchema,
});
export type PatchAnnotationResponse = z.infer<typeof PatchAnnotationResponseSchema>;

export const ClearPendingAnnotationsResponseSchema = z.object({
  deletedIds: z.array(z.string().trim().min(1)),
});
export type ClearPendingAnnotationsResponse = z.infer<typeof ClearPendingAnnotationsResponseSchema>;

export const CreateSideSessionRequestSchema = z.object({
  parentSessionId: z.string().trim().min(1),
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema,
  text: z.string(),
  quotes: z.array(QuoteReferenceSchema).optional(),
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type CreateSideSessionRequest = z.infer<typeof CreateSideSessionRequestSchema>;

export * from './httpArtifacts';
export * from './httpButler';
export * from './httpSessions';
export * from './httpShares';
export * from './httpTasks';
export * from './httpWorkflows';
