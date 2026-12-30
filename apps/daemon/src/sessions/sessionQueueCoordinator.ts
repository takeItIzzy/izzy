import type {
  Annotation,
  DirectSendQueuedMessageRequest,
  EnqueueMessageRequest,
  MessageOrigin,
  QueueBatch,
  ReplaceQueueRequest,
  SendTurnRequest,
  SendTurnResponse,
  Session,
  SessionQueueResponse,
  SessionQueueState,
  TurnAnnotationRef,
  TurnStatus,
  TurnUserMessage,
  Workspace,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import { toTurnAnnotationRef, type AnnotationRepo } from '../db/repos/annotationRepo';
import { newShortId } from '../db/repos/id';
import type { QueueRepo } from '../db/repos/queueRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { toQueueBatchInputs } from './turnQueueHelpers';

export interface QueueHost {
  requireWritableSession(sessionId: string): { session: Session; workspace: Workspace };
  isSessionRunning(sessionId: string): boolean;
  sendTurn(
    sessionId: string,
    input: SendTurnRequest,
    opts?: { readonly originSessionId?: string; readonly origin?: MessageOrigin },
  ): Promise<SendTurnResponse>;
  dispatchMessagesForSession(
    sessionId: string,
    segments: readonly TurnUserMessage[],
  ): Promise<SendTurnResponse>;
}

export class SessionQueueCoordinator {
  private readonly dispatchingSessions = new Set<string>();

  constructor(
    private readonly db: DaemonDatabase,
    private readonly queueRepo: QueueRepo,
    private readonly annotationRepo: AnnotationRepo,
    private readonly eventBus: EventBus,
    private readonly host: QueueHost,
  ) {}

  private isSessionBusy(sessionId: string): boolean {
    return this.host.isSessionRunning(sessionId) || this.dispatchingSessions.has(sessionId);
  }

  async enqueueMessage(
    sessionId: string,
    input: EnqueueMessageRequest,
    opts?: { readonly originSessionId?: string; readonly origin?: MessageOrigin },
  ): Promise<SessionQueueResponse> {
    const { session, workspace } = this.host.requireWritableSession(sessionId);
    const annotationIds = input.annotationIds ?? [];
    const webAnnotations = input.webAnnotations ?? [];
    if (
      !input.text.trim() &&
      input.attachmentIds.length === 0 &&
      annotationIds.length === 0 &&
      webAnnotations.length === 0
    ) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Queued message cannot be empty');
    }

    const pendingAnns = this.resolvePendingAnnotations(session, annotationIds);
    const now = Date.now();
    const messageId = newShortId('qmg');

    const { queue, updatedAnns } = this.db.runInTransaction(() => {
      const updated =
        pendingAnns.length > 0
          ? this.annotationRepo.markQueued(sessionId, annotationIds, messageId, now)
          : [];
      const saved = this.queueRepo.enqueueMessage(
        sessionId,
        workspace.id,
        {
          id: messageId,
          text: input.text,
          attachmentIds: input.attachmentIds,
          annotationIds: updated.map((a) => a.id),
          ...(webAnnotations.length > 0 ? { webAnnotations: [...webAnnotations] } : {}),
          originSessionId: opts?.originSessionId,
          origin: opts?.origin,
        },
        now,
      );
      return { queue: saved, updatedAnns: updated };
    });

    if (updatedAnns.length > 0) {
      this.eventBus.publish({
        type: 'annotations_batch_updated',
        sessionId,
        annotations: updatedAnns,
      });
    }
    if (!this.isSessionBusy(sessionId) && !queue.paused && queue.batches.length > 0) {
      const popped = this.queueRepo.popHeadBatch(sessionId, workspace.id, now);
      if (popped) {
        this.publishQueueUpdated(sessionId, popped.queue.batches, popped.queue.paused);
        try {
          await this.dispatchBatch(sessionId, popped.batch);
          return { sessionId, ...popped.queue };
        } catch (err) {
          const message = err instanceof Error ? err.message : '自动发送排队消息失败';
          this.eventBus.publish({ type: 'toast', tone: 'error', message });
          const restored = this.restoreFailedAutoDispatch(sessionId, workspace.id, popped.batch);
          return { sessionId, ...restored };
        }
      }
    }
    this.publishQueueUpdated(sessionId, queue.batches, queue.paused);
    return { sessionId, ...queue };
  }

  replaceQueue(sessionId: string, input: ReplaceQueueRequest): SessionQueueResponse {
    const { workspace } = this.host.requireWritableSession(sessionId);
    const now = Date.now();
    const previous = this.queueRepo.getQueue(sessionId);
    const nextMsgIds = new Set(input.batches.flatMap((b) => b.messages.map((m) => m.id)));
    const removedMsgIdsWithAnns = previous.batches
      .flatMap((b) => b.messages)
      .filter((m) => (m.annotations?.length ?? 0) > 0 && !nextMsgIds.has(m.id))
      .map((m) => m.id);

    const { queue, restoredAnns } = this.db.runInTransaction(() => {
      const restored =
        removedMsgIdsWithAnns.length > 0
          ? this.annotationRepo.restoreQueuedToPending(sessionId, removedMsgIdsWithAnns, now)
          : [];
      const saved = this.queueRepo.saveQueue(sessionId, workspace.id, input.batches, input.paused, now);
      return { queue: saved, restoredAnns: restored };
    });

    if (restoredAnns.length > 0) {
      this.eventBus.publish({
        type: 'annotations_batch_updated',
        sessionId,
        annotations: restoredAnns,
      });
    }
    this.publishQueueUpdated(sessionId, queue.batches, queue.paused);
    return { sessionId, ...queue };
  }

  async resumeQueue(sessionId: string): Promise<SessionQueueResponse> {
    const { workspace } = this.host.requireWritableSession(sessionId);
    let queue = this.queueRepo.setPaused(sessionId, workspace.id, false);
    if (!this.isSessionBusy(sessionId) && queue.batches.length > 0) {
      const popped = this.queueRepo.popHeadBatch(sessionId, workspace.id);
      if (popped) {
        queue = popped.queue;
        this.publishQueueUpdated(sessionId, queue.batches, queue.paused);
        try {
          await this.dispatchBatch(sessionId, popped.batch);
        } catch (err) {
          this.restoreFailedAutoDispatch(sessionId, workspace.id, popped.batch);
          throw err;
        }
        return { sessionId, ...queue };
      }
    }
    this.publishQueueUpdated(sessionId, queue.batches, queue.paused);
    return { sessionId, ...queue };
  }

  async directSendQueuedMessage(
    sessionId: string,
    input: DirectSendQueuedMessageRequest,
  ): Promise<SendTurnResponse> {
    const { workspace } = this.host.requireWritableSession(sessionId);
    const now = Date.now();
    const previousSnapshot = this.queueRepo.getQueue(sessionId);

    const removedOutcome = this.db.runInTransaction(() => {
      const removedRes = this.queueRepo.removeMessage(sessionId, workspace.id, input.messageId, now);
      if (!removedRes) return null;
      const hasAnns = (removedRes.removed.annotations?.length ?? 0) > 0;
      const restored = hasAnns
        ? this.annotationRepo.restoreQueuedToPending(sessionId, [input.messageId], now)
        : [];
      return { removedRes, restored };
    });

    if (!removedOutcome) {
      throw new AppError(404, 'NOT_FOUND', `Queued message not found: ${input.messageId}`);
    }

    const { removedRes, restored } = removedOutcome;
    if (restored.length > 0) {
      this.eventBus.publish({
        type: 'annotations_batch_updated',
        sessionId,
        annotations: restored,
      });
    }
    this.publishQueueUpdated(sessionId, removedRes.queue.batches, removedRes.queue.paused);

    try {
      const annIds = removedRes.removed.annotations?.map((a) => a.annotationId) ?? [];
      return await this.host.sendTurn(
        sessionId,
        {
          text: removedRes.removed.text,
          attachmentIds: removedRes.removed.attachments.map((a) => a.id),
          ...(annIds.length > 0 ? { annotationIds: annIds } : {}),
          ...(removedRes.removed.webAnnotations?.length
            ? { webAnnotations: [...removedRes.removed.webAnnotations] }
            : {}),
          ...(input.forceEvictWorkspaceId
            ? { forceEvictWorkspaceId: input.forceEvictWorkspaceId }
            : {}),
        },
        removedRes.removed.originSessionId || removedRes.removed.origin
          ? {
              ...(removedRes.removed.originSessionId
                ? { originSessionId: removedRes.removed.originSessionId }
                : {}),
              ...(removedRes.removed.origin ? { origin: removedRes.removed.origin } : {}),
            }
          : undefined,
      );
    } catch (err) {
      const restoreNow = Date.now();
      const restoredAnns = this.db.runInTransaction(() => {
        const annIds = removedRes.removed.annotations?.map((a) => a.annotationId) ?? [];
        const reQueued =
          annIds.length > 0
            ? this.annotationRepo.markQueued(sessionId, annIds, input.messageId, restoreNow)
            : [];
        this.queueRepo.saveQueue(
          sessionId,
          workspace.id,
          toQueueBatchInputs(previousSnapshot.batches),
          previousSnapshot.paused,
          restoreNow,
        );
        return reQueued;
      });
      if (restoredAnns.length > 0) {
        this.eventBus.publish({
          type: 'annotations_batch_updated',
          sessionId,
          annotations: restoredAnns,
        });
      }
      this.publishQueueUpdated(sessionId, previousSnapshot.batches, previousSnapshot.paused);
      throw err;
    }
  }

  handlePostTurnQueue(
    sessionId: string,
    workspaceId: string,
    finalStatus: TurnStatus,
    now: number,
  ): void {
    if (finalStatus === 'completed') {
      const popped = this.queueRepo.popHeadBatch(sessionId, workspaceId, now);
      if (!popped) return;
      this.publishQueueUpdated(sessionId, popped.queue.batches, popped.queue.paused);
      this.dispatchingSessions.add(sessionId);
      queueMicrotask(() => {
        void this.dispatchBatch(sessionId, popped.batch).catch((err) => {
          const message = err instanceof Error ? err.message : '自动发送排队消息失败';
          this.eventBus.publish({ type: 'toast', tone: 'error', message });
          this.restoreFailedAutoDispatch(sessionId, workspaceId, popped.batch);
        });
      });
      return;
    }

    const existing = this.queueRepo.getQueue(sessionId);
    if (existing.batches.length > 0 && !existing.paused) {
      const pausedQueue = this.queueRepo.setPaused(sessionId, workspaceId, true, now);
      this.publishQueueUpdated(sessionId, pausedQueue.batches, pausedQueue.paused);
    }
  }

  private resolvePendingAnnotations(session: Session, ids: readonly string[]): Annotation[] {
    if (ids.length === 0) return [];
    if (session.kind === 'side') {
      throw new AppError(
        409,
        'SIDE_SESSION_NOT_ALLOWED',
        'Inline annotations can only be submitted to a primary or workflow node session',
      );
    }
    const found = this.annotationRepo.findManyByIds(session.id, ids);
    const byId = new Map(found.map((a) => [a.id, a]));
    const ordered: Annotation[] = [];
    for (const id of ids) {
      const ann = byId.get(id);
      if (!ann) {
        throw new AppError(404, 'NOT_FOUND', `Annotation not found in session: ${id}`);
      }
      if (ann.status !== 'pending') {
        throw new AppError(
          409,
          'ANNOTATION_NOT_EDITABLE',
          `Annotation "${id}" is already "${ann.status}"`,
        );
      }
      ordered.push(ann);
    }
    return ordered;
  }

  private async dispatchBatch(sessionId: string, batch: QueueBatch): Promise<SendTurnResponse> {
    const segments: TurnUserMessage[] = batch.messages.map((m) => ({
      text: m.text,
      attachments: [...m.attachments],
      ...(m.annotations && m.annotations.length > 0
        ? {
            annotations: m.annotations.map(
              (a): TurnAnnotationRef => ({ ...a }),
            ),
          }
        : {}),
      ...(m.webAnnotations?.length ? { webAnnotations: [...m.webAnnotations] } : {}),
      ...(m.originSessionId ? { originSessionId: m.originSessionId } : {}),
      ...(m.origin ? { origin: m.origin } : {}),
    }));
    this.dispatchingSessions.add(sessionId);
    try {
      return await this.host.dispatchMessagesForSession(sessionId, segments);
    } finally {
      this.dispatchingSessions.delete(sessionId);
    }
  }

  private restoreFailedAutoDispatch(
    sessionId: string,
    workspaceId: string,
    failedBatch: QueueBatch,
  ): SessionQueueState {
    const now = Date.now();
    const rest = this.queueRepo.getQueue(sessionId);
    const merged = this.db.runInTransaction(() => {
      const reQueued: Annotation[] = [];
      for (const msg of failedBatch.messages) {
        const annIds = msg.annotations?.map((a) => a.annotationId) ?? [];
        if (annIds.length > 0) {
          reQueued.push(...this.annotationRepo.markQueued(sessionId, annIds, msg.id, now));
        }
      }
      const saved = this.queueRepo.saveQueue(
        sessionId,
        workspaceId,
        toQueueBatchInputs([failedBatch, ...rest.batches]),
        true,
        now,
      );
      return { saved, reQueued };
    });
    if (merged.reQueued.length > 0) {
      this.eventBus.publish({
        type: 'annotations_batch_updated',
        sessionId,
        annotations: merged.reQueued,
      });
    }
    this.publishQueueUpdated(sessionId, merged.saved.batches, merged.saved.paused);
    return merged.saved;
  }

  private publishQueueUpdated(
    sessionId: string,
    batches: readonly QueueBatch[],
    paused: boolean,
  ): void {
    this.eventBus.publish({
      type: 'queue_updated',
      sessionId,
      batches: [...batches],
      paused,
    });
  }
}

export function validatePendingAnnotationsForTurn(
  session: Session,
  annotationRepo: AnnotationRepo,
  ids: readonly string[],
): TurnAnnotationRef[] {
  if (ids.length === 0) return [];
  if (session.kind === 'side') {
    throw new AppError(
      409,
      'SIDE_SESSION_NOT_ALLOWED',
      'Inline annotations can only be submitted to a primary or workflow node session',
    );
  }
  const found = annotationRepo.findManyByIds(session.id, ids);
  const byId = new Map(found.map((a) => [a.id, a]));
  const refs: TurnAnnotationRef[] = [];
  for (const id of ids) {
    const ann = byId.get(id);
    if (!ann) {
      throw new AppError(404, 'NOT_FOUND', `Annotation not found in session: ${id}`);
    }
    if (ann.status !== 'pending') {
      throw new AppError(
        409,
        'ANNOTATION_NOT_EDITABLE',
        `Annotation "${id}" is already "${ann.status}"`,
      );
    }
    refs.push(toTurnAnnotationRef(ann));
  }
  return refs;
}
