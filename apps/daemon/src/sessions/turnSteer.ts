import type {
  FileAttachment,
  ProviderId,
  SendTurnRequest,
  SendTurnResponse,
  Session,
  Turn,
  TurnAnnotationRef,
  TurnItem,
  Workspace,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { AnnotationRepo } from '../db/repos/annotationRepo';
import type { AttachmentRepo } from '../db/repos/attachmentRepo';
import { newShortId } from '../db/repos/id';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderAdapter } from '../providers/types';
import type { MentionContextResolver } from './mentionContext';
import { composeProviderSegmentText } from './promptComposer';
import { validatePendingAnnotationsForTurn } from './sessionQueueCoordinator';
import type { ActiveRun } from './turnRunner';

export type NativeSteerResult =
  | { readonly kind: 'steered'; readonly turn: Turn }
  | { readonly kind: 'delivered_turn_ended'; readonly turn: Turn | null }
  | { readonly kind: 'not_delivered' };

export async function tryNativeSteerActiveTurn(opts: {
  readonly db: DaemonDatabase;
  readonly eventBus: EventBus;
  readonly attachmentRepo: AttachmentRepo;
  readonly annotationRepo: AnnotationRepo;
  readonly turnRepo: TurnRepo;
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly preSession: Session;
  readonly preWorkspace: Workspace;
  readonly active: ActiveRun;
  readonly adapter: ProviderAdapter;
  readonly input: SendTurnRequest;
  readonly mentionResolver?: MentionContextResolver;
}): Promise<NativeSteerResult> {
  const {
    db,
    eventBus,
    attachmentRepo,
    annotationRepo,
    turnRepo,
    activeRuns,
    preSession,
    preWorkspace,
    active,
    adapter,
    input,
    mentionResolver,
  } = opts;
  if (!active.handle || !active.accumulator || !adapter.steerTurn) {
    return { kind: 'not_delivered' };
  }

  const attachments: readonly FileAttachment[] = attachmentRepo.findManyByIds(
    preWorkspace.id,
    input.attachmentIds,
  );
  const annIds = input.annotationIds ?? [];
  const annRefs: TurnAnnotationRef[] = validatePendingAnnotationsForTurn(
    preSession,
    annotationRepo,
    annIds,
  );
  const webAnnotations = input.webAnnotations ?? [];
  const promptText = composeProviderSegmentText({
    text: input.text,
    annotations: annRefs,
    webAnnotations,
    attachmentNameById: new Map(attachments.map((a) => [a.id, a.name])),
    quotes: input.quotes,
    primarySessionId: preSession.parentSessionId,
    mentionResolver,
  });

  try {
    await adapter.steerTurn(active.handle, {
      text: promptText,
      attachments,
      modelId: preSession.modelId,
      thinkingLevel: preSession.thinkingLevel,
    });
  } catch {
    return { kind: 'not_delivered' };
  }

  const now = Date.now();
  const updatedAnns = db.runInTransaction(() => {
    attachmentRepo.bindToTurn(
      attachments.map((a) => a.id),
      active.turnId,
    );
    return annIds.length > 0
      ? annotationRepo.markSubmitted(preSession.id, annIds, active.turnId, now)
      : [];
  });
  if (updatedAnns.length > 0) {
    eventBus.publish({
      type: 'annotations_batch_updated',
      sessionId: preSession.id,
      annotations: updatedAnns,
    });
  }
  mentionResolver?.linkTurnMentionsToWorkspace(preWorkspace.id, [input.text]);

  const stillCurrent = activeRuns.get(preSession.id) === active && Boolean(active.accumulator);
  if (stillCurrent) {
    active.accumulator!.appendUserSteer(input.text, attachments, annRefs, webAnnotations);
    const latestTurn = turnRepo.findById(active.turnId);
    return latestTurn
      ? { kind: 'steered', turn: latestTurn }
      : { kind: 'delivered_turn_ended', turn: null };
  }

  const existingTurn = turnRepo.findById(active.turnId);
  if (existingTurn) {
    const item: TurnItem = {
      id: newShortId('str'),
      seq: turnRepo.nextItemSeqForTurn(active.turnId),
      type: 'user_steer',
      text: input.text,
      attachments: [...attachments],
      ...(annRefs.length > 0 ? { annotations: [...annRefs] } : {}),
      ...(webAnnotations.length > 0 ? { webAnnotations: [...webAnnotations] } : {}),
    };
    turnRepo.appendTurnItem(active.turnId, item, now);
    eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: preSession.id,
      turnId: active.turnId,
      item,
    });
  }
  return { kind: 'delivered_turn_ended', turn: turnRepo.findById(active.turnId) };
}

export async function handleRunningDirectSend(opts: {
  readonly db: DaemonDatabase;
  readonly eventBus: EventBus;
  readonly attachmentRepo: AttachmentRepo;
  readonly annotationRepo: AnnotationRepo;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>;
  readonly preSession: Session;
  readonly preWorkspace: Workspace;
  readonly active: ActiveRun | undefined;
  readonly input: SendTurnRequest;
  readonly mentionResolver?: MentionContextResolver;
  readonly interruptSession: (sessionId: string) => Promise<void>;
}): Promise<SendTurnResponse | null> {
  const { active, adapters, preSession, preWorkspace, sessionRepo, turnRepo, activeRuns } = opts;
  const adapter = adapters.get(preSession.provider);
  if (adapter?.capabilities.nativeSteer && adapter.steerTurn && active) {
    if (active.handle && active.accumulator) {
      const outcome = await tryNativeSteerActiveTurn({
        db: opts.db,
        eventBus: opts.eventBus,
        attachmentRepo: opts.attachmentRepo,
        annotationRepo: opts.annotationRepo,
        turnRepo,
        activeRuns,
        preSession,
        preWorkspace,
        active,
        adapter,
        input: opts.input,
        mentionResolver: opts.mentionResolver,
      });
      if (outcome.kind === 'steered' || outcome.kind === 'delivered_turn_ended') {
        const turn = outcome.turn ?? turnRepo.findById(active.turnId);
        if (turn) {
          return {
            turn,
            workspace: preWorkspace,
            session: sessionRepo.findById(preSession.id) ?? preSession,
            steered: true,
          };
        }
        throw new AppError(404, 'NOT_FOUND', 'Active turn ended after steer delivery');
      }
      if (activeRuns.get(preSession.id) === active) {
        active.suppressAutoDrain = true;
        await opts.interruptSession(preSession.id);
      } else {
        await active.promise.catch(() => {});
      }
      return null;
    }
    active.suppressAutoDrain = true;
    await opts.interruptSession(preSession.id);
    return null;
  }

  if (active) {
    active.suppressAutoDrain = true;
    await opts.interruptSession(preSession.id);
    return null;
  }

  throw new AppError(409, 'SESSION_ALREADY_RUNNING', 'Session already has a running turn');
}
