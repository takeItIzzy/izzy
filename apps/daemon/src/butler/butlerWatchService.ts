import {
  parseWorkflowNodeRunLink,
  type ButlerEntityRef,
  type ButlerWatchMode,
  type ButlerWatchTargetKind,
  type PendingUserInputRequest,
  type TurnStatus,
  type WorkflowRun,
} from '@izzy/shared';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { mergeEntityRefs } from './butlerStepFormatter';
import {
  buildDrainCallbackPrompt,
  buildWorkflowRunInspectionContext,
  buildWorkflowWatchDedupeKey,
  formatSessionSettledNotice,
  formatSessionUserInputNotice,
  formatWorkflowUpdateNotice,
  hydrateWatchesFromRepo,
  INHERITED_CHILD_REPORTABLE_STATUSES,
  recordBoundedKey,
  REPLY_SUMMARY_MAX_CHARS,
  REPORTABLE_WORKFLOW_STATUSES,
  resolveEffectiveWorkflowWatch,
  WORKFLOW_STATUS_LABEL,
  type SessionWatchState,
  type WorkflowWatchState,
} from './butlerWatchFormatter';
import type { ButlerWatchRepo } from './repos/butlerWatchRepo';

export { REPLY_SUMMARY_MAX_CHARS };

export type ButlerWatchTarget =
  | {
      readonly kind: 'session';
      readonly sessionId: string;
      readonly workspaceId: string;
      readonly title: string;
      readonly mode?: ButlerWatchMode;
      readonly guidance?: string;
      readonly turnId?: string;
      readonly skipTurnId?: string;
    }
  | {
      readonly kind: 'workflow_run';
      readonly runId: string;
      readonly workspaceId: string;
      readonly name: string;
      readonly mode?: ButlerWatchMode;
      readonly guidance?: string;
    };

interface CompletionNotice {
  readonly text: string;
  readonly mode: ButlerWatchMode;
  readonly entityRefs: readonly ButlerEntityRef[];
}

export interface ButlerActiveWatchSnapshot {
  readonly kind: ButlerWatchTargetKind;
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ButlerWatchServiceDeps {
  readonly eventBus: EventBus;
  readonly isButlerRunning: () => boolean;
  readonly triggerCallbackTurn: (prompt: string, entityRefs: readonly ButlerEntityRef[]) => void;
  readonly watchRepo?: ButlerWatchRepo;
  readonly sessionRepo?: SessionRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly artifactRepo?: ArtifactRepo;
  readonly getPendingUserInput?: (sessionId: string) => PendingUserInputRequest | null;
}

export class ButlerWatchService {
  private readonly watchedSessions = new Map<string, SessionWatchState>();
  private readonly watchedWorkflows = new Map<string, WorkflowWatchState>();
  private readonly childLastNotifiedKeys = new Map<string, string>();
  private readonly claimedSessionTurns = new Set<string>();
  private readonly claimedWorkflowEvents = new Set<string>();
  private readonly pendingNotices: CompletionNotice[] = [];
  private drainTimer: NodeJS.Immediate | null = null;
  private disposed = false;
  private readonly unsubscribeEvents: () => void;

  constructor(private readonly deps: ButlerWatchServiceDeps) {
    hydrateWatchesFromRepo({
      watchRepo: deps.watchRepo,
      sessionRepo: deps.sessionRepo,
      workflowRunRepo: deps.workflowRunRepo,
      watchedSessions: this.watchedSessions,
      watchedWorkflows: this.watchedWorkflows,
    });
    this.unsubscribeEvents = deps.eventBus.subscribe((event) => {
      if (event.type === 'workflow_run_upserted') {
        this.onWorkflowRunUpserted(event.run);
      } else if (event.type === 'workflow_runs_batch_upserted') {
        for (const run of event.runs) this.onWorkflowRunUpserted(run);
      } else if (event.type === 'workflow_run_deleted') {
        this.childLastNotifiedKeys.delete(event.runId);
        this.unwatch('workflow_run', event.runId);
      } else if (event.type === 'workspace_deleted') {
        this.onWorkspaceDeleted(event.workspaceId);
      } else if (event.type === 'user_input_updated') {
        this.onUserInputUpdated(event.sessionId, event.pending);
      }
    });
  }

  watch(targets: readonly ButlerWatchTarget[] | undefined): void {
    if (this.disposed || !targets || targets.length === 0) return;
    const now = Date.now();
    for (const target of targets) {
      if (target.kind === 'session') {
        const existing = this.watchedSessions.get(target.sessionId);
        const mode: ButlerWatchMode = target.mode ?? existing?.mode ?? 'notify';
        const guidance = target.guidance !== undefined ? target.guidance : existing?.guidance;
        const watch: SessionWatchState = {
          sessionId: target.sessionId,
          workspaceId: target.workspaceId,
          title: target.title,
          mode,
          ...(guidance !== undefined ? { guidance } : {}),
          ...(target.turnId ? { turnId: target.turnId } : {}),
          ...(target.skipTurnId ? { skipTurnId: target.skipTurnId } : {}),
          ...(existing?.lastNotifiedKey ? { lastNotifiedKey: existing.lastNotifiedKey } : {}),
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        this.watchedSessions.set(target.sessionId, watch);
        this.deps.watchRepo?.upsert({
          targetKind: 'session',
          targetId: watch.sessionId,
          workspaceId: watch.workspaceId,
          title: watch.title,
          mode: watch.mode,
          guidance: watch.guidance ?? null,
          turnId: watch.turnId ?? null,
          skipTurnId: watch.skipTurnId ?? null,
          lastNotifiedKey: watch.lastNotifiedKey ?? null,
          now,
        });
      } else {
        const existing = this.watchedWorkflows.get(target.runId);
        const mode: ButlerWatchMode = target.mode ?? existing?.mode ?? 'notify';
        const guidance = target.guidance !== undefined ? target.guidance : existing?.guidance;
        const watch: WorkflowWatchState = {
          runId: target.runId,
          workspaceId: target.workspaceId,
          name: target.name,
          mode,
          ...(guidance !== undefined ? { guidance } : {}),
          ...(existing?.lastNotifiedKey ? { lastNotifiedKey: existing.lastNotifiedKey } : {}),
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        this.watchedWorkflows.set(target.runId, watch);
        this.deps.watchRepo?.upsert({
          targetKind: 'workflow_run',
          targetId: watch.runId,
          workspaceId: watch.workspaceId,
          title: watch.name,
          mode: watch.mode,
          guidance: watch.guidance ?? null,
          lastNotifiedKey: watch.lastNotifiedKey ?? null,
          now,
        });
      }
    }
  }

  unwatch(kind: ButlerWatchTargetKind, id: string | undefined): boolean {
    if (!id) return false;
    const deletedMem =
      kind === 'session' ? this.watchedSessions.delete(id) : this.watchedWorkflows.delete(id);
    const deletedDb = this.deps.watchRepo?.delete(kind, id) ?? false;
    return deletedMem || deletedDb;
  }

  unwatchWorkflowRun(runId: string | undefined): void {
    this.unwatch('workflow_run', runId);
  }

  clearSessionWatchTurnId(sessionId: string): void {
    const watch = this.watchedSessions.get(sessionId);
    if (!watch) return;
    watch.turnId = undefined;
    watch.updatedAt = Date.now();
    this.deps.watchRepo?.updateTurnTracking('session', sessionId, { turnId: null }, watch.updatedAt);
  }

  isSessionCoveredByWorkflowWatch(
    sessionId: string,
  ): { readonly runId: string; readonly mode: ButlerWatchMode } | null {
    const ses = this.deps.sessionRepo?.findById(sessionId);
    if (!ses || ses.kind !== 'workflow_node') return null;
    const link = parseWorkflowNodeRunLink(ses.workflowNodeRunId);
    if (!link) return null;
    const run = this.deps.workflowRunRepo?.findById(link.runId);
    if (run) {
      const eff = resolveEffectiveWorkflowWatch(run, this.watchedWorkflows, this.deps.workflowRunRepo);
      return eff ? { runId: eff.watch.runId, mode: eff.watch.mode } : null;
    }
    const direct = this.watchedWorkflows.get(link.runId);
    return direct ? { runId: direct.runId, mode: direct.mode } : null;
  }

  listActiveWatches(): readonly ButlerActiveWatchSnapshot[] {
    const snapshots: ButlerActiveWatchSnapshot[] = [];
    for (const w of this.watchedSessions.values()) {
      snapshots.push({
        kind: 'session',
        id: w.sessionId,
        workspaceId: w.workspaceId,
        title: w.title,
        mode: w.mode,
        ...(w.guidance !== undefined ? { guidance: w.guidance } : {}),
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      });
    }
    for (const w of this.watchedWorkflows.values()) {
      snapshots.push({
        kind: 'workflow_run',
        id: w.runId,
        workspaceId: w.workspaceId,
        title: w.name,
        mode: w.mode,
        ...(w.guidance !== undefined ? { guidance: w.guidance } : {}),
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      });
    }
    return snapshots;
  }

  hasClaimedSessionTurn(sessionId: string, turnId: string): boolean {
    return this.claimedSessionTurns.has(`${sessionId}:${turnId}`);
  }

  hasClaimedWorkflowUpdate(run: WorkflowRun): boolean {
    return this.claimedWorkflowEvents.has(`${run.id}:${buildWorkflowWatchDedupeKey(run)}`);
  }

  onSessionTurnSettled(opts: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly turnId: string;
    readonly finalStatus: TurnStatus;
    readonly replySummary: string;
    readonly artifactIds: readonly string[];
    readonly errorMessage?: string;
  }): void {
    if (this.disposed) return;
    const watch = this.watchedSessions.get(opts.sessionId);
    if (!watch) return;

    if (watch.skipTurnId && opts.turnId === watch.skipTurnId) {
      watch.skipTurnId = undefined;
      watch.updatedAt = Date.now();
      this.deps.watchRepo?.updateTurnTracking('session', opts.sessionId, { skipTurnId: null }, watch.updatedAt);
      return;
    }
    if (watch.turnId && opts.turnId !== watch.turnId) return;

    if (this.deps.getPendingUserInput?.(opts.sessionId)) {
      watch.turnId = undefined;
      watch.updatedAt = Date.now();
      this.deps.watchRepo?.updateTurnTracking('session', opts.sessionId, { turnId: null }, watch.updatedAt);
      return;
    }

    this.unwatch('session', opts.sessionId);
    if (opts.finalStatus === 'interrupted') return;

    const statusLabel = opts.finalStatus === 'completed' ? '已完成' : '执行失败';
    recordBoundedKey(this.claimedSessionTurns, `${opts.sessionId}:${opts.turnId}`);
    this.pendingNotices.push({
      text: formatSessionSettledNotice({
        sessionId: opts.sessionId,
        workspaceId: opts.workspaceId,
        title: watch.title,
        mode: watch.mode,
        guidance: watch.guidance,
        finalStatus: opts.finalStatus,
        replySummary: opts.replySummary,
        artifactIds: opts.artifactIds,
        errorMessage: opts.errorMessage,
        artifactRepo: this.deps.artifactRepo,
      }),
      mode: watch.mode,
      entityRefs: [
        {
          kind: 'session',
          id: opts.sessionId,
          title: watch.title,
          subtitle: `会话 · ${statusLabel}`,
          workspaceId: opts.workspaceId,
        },
      ],
    });
    this.scheduleDrain();
  }

  onButlerIdle(): void {
    this.scheduleDrain();
  }

  dispose(): void {
    this.disposed = true;
    if (this.drainTimer) {
      clearImmediate(this.drainTimer);
      this.drainTimer = null;
    }
    this.watchedSessions.clear();
    this.watchedWorkflows.clear();
    this.childLastNotifiedKeys.clear();
    this.claimedSessionTurns.clear();
    this.claimedWorkflowEvents.clear();
    this.pendingNotices.length = 0;
    this.unsubscribeEvents();
  }

  private onWorkspaceDeleted(workspaceId: string): void {
    for (const [sid, w] of this.watchedSessions) {
      if (w.workspaceId === workspaceId) this.watchedSessions.delete(sid);
    }
    for (const [rid, w] of this.watchedWorkflows) {
      if (w.workspaceId === workspaceId) this.watchedWorkflows.delete(rid);
    }
    this.deps.watchRepo?.deleteByWorkspace(workspaceId);
  }

  private onUserInputUpdated(sessionId: string, pending: PendingUserInputRequest | null): void {
    if (this.disposed || !pending) return;
    const watch = this.watchedSessions.get(sessionId);
    if (!watch || this.isSessionCoveredByWorkflowWatch(sessionId)) return;

    const dedupeKey = `${sessionId}:uin:${pending.requestId}`;
    if (watch.lastNotifiedKey === dedupeKey) return;
    watch.lastNotifiedKey = dedupeKey;
    watch.updatedAt = Date.now();
    this.deps.watchRepo?.updateLastNotifiedKey('session', sessionId, dedupeKey, watch.updatedAt);

    this.pendingNotices.push({
      text: formatSessionUserInputNotice({
        sessionId,
        workspaceId: watch.workspaceId,
        title: watch.title,
        mode: watch.mode,
        guidance: watch.guidance,
        pending,
      }),
      mode: watch.mode,
      entityRefs: [
        {
          kind: 'session',
          id: sessionId,
          title: watch.title,
          subtitle: '会话 · 等待回答',
          workspaceId: watch.workspaceId,
        },
      ],
    });
    this.scheduleDrain();
  }

  private onWorkflowRunUpserted(run: WorkflowRun): void {
    if (this.disposed) return;
    const resolved = resolveEffectiveWorkflowWatch(
      run,
      this.watchedWorkflows,
      this.deps.workflowRunRepo,
    );
    if (!resolved) return;
    const { watch, inherited } = resolved;

    if (run.status === 'running') {
      if (inherited) {
        this.childLastNotifiedKeys.delete(run.id);
      } else {
        watch.lastNotifiedKey = undefined;
        watch.updatedAt = Date.now();
        this.deps.watchRepo?.updateLastNotifiedKey('workflow_run', run.id, null, watch.updatedAt);
      }
      return;
    }

    const reportable = inherited ? INHERITED_CHILD_REPORTABLE_STATUSES : REPORTABLE_WORKFLOW_STATUSES;
    if (!reportable.has(run.status)) return;

    const dedupeKey = buildWorkflowWatchDedupeKey(run);
    const prevKey = inherited ? this.childLastNotifiedKeys.get(run.id) : watch.lastNotifiedKey;
    if (prevKey === dedupeKey) return;

    if (inherited) {
      this.childLastNotifiedKeys.set(run.id, dedupeKey);
    } else {
      watch.lastNotifiedKey = dedupeKey;
      watch.updatedAt = Date.now();
      this.deps.watchRepo?.updateLastNotifiedKey('workflow_run', run.id, dedupeKey, watch.updatedAt);
      if (run.status === 'completed') {
        this.unwatch('workflow_run', run.id);
      }
    }

    recordBoundedKey(this.claimedWorkflowEvents, `${run.id}:${dedupeKey}`);
    const label = WORKFLOW_STATUS_LABEL[run.status] ?? run.status;
    const inspection = buildWorkflowRunInspectionContext(run, {
      artifactRepo: this.deps.artifactRepo,
      getPendingUserInput: this.deps.getPendingUserInput,
    });

    this.pendingNotices.push({
      text: formatWorkflowUpdateNotice({
        run,
        mode: watch.mode,
        guidance: watch.guidance,
        ...(inherited ? { inheritedFromRunId: watch.runId } : {}),
        inspection,
      }),
      mode: watch.mode,
      entityRefs: [
        {
          kind: 'workflow_run',
          id: run.id,
          title: run.name,
          subtitle: `工作流 · ${label}`,
          workspaceId: run.workspaceId,
        },
      ],
    });
    this.scheduleDrain();
  }

  private scheduleDrain(): void {
    if (this.disposed || this.drainTimer || this.pendingNotices.length === 0) return;
    this.drainTimer = setImmediate(() => {
      this.drainTimer = null;
      this.drain();
    });
    this.drainTimer.unref();
  }

  private drain(): void {
    if (this.disposed || this.pendingNotices.length === 0 || this.deps.isButlerRunning()) return;
    const batch = this.pendingNotices.splice(0);
    let entityRefs: ButlerEntityRef[] = [];
    for (const notice of batch) {
      entityRefs = mergeEntityRefs(entityRefs, notice.entityRefs);
    }
    const prompt = buildDrainCallbackPrompt(batch);

    try {
      this.deps.triggerCallbackTurn(prompt, entityRefs);
    } catch (err) {
      if (err instanceof AppError && err.code === 'BUTLER_ALREADY_RUNNING') {
        this.pendingNotices.unshift(...batch);
        return;
      }
      console.error('[butler] failed to dispatch completion callback turn:', err);
    }
  }
}
