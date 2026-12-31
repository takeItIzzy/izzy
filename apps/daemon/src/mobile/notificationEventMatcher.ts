import {
  TASK_STATUS_LABELS,
  isSessionActivelyBoundToWorkflow,
  parseWorkflowNodeRunLink,
  type ServerWsEvent,
  type Session,
  type Task,
  type TaskStatus,
  type WorkflowRun,
} from '@izzy/shared';
import type { ButlerWatchService } from '../butler/butlerWatchService';
import type { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TaskRepo } from '../db/repos/taskRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';

export interface PushNotificationPayload {
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly tag: string;
}

export interface MatchedNotification {
  readonly targetId: string;
  readonly reason: string;
  readonly payload: PushNotificationPayload;
}

interface WorkflowSnapshot {
  readonly status: WorkflowRun['status'];
  readonly currentNodeId: string | null;
  readonly lastTraversedEdgeId: string | null;
}

const MAX_TRACKED_BUTLER_CONFIRM_ENTRIES = 200;
const WORKFLOW_STATUS_LABELS: Partial<Record<WorkflowRun['status'], string>> = {
  waiting_input: '等待确认',
  paused_limit: '已达轮次上限',
  stopped_without_handoff: '节点未交接停止',
  error: '执行异常',
  completed: '已完成',
};

function clipText(raw: string, maxChars = 120): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars - 1)}…`;
}

function recordBounded(set: Set<string>, value: string, maxSize: number): void {
  if (set.has(value)) set.delete(value);
  set.add(value);
  while (set.size > maxSize) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

export interface NotificationEventMatcherDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly taskRepo?: TaskRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly butlerEntryRepo?: ButlerEntryRepo;
  readonly butlerWatch?: Pick<
    ButlerWatchService,
    'hasClaimedSessionTurn' | 'hasClaimedWorkflowUpdate'
  >;
}

export class NotificationEventMatcher {
  private readonly workflowSnapshots = new Map<string, WorkflowSnapshot>();
  private readonly taskStatuses = new Map<string, TaskStatus>();
  private readonly butlerPendingConfirmEntries = new Set<string>();

  constructor(private readonly deps: NotificationEventMatcherDeps) {
    for (const run of deps.workflowRunRepo?.listAll() ?? []) {
      this.workflowSnapshots.set(run.id, {
        status: run.status,
        currentNodeId: run.currentNodeId,
        lastTraversedEdgeId: run.lastTraversedEdgeId,
      });
    }
    for (const task of deps.taskRepo?.listAll() ?? []) {
      this.taskStatuses.set(task.id, task.status);
    }
  }

  clear(): void {
    this.workflowSnapshots.clear();
    this.taskStatuses.clear();
    this.butlerPendingConfirmEntries.clear();
  }

  match(event: ServerWsEvent): MatchedNotification[] {
    switch (event.type) {
      case 'user_input_updated':
        return this.matchUserInput(event);
      case 'turn_finished':
        return this.matchTurnFinished(event);
      case 'workflow_run_deleted':
        this.workflowSnapshots.delete(event.runId);
        return [];
      case 'workflow_run_upserted':
        return this.matchWorkflowRun(event.run);
      case 'workflow_runs_batch_upserted':
        return event.runs.flatMap((run) => this.matchWorkflowRun(run));
      case 'task_deleted':
        this.taskStatuses.delete(event.taskId);
        return [];
      case 'task_upserted':
        return this.matchTasks([event.task]);
      case 'tasks_batch_updated':
        return this.matchTasks(event.tasks);
      case 'butler_confirmation_upserted':
        return this.matchButlerConfirmation(event);
      case 'butler_entry_patched':
        return this.matchButlerEntryPatched(event);
      case 'share_comment_upserted':
        return this.matchShareComment(event);
      default:
        return [];
    }
  }

  private isActivelyBoundWorkflowNode(session: Session): boolean {
    if (session.kind !== 'workflow_node') return false;
    const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
    if (!link) return false;
    const run = this.deps.workflowRunRepo?.findById(link.runId);
    return isSessionActivelyBoundToWorkflow(session, run);
  }

  private matchUserInput(
    event: Extract<ServerWsEvent, { type: 'user_input_updated' }>,
  ): MatchedNotification[] {
    if (!event.pending) return [];
    const session = this.deps.sessionRepo.findById(event.sessionId);
    if (!session || this.isActivelyBoundWorkflowNode(session)) return [];
    const workspace = this.deps.workspaceRepo.findById(session.workspaceId);
    const firstQuestion = event.pending.questions[0]?.question?.trim();
    return [
      {
        targetId: event.sessionId,
        reason: 'user_input',
        payload: {
          title: workspace ? `${workspace.title} · 待确认` : '需要确认',
          body: clipText(firstQuestion || session.title),
          url: `/?ws=${encodeURIComponent(session.workspaceId)}&ses=${encodeURIComponent(session.id)}`,
          tag: `input-${session.id}`,
        },
      },
    ];
  }

  private matchTurnFinished(
    event: Extract<ServerWsEvent, { type: 'turn_finished' }>,
  ): MatchedNotification[] {
    if (event.status !== 'failed' && event.status !== 'completed') return [];
    const session = this.deps.sessionRepo.findById(event.sessionId);
    if (!session || this.isActivelyBoundWorkflowNode(session)) return [];
    if (this.deps.butlerWatch?.hasClaimedSessionTurn(event.sessionId, event.turnId)) {
      return [];
    }
    const workspace = this.deps.workspaceRepo.findById(session.workspaceId);
    const isFailed = event.status === 'failed';
    const label = isFailed ? '执行失败' : '已完成';
    return [
      {
        targetId: event.sessionId,
        reason: isFailed ? 'turn_failed' : 'turn_completed',
        payload: {
          title: workspace ? `${workspace.title} · ${label}` : label,
          body: clipText(session.title),
          url: `/?ws=${encodeURIComponent(session.workspaceId)}&ses=${encodeURIComponent(session.id)}`,
          tag: `ses-${session.id}`,
        },
      },
    ];
  }

  private matchWorkflowRun(run: WorkflowRun): MatchedNotification[] {
    const prev = this.workflowSnapshots.get(run.id);
    this.workflowSnapshots.set(run.id, {
      status: run.status,
      currentNodeId: run.currentNodeId,
      lastTraversedEdgeId: run.lastTraversedEdgeId,
    });

    if (run.status === 'draft' || run.status === 'paused') return [];
    if (this.deps.butlerWatch?.hasClaimedWorkflowUpdate(run)) return [];

    const url = `/?ws=${encodeURIComponent(run.workspaceId)}&wf=${encodeURIComponent(run.id)}`;
    const tag = `wf-${run.id}`;

    if (prev?.status !== run.status) {
      const statusLabel = WORKFLOW_STATUS_LABELS[run.status];
      if (!statusLabel) return [];
      const lastDoneSummary = this.findLastDoneNodeSummary(run, prev?.currentNodeId ?? null);
      const currentNode = run.currentNodeId
        ? run.graph.nodes.find((n) => n.id === run.currentNodeId)
        : undefined;
      const body =
        run.pendingQuestionPrompt?.trim() ||
        run.errorMessage?.trim() ||
        lastDoneSummary ||
        currentNode?.title ||
        run.goal.trim() ||
        '点击查看工作流进度';
      return [
        {
          targetId: run.id,
          reason: `workflow_${run.status}`,
          payload: {
            title: `${run.name} · ${statusLabel}`,
            body: clipText(body),
            url,
            tag,
          },
        },
      ];
    }

    if (run.status !== 'running' || !prev) return [];
    const edgeAdvanced =
      Boolean(run.lastTraversedEdgeId) && run.lastTraversedEdgeId !== prev.lastTraversedEdgeId;
    const nodeChanged =
      Boolean(run.currentNodeId) &&
      Boolean(prev.currentNodeId) &&
      run.currentNodeId !== prev.currentNodeId;
    if (!edgeAdvanced && !nodeChanged) return [];

    const nextNode = run.currentNodeId
      ? run.graph.nodes.find((n) => n.id === run.currentNodeId)
      : undefined;
    const prevNode = prev.currentNodeId
      ? run.graph.nodes.find((n) => n.id === prev.currentNodeId)
      : undefined;
    const prevSummary = prev.currentNodeId
      ? (run.nodeStates[prev.currentNodeId]?.summary?.trim() ?? '')
      : '';
    const body = prevSummary || (prevNode ? `已完成「${prevNode.title}」` : run.goal.trim());
    return [
      {
        targetId: run.id,
        reason: `workflow_node_${run.currentNodeId ?? run.lastTraversedEdgeId ?? 'step'}`,
        payload: {
          title: `${run.name} · 进入「${nextNode?.title ?? '下一节点'}」`,
          body: clipText(body || '点击查看工作流进度'),
          url,
          tag,
        },
      },
    ];
  }

  private findLastDoneNodeSummary(run: WorkflowRun, prevNodeId: string | null): string {
    if (prevNodeId) {
      const prevSummary = run.nodeStates[prevNodeId]?.summary?.trim();
      if (prevSummary) return prevSummary;
    }
    for (let i = run.graph.nodes.length - 1; i >= 0; i -= 1) {
      const node = run.graph.nodes[i]!;
      const state = run.nodeStates[node.id];
      if (state?.status === 'done' && state.summary.trim()) {
        return state.summary.trim();
      }
    }
    return '';
  }

  private matchTasks(tasks: readonly Task[]): MatchedNotification[] {
    const out: MatchedNotification[] = [];
    for (const task of tasks) {
      const prevStatus = this.taskStatuses.get(task.id);
      this.taskStatuses.set(task.id, task.status);
      if (task.archivedAt !== null) continue;
      if (prevStatus !== undefined && prevStatus !== task.status) {
        const prevLabel = TASK_STATUS_LABELS[prevStatus];
        const nextLabel = TASK_STATUS_LABELS[task.status];
        out.push({
          targetId: task.id,
          reason: `task_status_${task.status}`,
          payload: {
            title: `任务流转 · ${nextLabel}`,
            body: clipText(`「${task.title}」已从${prevLabel}移至${nextLabel}`),
            url: `/?tab=tasks&task=${encodeURIComponent(task.id)}`,
            tag: `task-${task.id}`,
          },
        });
      }
    }
    return out;
  }

  private matchButlerConfirmation(
    event: Extract<ServerWsEvent, { type: 'butler_confirmation_upserted' }>,
  ): MatchedNotification[] {
    const { confirmation } = event;
    if (confirmation.status !== 'pending') return [];
    recordBounded(
      this.butlerPendingConfirmEntries,
      confirmation.entryId,
      MAX_TRACKED_BUTLER_CONFIRM_ENTRIES,
    );
    return [
      {
        targetId: confirmation.id,
        reason: 'butler_confirmation',
        payload: {
          title: '管家 · 待确认',
          body: clipText(confirmation.title || confirmation.summary || '需要确认操作'),
          url: '/?view=butler',
          tag: `butler-confirm-${confirmation.id}`,
        },
      },
    ];
  }

  private matchButlerEntryPatched(
    event: Extract<ServerWsEvent, { type: 'butler_entry_patched' }>,
  ): MatchedNotification[] {
    const nextStatus = event.patch.status;
    if (nextStatus !== 'completed' && nextStatus !== 'failed') return [];

    if (nextStatus === 'failed') {
      this.butlerPendingConfirmEntries.delete(event.entryId);
      const entry = this.deps.butlerEntryRepo?.findById(event.entryId);
      const errorMsg =
        event.patch.errorMessage?.trim() ||
        (entry?.role === 'assistant' ? entry.errorMessage?.trim() : '') ||
        '点击查看详情';
      return [
        {
          targetId: event.entryId,
          reason: 'butler_failed',
          payload: {
            title: '管家 · 执行失败',
            body: clipText(errorMsg),
            url: '/?view=butler',
            tag: `butler-${event.entryId}`,
          },
        },
      ];
    }

    if (this.butlerPendingConfirmEntries.delete(event.entryId)) {
      return [];
    }

    const entry = this.deps.butlerEntryRepo?.findById(event.entryId);
    if (!entry || entry.role !== 'assistant') return [];
    const text = entry.bubbles
      .map((b) => b.text.trim())
      .filter(Boolean)
      .join(' ');
    if (!text) return [];
    return [
      {
        targetId: event.entryId,
        reason: 'butler_completed',
        payload: {
          title: '管家 · 新消息',
          body: clipText(text),
          url: '/?view=butler',
          tag: `butler-${event.entryId}`,
        },
      },
    ];
  }

  private matchShareComment(
    event: Extract<ServerWsEvent, { type: 'share_comment_upserted' }>,
  ): MatchedNotification[] {
    if (!event.comment.unread) return [];
    const workspace = this.deps.workspaceRepo.findById(event.share.workspaceId);
    return [
      {
        targetId: event.comment.id,
        reason: 'share_comment',
        payload: {
          title: workspace ? `${workspace.title} · 新评审评论` : '新评审评论',
          body: clipText(`${event.comment.authorName}: ${event.comment.text}`),
          url: `/?ws=${encodeURIComponent(event.share.workspaceId)}&share=${encodeURIComponent(event.share.id)}&comment=${encodeURIComponent(event.comment.id)}`,
          tag: `share-${event.share.id}`,
        },
      },
    ];
  }
}
