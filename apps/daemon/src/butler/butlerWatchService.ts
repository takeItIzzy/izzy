import type { ButlerEntityRef, TurnStatus, WorkflowRun, WorkflowRunStatus } from '@izzy/shared';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { mergeEntityRefs } from './butlerStepFormatter';

export const REPLY_SUMMARY_MAX_CHARS = 16_000;
const REPORTABLE_WORKFLOW_STATUSES = new Set<WorkflowRunStatus>([
  'completed',
  'error',
  'waiting_input',
  'paused_limit',
  'stopped_without_handoff',
]);

const WORKFLOW_STATUS_LABEL: Record<WorkflowRunStatus, string> = {
  draft: '草稿',
  running: '运行中',
  waiting_input: '等待输入/确认',
  paused: '已暂停',
  paused_limit: '达到循环上限',
  error: '执行异常',
  stopped_without_handoff: '未交接已停止',
  completed: '已完成',
};

export type ButlerWatchTarget =
  | {
      readonly kind: 'session';
      readonly sessionId: string;
      readonly workspaceId: string;
      readonly title: string;
      readonly turnId?: string;
      readonly skipTurnId?: string;
    }
  | {
      readonly kind: 'workflow_run';
      readonly runId: string;
      readonly workspaceId: string;
      readonly name: string;
    };

interface SessionWatch {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title: string;
  turnId?: string;
  skipTurnId?: string;
}

interface WorkflowWatch {
  readonly runId: string;
  readonly workspaceId: string;
  readonly name: string;
  lastNotifiedKey?: string;
}

interface CompletionNotice {
  readonly text: string;
  readonly entityRefs: readonly ButlerEntityRef[];
}

export interface ButlerActiveWatchSnapshot {
  readonly kind: 'session' | 'workflow_run';
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
}

export interface ButlerWatchServiceDeps {
  readonly eventBus: EventBus;
  readonly isButlerRunning: () => boolean;
  readonly triggerCallbackTurn: (prompt: string, entityRefs: readonly ButlerEntityRef[]) => void;
}

function clipText(text: string, maxChars: number): { readonly text: string; readonly truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return { text: trimmed, truncated: false };
  return { text: `${trimmed.slice(0, maxChars)}\n…（内容较长，已截断）`, truncated: true };
}

const MAX_CLAIMED_KEYS = 200;

function buildWorkflowWatchDedupeKey(run: WorkflowRun): string {
  return `${run.status}:${run.currentNodeId ?? ''}:${run.pendingQuestionPrompt ?? ''}:${run.errorMessage ?? ''}`;
}

function recordBoundedKey(set: Set<string>, key: string): void {
  if (set.has(key)) {
    set.delete(key);
  }
  set.add(key);
  while (set.size > MAX_CLAIMED_KEYS) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

export class ButlerWatchService {
  private readonly watchedSessions = new Map<string, SessionWatch>();
  private readonly watchedWorkflows = new Map<string, WorkflowWatch>();
  private readonly claimedSessionTurns = new Set<string>();
  private readonly claimedWorkflowEvents = new Set<string>();
  private readonly pendingNotices: CompletionNotice[] = [];
  private drainTimer: NodeJS.Immediate | null = null;
  private disposed = false;
  private readonly unsubscribeEvents: () => void;

  constructor(private readonly deps: ButlerWatchServiceDeps) {
    this.unsubscribeEvents = deps.eventBus.subscribe((event) => {
      if (event.type === 'workflow_run_upserted') {
        this.onWorkflowRunUpserted(event.run);
      } else if (event.type === 'workflow_runs_batch_upserted') {
        for (const run of event.runs) {
          this.onWorkflowRunUpserted(run);
        }
      } else if (event.type === 'workflow_run_deleted') {
        this.watchedWorkflows.delete(event.runId);
      }
    });
  }

  watch(targets: readonly ButlerWatchTarget[] | undefined): void {
    if (this.disposed || !targets || targets.length === 0) return;
    for (const target of targets) {
      if (target.kind === 'session') {
        this.watchedSessions.set(target.sessionId, {
          sessionId: target.sessionId,
          workspaceId: target.workspaceId,
          title: target.title,
          ...(target.turnId ? { turnId: target.turnId } : {}),
          ...(target.skipTurnId ? { skipTurnId: target.skipTurnId } : {}),
        });
      } else {
        this.watchedWorkflows.set(target.runId, {
          runId: target.runId,
          workspaceId: target.workspaceId,
          name: target.name,
        });
      }
    }
  }

  unwatchWorkflowRun(runId: string | undefined): void {
    if (!runId) return;
    this.watchedWorkflows.delete(runId);
  }

  listActiveWatches(): readonly ButlerActiveWatchSnapshot[] {
    const snapshots: ButlerActiveWatchSnapshot[] = [];
    for (const watch of this.watchedSessions.values()) {
      snapshots.push({
        kind: 'session',
        id: watch.sessionId,
        workspaceId: watch.workspaceId,
        title: watch.title,
      });
    }
    for (const watch of this.watchedWorkflows.values()) {
      snapshots.push({
        kind: 'workflow_run',
        id: watch.runId,
        workspaceId: watch.workspaceId,
        title: watch.name,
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
      return;
    }
    if (watch.turnId && opts.turnId !== watch.turnId) return;

    this.watchedSessions.delete(opts.sessionId);
    if (opts.finalStatus === 'interrupted') return;

    const statusLabel = opts.finalStatus === 'completed' ? '已完成' : '执行失败';
    const lines = [
      `- 类型：异步会话`,
      `- 标题：「${watch.title}」（sessionId=${opts.sessionId}, workspaceId=${opts.workspaceId}）`,
      `- 结果：${statusLabel}`,
    ];
    if (opts.errorMessage) {
      lines.push(`- 错误信息：${clipText(opts.errorMessage, 800).text}`);
    }
    if (opts.replySummary.trim()) {
      const clipped = clipText(opts.replySummary, REPLY_SUMMARY_MAX_CHARS);
      lines.push(`- 最终回复摘要：\n${clipped.text}`);
      if (clipped.truncated) {
        lines.push(
          `（如需查看后续完整内容，可调用 izzy_query({ scope: "session_detail", id: "${opts.sessionId}", filter: { tailTurns: 1, charOffset: ${REPLY_SUMMARY_MAX_CHARS} } })）`,
        );
      }
    }
    if (opts.artifactIds.length > 0) {
      lines.push(`- 产生产物数量：${opts.artifactIds.length}`);
    }

    recordBoundedKey(this.claimedSessionTurns, `${opts.sessionId}:${opts.turnId}`);
    this.pendingNotices.push({
      text: lines.join('\n'),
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
    this.claimedSessionTurns.clear();
    this.claimedWorkflowEvents.clear();
    this.pendingNotices.length = 0;
    this.unsubscribeEvents();
  }

  private onWorkflowRunUpserted(run: WorkflowRun): void {
    if (this.disposed) return;
    const watch = this.watchedWorkflows.get(run.id);
    if (!watch) return;

    if (run.status === 'running') {
      watch.lastNotifiedKey = undefined;
      return;
    }
    if (!REPORTABLE_WORKFLOW_STATUSES.has(run.status)) return;

    const dedupeKey = buildWorkflowWatchDedupeKey(run);
    if (watch.lastNotifiedKey === dedupeKey) return;
    watch.lastNotifiedKey = dedupeKey;
    if (run.status === 'completed') {
      this.watchedWorkflows.delete(run.id);
    }

    recordBoundedKey(this.claimedWorkflowEvents, `${run.id}:${dedupeKey}`);
    const label = WORKFLOW_STATUS_LABEL[run.status] ?? run.status;
    const lines = [
      `- 类型：工作流运行`,
      `- 名称：「${run.name}」（runId=${run.id}, workspaceId=${run.workspaceId}）`,
      `- 当前状态：${label}`,
    ];
    if (run.pendingQuestionPrompt) {
      lines.push(`- 待处理问题：${clipText(run.pendingQuestionPrompt, 800).text}`);
    }
    if (run.errorMessage) {
      lines.push(`- 错误信息：${clipText(run.errorMessage, 800).text}`);
    }
    if (run.currentNodeId) {
      const node = run.graph.nodes.find((n) => n.id === run.currentNodeId);
      if (node) lines.push(`- 当前节点：${node.title}`);
    }

    this.pendingNotices.push({
      text: lines.join('\n'),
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
    const prompt = [
      '<delegated_task_completed>',
      batch.map((n) => n.text).join('\n\n'),
      '</delegated_task_completed>',
      '',
      '以上是你之前异步派发并自动订阅的任务状态更新。请用自然、简短、无内部术语的中文直接向用户汇报关键结论或需要用户介入的事项（不要露出内部 ID 或工具名）；如需核对完整详情，可再按需调用 `izzy_query`。',
    ].join('\n');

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
