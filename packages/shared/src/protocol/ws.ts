import { z } from 'zod';
import { AnnotationSchema } from '../domain/annotation';
import { ArtifactMetaSchema, TurnArtifactBindingSchema } from '../domain/artifact';
import {
  ButlerActivityStepSchema,
  ButlerConfirmationSchema,
  ButlerEntityRefSchema,
  ButlerEntrySchema,
  ButlerEntryStatusSchema,
  ButlerMemorySchema,
  ButlerModelConfigSchema,
} from '../domain/butler';
import {
  QueueBatchSchema,
  SessionSchema,
  TurnItemSchema,
  TurnSchema,
  TurnStatusSchema,
} from '../domain/session';
import { TaskSchema } from '../domain/task';
import { ShareCommentSchema, ShareMetaSchema } from '../domain/share';
import { WorkflowRunSchema, WorkflowTemplateSchema } from '../domain/workflow';
import { PendingUserInputRequestSchema } from '../domain/userInput';
import { WorkDirectorySchema, WorkspaceSchema } from '../domain/workspace';
import {
  WorkspaceSetupStageSchema,
  WorkspaceSetupStageStatusSchema,
} from '../domain/workspaceSetup';

export const ClientWsMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), ts: z.number().int().nonnegative() }),
  z.object({ type: z.literal('resume'), lastEventSeq: z.number().int().nonnegative() }),
  z.object({ type: z.literal('subscribe_session'), sessionId: z.string().trim().min(1) }),
  z.object({ type: z.literal('unsubscribe_session'), sessionId: z.string().trim().min(1) }),
  z.object({
    type: z.literal('client_presence'),
    visible: z.boolean(),
    focusedSessionId: z.string().trim().min(1).nullable(),
  }),
  z.object({
    type: z.literal('mark_session_read'),
    sessionId: z.string().trim().min(1),
    upToTurnSeq: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('mark_butler_read'),
    upToEntrySeq: z.number().int().positive(),
  }),
]);
export type ClientWsMessage = z.infer<typeof ClientWsMessageSchema>;

const eventSeqField = z.number().int().nonnegative();

export const ToastToneSchema = z.enum(['info', 'success', 'warning', 'error']);
export type ToastTone = z.infer<typeof ToastToneSchema>;

export const ServerWsEventSchema = z.discriminatedUnion('type', [
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('pong'),
    ts: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('resync_required'),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workspace_updated'),
    workspace: WorkspaceSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('directory_upserted'),
    directory: WorkDirectorySchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('directory_deleted'),
    directoryId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('session_updated'),
    session: SessionSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('sessions_batch_updated'),
    sessions: z.array(SessionSchema).min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('turn_started'),
    sessionId: z.string().trim().min(1),
    turn: TurnSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('turn_item_delta'),
    sessionId: z.string().trim().min(1),
    turnId: z.string().trim().min(1),
    itemId: z.string().trim().min(1),
    itemType: z.enum(['assistant_text', 'reasoning']),
    seq: z.number().int().nonnegative(),
    textDelta: z.string(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('turn_item_upsert'),
    sessionId: z.string().trim().min(1),
    turnId: z.string().trim().min(1),
    item: TurnItemSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('turn_finished'),
    sessionId: z.string().trim().min(1),
    turnId: z.string().trim().min(1),
    turnSeq: z.number().int().positive().optional(),
    status: TurnStatusSchema.exclude(['running']),
    gitHeadAfter: z.string().optional(),
    completedAt: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('artifact_upserted'),
    artifact: ArtifactMetaSchema,
    turnBinding: TurnArtifactBindingSchema.optional(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('artifact_turn_bound'),
    workspaceId: z.string().trim().min(1),
    binding: TurnArtifactBindingSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('artifacts_layout_updated'),
    workspaceId: z.string().trim().min(1),
    artifacts: z.array(ArtifactMetaSchema).min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('toast'),
    tone: ToastToneSchema,
    message: z.string(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('queue_updated'),
    sessionId: z.string().trim().min(1),
    batches: z.array(QueueBatchSchema),
    paused: z.boolean(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('annotation_upserted'),
    annotation: AnnotationSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('annotations_batch_updated'),
    sessionId: z.string().trim().min(1),
    annotations: z.array(AnnotationSchema),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('annotations_deleted'),
    sessionId: z.string().trim().min(1),
    annotationIds: z.array(z.string().trim().min(1)),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('user_input_updated'),
    sessionId: z.string().trim().min(1),
    pending: PendingUserInputRequestSchema.nullable(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workspace_setup_progress'),
    workspaceId: z.string().trim().min(1),
    sessionId: z.string().trim().min(1),
    stage: WorkspaceSetupStageSchema,
    status: WorkspaceSetupStageStatusSchema,
    detail: z.string().optional(),
    errorCode: z.string().optional(),
    errorMessage: z.string().optional(),
    ts: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workspace_deleted'),
    workspaceId: z.string().trim().min(1),
    removedDirectoryId: z.string().trim().min(1).optional(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('task_upserted'),
    task: TaskSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('tasks_batch_updated'),
    tasks: z.array(TaskSchema).min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('task_deleted'),
    taskId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('browser_ensure_mounted'),
    workspaceId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('browser_activity_updated'),
    workspaceId: z.string().trim().min(1),
    running: z.boolean(),
    activeOps: z.number().int().nonnegative(),
    lastAction: z.string().optional(),
    pulseSeq: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workflow_template_upserted'),
    template: WorkflowTemplateSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workflow_template_deleted'),
    templateId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workflow_run_upserted'),
    run: WorkflowRunSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workflow_runs_batch_upserted'),
    runs: z.array(WorkflowRunSchema).min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('workflow_run_deleted'),
    runId: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('mobile_devices_updated'),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_config_updated'),
    config: ButlerModelConfigSchema,
    dispatchModel: ButlerModelConfigSchema.nullable().optional(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_entry_created'),
    entry: ButlerEntrySchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_bubble_delta'),
    entryId: z.string().trim().min(1),
    bubbleId: z.string().trim().min(1),
    textDelta: z.string(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_entry_patched'),
    entryId: z.string().trim().min(1),
    latestNotifiableSeq: z.number().int().nonnegative().optional(),
    patch: z.object({
      status: ButlerEntryStatusSchema.optional(),
      liveStatus: z.string().nullable().optional(),
      steps: z.array(ButlerActivityStepSchema).optional(),
      entityRefs: z.array(ButlerEntityRefSchema).optional(),
      errorMessage: z.string().nullable().optional(),
      completedAt: z.number().int().nonnegative().optional(),
    }),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_confirmation_upserted'),
    confirmation: ButlerConfirmationSchema,
    latestNotifiableSeq: z.number().int().nonnegative().optional(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('session_read_updated'),
    sessionId: z.string().trim().min(1),
    lastReadTurnSeq: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_read_updated'),
    lastReadEntrySeq: z.number().int().nonnegative(),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_memory_upserted'),
    memory: ButlerMemorySchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('butler_memory_deleted'),
    memoryId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('share_upserted'),
    share: ShareMetaSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('share_deleted'),
    shareId: z.string().trim().min(1),
    workspaceId: z.string().trim().min(1),
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('share_comment_upserted'),
    share: ShareMetaSchema,
    comment: ShareCommentSchema,
  }),
  z.object({
    eventSeq: eventSeqField,
    type: z.literal('share_comments_deleted'),
    share: ShareMetaSchema,
    commentIds: z.array(z.string().trim().min(1)),
  }),
]);
export type ServerWsEvent = z.infer<typeof ServerWsEventSchema>;
