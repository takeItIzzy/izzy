import type {
  ButlerActivityStep,
  ButlerConfirmation,
  ButlerEntityRef,
  ButlerEntry,
  ButlerProposedActionSpec,
  ResolveButlerConfirmationResponse,
} from '@izzy/shared';
import { z } from 'zod';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import {
  type ButlerActionDeps,
  executeButlerAction,
  formatButlerActionStep,
  validateButlerAction,
} from './butlerActionRegistry';
import { mergeEntityRefs } from './butlerStepFormatter';
import type { ButlerWatchService } from './butlerWatchService';
import {
  type ButlerConfirmationRepo,
  toPublicButlerConfirmation,
} from './repos/butlerConfirmationRepo';
import type { ButlerEntryRepo } from './repos/butlerEntryRepo';
import type { ButlerSegmentRepo } from './repos/butlerSegmentRepo';

const ContinueTurnPayloadSchema = z.object({
  instruction: z.string().trim().min(1).max(4000),
});

export interface ProposeButlerConfirmationInput {
  readonly title: string;
  readonly summary: string;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly actions: readonly ButlerProposedActionSpec[];
}

export interface ResolveButlerConfirmationByToolInput {
  readonly confirmationId: string;
  readonly decision: 'confirmed' | 'dismissed';
  readonly execute?: boolean;
  readonly resolvedNote?: string;
}

export interface ButlerActionExecutorDeps {
  readonly confirmationRepo: ButlerConfirmationRepo;
  readonly entryRepo: ButlerEntryRepo;
  readonly segmentRepo: ButlerSegmentRepo;
  readonly eventBus: EventBus;
  readonly getActionDeps: () => ButlerActionDeps;
  readonly isButlerRunning: () => boolean;
  readonly triggerContinuationTurn: (
    confirmation: ButlerConfirmation,
    instruction: string,
  ) => Promise<ButlerEntry | undefined> | ButlerEntry | undefined;
  readonly getActiveSegmentId: () => string | null;
  readonly attachEntityRefsToActiveTurn: (refs: readonly ButlerEntityRef[]) => void;
  readonly watchService?: Pick<
    ButlerWatchService,
    'watch' | 'unwatch' | 'unwatchWorkflowRun' | 'clearSessionWatchTurnId'
  >;
  readonly onNotifiableEntry?: (entrySeq: number) => number;
}

function toPublic(stored: {
  id: string;
  entryId: string;
  title: string;
  summary: string;
  confirmLabel: string;
  cancelLabel: string;
  status: ButlerConfirmation['status'];
  resolvedNote?: string;
  createdAt: number;
  resolvedAt?: number;
}): ButlerConfirmation {
  return {
    id: stored.id,
    entryId: stored.entryId,
    title: stored.title,
    summary: stored.summary,
    confirmLabel: stored.confirmLabel,
    cancelLabel: stored.cancelLabel,
    status: stored.status,
    ...(stored.resolvedNote !== undefined ? { resolvedNote: stored.resolvedNote } : {}),
    createdAt: stored.createdAt,
    ...(stored.resolvedAt !== undefined ? { resolvedAt: stored.resolvedAt } : {}),
  };
}

function extractContinueInstruction(actions: readonly ButlerProposedActionSpec[]): string | null {
  for (const spec of actions) {
    if (spec.action === 'continue_turn') {
      const parsed = ContinueTurnPayloadSchema.safeParse(spec.payload);
      if (parsed.success) return parsed.data.instruction;
    }
  }
  return null;
}

export class ButlerActionExecutor {
  private stepSeq = 0;

  constructor(private readonly deps: ButlerActionExecutorDeps) {}

  proposeConfirmation(
    entryId: string,
    input: ProposeButlerConfirmationInput,
  ): { readonly confirmationId: string; readonly status: 'pending' } {
    if (input.actions.length === 0 || input.actions.length > 10) {
      throw new Error('butler_confirm(op="propose") requires between 1 and 10 actions.');
    }
    for (const spec of input.actions) {
      if (spec.action === 'continue_turn') {
        const parsed = ContinueTurnPayloadSchema.safeParse(spec.payload);
        if (!parsed.success) {
          throw new Error(
            'Invalid payload for "continue_turn". Expected schema: { instruction: string }',
          );
        }
      } else {
        validateButlerAction(spec.action, spec.payload);
      }
    }

    const stored = this.deps.confirmationRepo.insert({
      entryId,
      title: input.title.trim(),
      summary: input.summary.trim(),
      confirmLabel: input.confirmLabel?.trim() || '确认执行',
      cancelLabel: input.cancelLabel?.trim() || '先不处理',
      actions: input.actions,
    });
    const publicCard = toPublic(stored);
    const entrySeq = this.deps.entryRepo.findById(entryId)?.seq;
    const latestNotifiableSeq = entrySeq ? this.deps.onNotifiableEntry?.(entrySeq) : undefined;
    this.deps.eventBus.publish({
      type: 'butler_confirmation_upserted',
      confirmation: publicCard,
      ...(latestNotifiableSeq !== undefined ? { latestNotifiableSeq } : {}),
    });
    return { confirmationId: publicCard.id, status: 'pending' };
  }

  async resolveByButton(
    confirmationId: string,
    decision: 'confirmed' | 'dismissed',
  ): Promise<ResolveButlerConfirmationResponse> {
    const existing = this.deps.confirmationRepo.findById(confirmationId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Confirmation not found: ${confirmationId}`);
    }
    if (existing.status !== 'pending') {
      throw new AppError(
        409,
        'BUTLER_CONFIRMATION_RESOLVED',
        `Confirmation "${confirmationId}" is already ${existing.status}`,
      );
    }

    if (decision === 'dismissed') {
      const updated = this.deps.confirmationRepo.markResolved(
        confirmationId,
        'dismissed',
        '已取消',
        null,
      )!;
      const card = toPublic(updated);
      this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
      return { confirmation: card };
    }

    const continueInstruction = extractContinueInstruction(existing.actions);
    if (continueInstruction !== null) {
      const activeSegId = this.deps.getActiveSegmentId();
      const updated = this.deps.confirmationRepo.markResolved(
        confirmationId,
        'confirmed',
        '已确认，正在按方案执行',
        activeSegId,
      )!;
      const card = toPublic(updated);
      this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
      const followUpEntry = await this.deps.triggerContinuationTurn(card, continueInstruction);
      return { confirmation: card, ...(followUpEntry ? { followUpEntry } : {}) };
    }

    const { ok, results, steps, entityRefs, errorMessage } = await this.runDeterministicActions(
      existing.actions,
    );
    if (!ok) {
      const note = `执行失败：${errorMessage ?? '未知错误'}`.slice(0, 240);
      const updated = this.deps.confirmationRepo.markResolved(
        confirmationId,
        'failed',
        note,
        null,
      )!;
      const card = toPublic(updated);
      this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
      return { confirmation: card };
    }

    const updated = this.deps.confirmationRepo.markResolved(
      confirmationId,
      'confirmed',
      '已按方案执行完成',
      null,
    )!;
    const card = toPublic(updated);
    this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });

    const sourceEntry = this.deps.entryRepo.findById(existing.entryId);
    const segId =
      sourceEntry?.role === 'assistant'
        ? sourceEntry.segmentId
        : (this.deps.segmentRepo.findActive()?.id ?? '');
    const now = Date.now();
    const followUpEntry = this.deps.entryRepo.insertAssistant({
      segmentId: segId,
      provider: sourceEntry?.role === 'assistant' ? sourceEntry.provider : 'codex',
      modelId: sourceEntry?.role === 'assistant' ? sourceEntry.modelId : '',
      thinkingLevel: sourceEntry?.role === 'assistant' ? sourceEntry.thinkingLevel : 'high',
      status: 'completed',
      bubbles: [
        {
          id: `bconf_${confirmationId}`,
          text: results.length > 0 ? '已按确认方案执行完成。' : '已确认。',
        },
      ],
      steps,
      entityRefs,
      createdAt: now,
      completedAt: now,
    });
    this.deps.onNotifiableEntry?.(followUpEntry.seq);
    this.deps.eventBus.publish({ type: 'butler_entry_created', entry: followUpEntry });
    return { confirmation: card, followUpEntry };
  }

  async resolveByButlerTool(
    _activeEntryId: string,
    activeSegmentId: string | null,
    input: ResolveButlerConfirmationByToolInput,
  ): Promise<unknown> {
    const existing = this.deps.confirmationRepo.findById(input.confirmationId);
    if (!existing) {
      throw new Error(`Confirmation not found: "${input.confirmationId}"`);
    }
    if (existing.status !== 'pending') {
      throw new Error(`Confirmation "${input.confirmationId}" is already ${existing.status}`);
    }

    if (input.decision === 'dismissed') {
      const updated = this.deps.confirmationRepo.markResolved(
        existing.id,
        'dismissed',
        input.resolvedNote ?? '已取消',
        activeSegmentId,
      )!;
      const card = toPublic(updated);
      this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
      return { confirmationId: card.id, status: 'dismissed' };
    }

    const shouldExecute =
      input.execute !== false && extractContinueInstruction(existing.actions) === null;
    if (!shouldExecute) {
      const updated = this.deps.confirmationRepo.markResolved(
        existing.id,
        'confirmed',
        input.resolvedNote ?? '已按指令确认',
        activeSegmentId,
      )!;
      const card = toPublic(updated);
      this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
      return { confirmationId: card.id, status: 'confirmed' };
    }

    const execOut = await this.runDeterministicActions(existing.actions);
    if (!execOut.ok) {
      const updated = this.deps.confirmationRepo.markResolved(
        existing.id,
        'failed',
        `执行失败：${execOut.errorMessage ?? '未知错误'}`.slice(0, 240),
        activeSegmentId,
      )!;
      this.deps.eventBus.publish({
        type: 'butler_confirmation_upserted',
        confirmation: toPublic(updated),
      });
      throw new Error(execOut.errorMessage ?? 'Failed to execute confirmed actions');
    }

    if (execOut.entityRefs.length > 0) {
      this.deps.attachEntityRefsToActiveTurn(execOut.entityRefs);
    }
    const updated = this.deps.confirmationRepo.markResolved(
      existing.id,
      'confirmed',
      input.resolvedNote ?? '已按指令执行完成',
      activeSegmentId,
    )!;
    const card = toPublic(updated);
    this.deps.eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: card });
    return {
      confirmationId: card.id,
      status: 'confirmed',
      results: execOut.results,
      entityRefs: execOut.entityRefs,
    };
  }

  private async runDeterministicActions(actions: readonly ButlerProposedActionSpec[]): Promise<{
    readonly ok: boolean;
    readonly results: unknown[];
    readonly steps: ButlerActivityStep[];
    readonly entityRefs: ButlerEntityRef[];
    readonly errorMessage?: string;
  }> {
    const actionDeps = this.deps.getActionDeps();
    const results: unknown[] = [];
    const steps: ButlerActivityStep[] = [];
    let entityRefs: ButlerEntityRef[] = [];

    for (const spec of actions) {
      const startedAt = Date.now();
      const stepId = `bexec_${++this.stepSeq}_${startedAt.toString(36)}`;
      const label = formatButlerActionStep(spec.action, spec.payload);
      try {
        const out = await executeButlerAction(actionDeps, spec.action, spec.payload);
        if (out.unwatchWorkflowRunId) {
          this.deps.watchService?.unwatchWorkflowRun(out.unwatchWorkflowRunId);
        }
        if (out.unwatchTargets) {
          for (const t of out.unwatchTargets) {
            this.deps.watchService?.unwatch(t.kind, t.id);
          }
        }
        if (out.clearSessionWatchTurnId) {
          this.deps.watchService?.clearSessionWatchTurnId(out.clearSessionWatchTurnId);
        }
        if (out.watchTargets && out.watchTargets.length > 0) {
          this.deps.watchService?.watch(out.watchTargets);
        }
        results.push(out.result);
        steps.push({
          id: stepId,
          toolName: 'izzy_execute',
          label,
          status: 'done',
          startedAt,
          completedAt: Date.now(),
        });
        if (out.entityRefs && out.entityRefs.length > 0) {
          entityRefs = mergeEntityRefs(entityRefs, out.entityRefs);
        }
      } catch (err) {
        steps.push({
          id: stepId,
          toolName: 'izzy_execute',
          label,
          status: 'error',
          startedAt,
          completedAt: Date.now(),
        });
        return {
          ok: false,
          results,
          steps,
          entityRefs,
          errorMessage: err instanceof Error ? err.message : 'Action execution failed',
        };
      }
    }

    return { ok: true, results, steps, entityRefs };
  }
}

export { toPublicButlerConfirmation };
