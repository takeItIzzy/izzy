import type { Annotation, CreateAnnotationRequest } from '@izzy/shared';
import { AnnotationRepo } from '../db/repos/annotationRepo';
import { newShortId } from '../db/repos/id';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';

export class AnnotationService {
  constructor(
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly turnRepo: TurnRepo,
    private readonly annotationRepo: AnnotationRepo,
    private readonly eventBus: EventBus,
  ) {}

  listBySession(sessionId: string): { annotations: Annotation[] } {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    return { annotations: this.annotationRepo.listBySession(sessionId) };
  }

  create(sessionId: string, input: CreateAnnotationRequest): { annotation: Annotation } {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    if (session.kind === 'side') {
      throw new AppError(
        409,
        'SIDE_SESSION_NOT_ALLOWED',
        'Inline annotations are only supported in primary or workflow node sessions',
      );
    }

    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${session.workspaceId}`);
    }
    if (workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot annotate an archived workspace');
    }

    const turn = this.turnRepo.findById(input.anchor.turnId);
    if (!turn || turn.sessionId !== sessionId) {
      throw new AppError(404, 'NOT_FOUND', `Turn not found in session: ${input.anchor.turnId}`);
    }
    if (turn.status === 'running') {
      throw new AppError(
        409,
        'VALIDATION_ERROR',
        'Cannot add inline annotation while turn is still streaming',
      );
    }
    const targetItem = turn.items.find((it) => it.id === input.anchor.itemId);
    if (!targetItem || targetItem.type !== 'assistant_text') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Target item "${input.anchor.itemId}" is not an assistant text block`,
      );
    }

    const now = Date.now();
    const annotation: Annotation = {
      id: newShortId('ann'),
      workspaceId: workspace.id,
      sessionId,
      anchor: input.anchor,
      comment: input.comment ?? '',
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };

    this.annotationRepo.insert(annotation);
    this.eventBus.publish({ type: 'annotation_upserted', annotation });
    return { annotation };
  }

  updateComment(annotationId: string, comment: string): { annotation: Annotation } {
    const existing = this.requireMutablePendingAnnotation(annotationId);
    const updated = this.annotationRepo.updateComment(existing.id, comment, Date.now())!;
    this.eventBus.publish({ type: 'annotation_upserted', annotation: updated });
    return { annotation: updated };
  }

  deleteById(annotationId: string): void {
    const existing = this.requireMutablePendingAnnotation(annotationId);
    this.annotationRepo.deleteById(existing.id);
    this.eventBus.publish({
      type: 'annotations_deleted',
      sessionId: existing.sessionId,
      annotationIds: [existing.id],
    });
  }

  clearPending(sessionId: string): { deletedIds: string[] } {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${session.workspaceId}`);
    }
    if (workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot modify an archived workspace');
    }

    const deletedIds = this.annotationRepo.deletePendingBySession(sessionId);
    if (deletedIds.length > 0) {
      this.eventBus.publish({
        type: 'annotations_deleted',
        sessionId,
        annotationIds: deletedIds,
      });
    }
    return { deletedIds };
  }

  private requireMutablePendingAnnotation(annotationId: string): Annotation {
    const existing = this.annotationRepo.findById(annotationId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Annotation not found: ${annotationId}`);
    }
    const workspace = this.workspaceRepo.findById(existing.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot modify an archived workspace');
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        409,
        'ANNOTATION_NOT_EDITABLE',
        `Annotation "${annotationId}" cannot be modified in status "${existing.status}"`,
      );
    }
    return existing;
  }
}
