import {
  formatUserInputAnswersAsPrompt,
  validateUserInputAnswers,
  type PendingUserInputRequest,
  type ProviderId,
  type ResolveUserInputRequest,
  type ResolveUserInputResponse,
  type TurnStatus,
  type UserInputAnswer,
  type UserInputOrigin,
  type UserInputQuestion,
  type UserInputResolutionStatus,
  type UserInputTurnItem,
} from '@izzy/shared';
import { newShortId } from '../db/repos/id';
import type { TurnRepo } from '../db/repos/turnRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderAdapter, ProviderSessionHandle } from '../providers/types';
import type { TurnStreamAccumulator } from './streamAccumulator';

interface PendingUserInputEntry {
  readonly request: PendingUserInputRequest;
  readonly resolveKind: 'sync' | 'async';
  readonly adapter?: ProviderAdapter;
  readonly handle?: ProviderSessionHandle;
  readonly accumulator?: TurnStreamAccumulator;
}

export interface UserInputCoordinatorDeps {
  readonly turnRepo: TurnRepo;
  readonly eventBus: EventBus;
  readonly requireWritableSession: (sessionId: string) => void;
  readonly sendContinuationTurn: (sessionId: string, text: string) => Promise<void>;
  readonly onPendingChanged?: (sessionId: string, pending: PendingUserInputRequest | null) => void;
}

export class UserInputCoordinator {
  private readonly pendingBySession = new Map<string, PendingUserInputEntry>();

  constructor(private readonly deps: UserInputCoordinatorDeps) {}

  listPending(): Record<string, PendingUserInputRequest> {
    const out: Record<string, PendingUserInputRequest> = {};
    for (const [sessionId, entry] of this.pendingBySession) {
      out[sessionId] = entry.request;
    }
    return out;
  }

  hasPending(sessionId: string): boolean {
    return this.pendingBySession.has(sessionId);
  }

  registerSyncPending(opts: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly provider: ProviderId;
    readonly requestId: string;
    readonly origin: UserInputOrigin;
    readonly title?: string;
    readonly questions: readonly UserInputQuestion[];
    readonly adapter: ProviderAdapter;
    readonly handle: ProviderSessionHandle;
    readonly accumulator: TurnStreamAccumulator;
  }): void {
    this.clearUnexpectedPrevious(opts.sessionId);

    const request: PendingUserInputRequest = {
      requestId: opts.requestId,
      sessionId: opts.sessionId,
      turnId: opts.turnId,
      provider: opts.provider,
      origin: opts.origin,
      ...(opts.title ? { title: opts.title } : {}),
      questions: [...opts.questions],
      createdAt: Date.now(),
    };

    this.pendingBySession.set(opts.sessionId, {
      request,
      resolveKind: 'sync',
      adapter: opts.adapter,
      handle: opts.handle,
      accumulator: opts.accumulator,
    });
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId: opts.sessionId,
      pending: request,
    });
    this.deps.onPendingChanged?.(opts.sessionId, request);
  }

  registerAsyncPending(opts: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly provider: ProviderId;
    readonly requestId: string;
    readonly title?: string;
    readonly questions: readonly UserInputQuestion[];
  }): void {
    this.clearUnexpectedPrevious(opts.sessionId);

    const request: PendingUserInputRequest = {
      requestId: opts.requestId,
      sessionId: opts.sessionId,
      turnId: opts.turnId,
      provider: opts.provider,
      origin: 'codex_async_questions',
      ...(opts.title ? { title: opts.title } : {}),
      questions: [...opts.questions],
      createdAt: Date.now(),
    };

    this.pendingBySession.set(opts.sessionId, {
      request,
      resolveKind: 'async',
    });
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId: opts.sessionId,
      pending: request,
    });
    this.deps.onPendingChanged?.(opts.sessionId, request);
  }

  async resolveUserInput(
    sessionId: string,
    input: ResolveUserInputRequest,
  ): Promise<ResolveUserInputResponse> {
    this.deps.requireWritableSession(sessionId);
    const entry = this.pendingBySession.get(sessionId);
    if (!entry || entry.request.requestId !== input.requestId) {
      throw new AppError(409, 'USER_INPUT_NOT_PENDING', 'No matching pending user input request');
    }

    let normalizedAnswers: Record<string, UserInputAnswer> = {};
    if (input.action === 'submit') {
      const validation = validateUserInputAnswers(entry.request.questions, input.answers);
      if (!validation.valid) {
        throw new AppError(400, 'USER_INPUT_INVALID', validation.reason);
      }
      normalizedAnswers = validation.normalizedAnswers;
    }

    this.pendingBySession.delete(sessionId);
    const status: UserInputResolutionStatus = input.action === 'submit' ? 'answered' : 'skipped';
    const item = this.persistResolvedItem(entry, normalizedAnswers, status);

    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId,
      pending: null,
    });

    if (entry.resolveKind === 'async' && input.action === 'submit') {
      const prompt = formatUserInputAnswersAsPrompt(
        entry.request.questions,
        normalizedAnswers,
        'submit',
      );
      try {
        await this.deps.sendContinuationTurn(sessionId, prompt);
      } finally {
        if (!this.pendingBySession.has(sessionId)) {
          this.deps.onPendingChanged?.(sessionId, null);
        }
      }
    } else {
      this.deps.onPendingChanged?.(sessionId, null);
      if (entry.resolveKind === 'sync' && entry.adapter?.resolveUserInput && entry.handle) {
        await entry.adapter
          .resolveUserInput(entry.handle, entry.request.requestId, {
            action: input.action,
            questions: entry.request.questions,
            answers: normalizedAnswers,
          })
          .catch(() => {
            // Child process may exit right as response is delivered; finalizeTurn settles turn state.
          });
      }
    }

    return { ok: true, status, itemId: item.id };
  }

  async skipPendingBeforeSteer(sessionId: string): Promise<void> {
    const entry = this.pendingBySession.get(sessionId);
    if (!entry) return;

    this.pendingBySession.delete(sessionId);
    this.persistResolvedItem(entry, {}, 'skipped');
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId,
      pending: null,
    });
    this.deps.onPendingChanged?.(sessionId, null);

    if (entry.resolveKind === 'sync' && entry.adapter?.resolveUserInput && entry.handle) {
      await entry.adapter
        .resolveUserInput(entry.handle, entry.request.requestId, {
          action: 'skip',
          questions: entry.request.questions,
          answers: {},
        })
        .catch(() => {});
    }
  }

  interruptPending(sessionId: string, accumulator?: TurnStreamAccumulator): void {
    const entry = this.pendingBySession.get(sessionId);
    if (!entry) return;

    this.pendingBySession.delete(sessionId);
    this.persistResolvedItem(entry, {}, 'interrupted', accumulator);
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId,
      pending: null,
    });
    this.deps.onPendingChanged?.(sessionId, null);
  }

  finalizeTurn(
    sessionId: string,
    turnId: string,
    finalStatus: TurnStatus,
    accumulator: TurnStreamAccumulator,
  ): void {
    const entry = this.pendingBySession.get(sessionId);
    if (!entry || entry.request.turnId !== turnId) return;
    if (entry.resolveKind === 'async' && finalStatus === 'completed') {
      return;
    }

    this.pendingBySession.delete(sessionId);
    this.persistResolvedItem(entry, {}, 'interrupted', accumulator);
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId,
      pending: null,
    });
    this.deps.onPendingChanged?.(sessionId, null);
  }

  private clearUnexpectedPrevious(sessionId: string): void {
    const previous = this.pendingBySession.get(sessionId);
    if (!previous) return;
    this.pendingBySession.delete(sessionId);
    this.persistResolvedItem(previous, {}, 'interrupted');
    this.deps.eventBus.publish({
      type: 'user_input_updated',
      sessionId,
      pending: null,
    });
    this.deps.onPendingChanged?.(sessionId, null);
  }

  private persistResolvedItem(
    entry: PendingUserInputEntry,
    answers: Record<string, UserInputAnswer>,
    status: UserInputResolutionStatus,
    overrideAccumulator?: TurnStreamAccumulator,
  ): UserInputTurnItem {
    const resolvedAt = Date.now();
    const acc = overrideAccumulator ?? entry.accumulator;
    if (acc) {
      return acc.appendUserInput({
        requestId: entry.request.requestId,
        origin: entry.request.origin,
        title: entry.request.title,
        questions: entry.request.questions,
        answers,
        status,
        resolvedAt,
      });
    }

    const seq = this.deps.turnRepo.nextItemSeqForTurn(entry.request.turnId);
    const item: UserInputTurnItem = {
      id: newShortId('uin'),
      seq,
      type: 'user_input',
      requestId: entry.request.requestId,
      origin: entry.request.origin,
      ...(entry.request.title ? { title: entry.request.title } : {}),
      questions: [...entry.request.questions],
      answers,
      status,
      resolvedAt,
    };
    this.deps.turnRepo.appendTurnItem(entry.request.turnId, item, resolvedAt);
    this.deps.eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: entry.request.sessionId,
      turnId: entry.request.turnId,
      item,
    });
    return item;
  }
}
