import type { DirtyLruConflictDetails, ServerWsEvent, WorkDirectory } from '@izzy/shared';
import { DaemonApiError } from '@/api/daemonClient';
import type { ProgressStepItem } from '@/components/patterns/StepProgressCard';
import type { PendingAttachment } from '@/lib/attachments';
import type { DraftComposerState, ModelPreference, PendingDirtyLruPrompt } from './storeTypes';

export function isSetupAbortError(err: unknown): boolean {
  if (err instanceof DaemonApiError && err.code === 'WORKSPACE_SETUP_CANCELLED') return true;
  return err instanceof Error && err.name === 'AbortError';
}

export function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const mkAbort = () => {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
  };
  if (signal.aborted) return Promise.reject(mkAbort());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(mkAbort());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export function buildSetupFailurePatch(
  cur: WorkspaceCreationJob,
  err: unknown,
  explicitStage: WorkspaceCreationStepKey | null,
  now: number,
): {
  readonly workspaceCreationJob: WorkspaceCreationJob;
  readonly pendingDirtyLru?: PendingDirtyLruPrompt;
} {
  const message = err instanceof Error ? err.message : '工作区准备失败';
  const code = err instanceof DaemonApiError ? err.code : undefined;
  if (
    err instanceof DaemonApiError &&
    err.code === 'WORKTREE_LRU_DIRTY_BLOCKED' &&
    cur.workspaceId &&
    cur.sessionId
  ) {
    return {
      workspaceCreationJob: {
        ...cur,
        phase: 'error',
        lastErrorCode: code,
        steps: upsertLruStepError(cur.steps, message, now),
      },
      pendingDirtyLru: {
        action: {
          kind: 'create-workspace-setup',
          clientJobId: cur.clientJobId,
          workspaceId: cur.workspaceId,
          sessionId: cur.sessionId,
          text: cur.promptText,
          attachmentIds: cur.uploadedAttachmentIds,
        },
        details: err.details as DirtyLruConflictDetails,
      },
    };
  }
  return {
    workspaceCreationJob: {
      ...cur,
      phase: 'error',
      lastErrorCode: code,
      steps: markStepErrorInList(cur.steps, explicitStage, message, now),
    },
  };
}

export type WorkspaceCreationStepKey =
  | 'directory'
  | 'attachments'
  | 'lru_evict'
  | 'worktree_create'
  | 'scratch_dir'
  | 'session_connect';

export interface WorkspaceCreationRollbackSnapshot {
  readonly text: string;
  readonly attachments: readonly PendingAttachment[];
  readonly directoryId: string | null;
  readonly pendingDirectoryPath?: string;
  readonly model: ModelPreference;
}

export interface WorkspaceCreationJob {
  readonly clientJobId: string;
  readonly workspaceId: string | null;
  readonly sessionId: string | null;
  readonly createdDirectoryId: string | null;
  readonly uploadedAttachmentIds: readonly string[];
  readonly phase: 'provisioning' | 'canceling' | 'error' | 'completing';
  readonly startedAt: number;
  readonly targetLabel: string;
  readonly targetFooterContext: string;
  readonly promptText: string;
  readonly rollback: WorkspaceCreationRollbackSnapshot;
  readonly steps: readonly ProgressStepItem[];
  readonly lastErrorCode?: string;
}

export interface BuildWorkspaceCreationStepsInput {
  readonly directory?: WorkDirectory | null;
  readonly pendingDirectoryPath?: string;
  readonly attachmentNames: readonly string[];
  readonly activeWorktreeCount: number;
  readonly maxWorktrees: number;
  readonly modelLabel: string;
}

export function buildWorkspaceCreationSteps(
  input: BuildWorkspaceCreationStepsInput,
): ProgressStepItem[] {
  const steps: ProgressStepItem[] = [];
  const needsDirectory = !input.directory && Boolean(input.pendingDirectoryPath);
  const isScratch = !input.directory && !input.pendingDirectoryPath;
  const isGit = input.directory?.kind === 'git';

  if (needsDirectory && input.pendingDirectoryPath) {
    steps.push({
      key: 'directory',
      title: '校验并登记目录',
      detail: input.pendingDirectoryPath,
      detailMono: true,
      state: 'pending',
    });
  }

  if (input.attachmentNames.length > 0) {
    steps.push({
      key: 'attachments',
      title: `上传附件 (${input.attachmentNames.length} 个文件)`,
      detail: input.attachmentNames.join(' · '),
      state: 'pending',
    });
  }

  if (isGit && input.activeWorktreeCount >= input.maxWorktrees) {
    steps.push({
      key: 'lru_evict',
      title: '清理空闲 Worktree',
      detail: `工作树槽位已满 (${input.activeWorktreeCount}/${input.maxWorktrees})，释放最久未使用条目`,
      state: 'pending',
    });
  }

  if (isGit) {
    const refLabel = input.directory?.defaultRef || 'HEAD';
    steps.push({
      key: 'worktree_create',
      title: '创建隔离 Worktree',
      detail: `git worktree add --detach ~/.izzy/worktrees/... ${refLabel}`,
      detailMono: true,
      state: 'pending',
    });
  } else if (isScratch) {
    steps.push({
      key: 'scratch_dir',
      title: '准备执行目录',
      detail: '创建隔离临时工作目录 ~/.izzy/scratch/...',
      state: 'pending',
    });
  }

  steps.push({
    key: 'session_connect',
    title: '启动会话与模型连接',
    detail: `${input.modelLabel} · 注册 MCP Bridge 并派发首条消息`,
    state: 'pending',
  });

  if (steps.length > 0) {
    steps[0] = { ...steps[0]!, state: 'running', startedAt: Date.now() };
  }
  return steps;
}

export function advanceStepsAfterDone(
  steps: readonly ProgressStepItem[],
  completedKey: string,
  now: number,
  detailOverride?: string,
): ProgressStepItem[] {
  const next = steps.map((step) => {
    if (step.key !== completedKey) return step;
    return {
      ...step,
      state: 'done' as const,
      detail: detailOverride ?? step.detail,
      durationMs: step.startedAt !== undefined ? Math.max(0, now - step.startedAt) : 0,
      progress: undefined,
    };
  });
  const completedIdx = next.findIndex((s) => s.key === completedKey);
  if (
    completedIdx >= 0 &&
    completedIdx + 1 < next.length &&
    next[completedIdx + 1]!.state === 'pending'
  ) {
    next[completedIdx + 1] = {
      ...next[completedIdx + 1]!,
      state: 'running',
      startedAt: now,
    };
  }
  return next;
}

export function markStepErrorInList(
  steps: readonly ProgressStepItem[],
  targetKey: string | null,
  errorMessage: string,
  now: number,
): ProgressStepItem[] {
  const idx =
    targetKey !== null
      ? steps.findIndex((s) => s.key === targetKey)
      : steps.findIndex((s) => s.state === 'running');
  const resolvedIdx =
    idx >= 0
      ? idx
      : Math.max(
          0,
          steps.findIndex((s) => s.state === 'pending'),
        );
  return steps.map((step, i) => {
    if (i !== resolvedIdx) return step;
    return {
      ...step,
      state: 'error' as const,
      durationMs: step.startedAt !== undefined ? Math.max(0, now - step.startedAt) : 0,
      errorMessage,
      progress: undefined,
    };
  });
}

export function upsertLruStepError(
  steps: readonly ProgressStepItem[],
  errorMessage: string,
  now: number,
): ProgressStepItem[] {
  const base = steps.map((s) => (s.state === 'running' ? { ...s, state: 'pending' as const } : s));
  const existingIdx = base.findIndex((s) => s.key === 'lru_evict');
  if (existingIdx >= 0) {
    return markStepErrorInList(base, 'lru_evict', errorMessage, now);
  }
  const lruStep: ProgressStepItem = {
    key: 'lru_evict',
    title: '清理空闲 Worktree',
    detail: errorMessage,
    state: 'error',
    durationMs: 0,
    errorMessage,
  };
  const wtIdx = base.findIndex((s) => s.key === 'worktree_create');
  if (wtIdx >= 0) {
    return [...base.slice(0, wtIdx), lruStep, ...base.slice(wtIdx)];
  }
  return [lruStep, ...base];
}

export function insertGitStepsAfterDirectory(
  steps: readonly ProgressStepItem[],
  directory: WorkDirectory,
  activeWorktreeCount: number,
  maxWorktrees: number,
): ProgressStepItem[] {
  if (directory.kind !== 'git') return [...steps];
  const connectIdx = steps.findIndex((s) => s.key === 'session_connect');
  if (connectIdx < 0) return [...steps];
  const inserted: ProgressStepItem[] = [];
  if (activeWorktreeCount >= maxWorktrees && !steps.some((s) => s.key === 'lru_evict')) {
    inserted.push({
      key: 'lru_evict',
      title: '清理空闲 Worktree',
      detail: `工作树槽位已满 (${activeWorktreeCount}/${maxWorktrees})，释放最久未使用条目`,
      state: 'pending',
    });
  }
  if (!steps.some((s) => s.key === 'worktree_create')) {
    inserted.push({
      key: 'worktree_create',
      title: '创建隔离 Worktree',
      detail: `git worktree add --detach ~/.izzy/worktrees/... ${directory.defaultRef || 'HEAD'}`,
      detailMono: true,
      state: 'pending',
    });
  }
  return [...steps.slice(0, connectIdx), ...inserted, ...steps.slice(connectIdx)];
}

export function applySetupProgressEventToJob(
  job: WorkspaceCreationJob,
  event: Extract<ServerWsEvent, { type: 'workspace_setup_progress' }>,
): { readonly job: WorkspaceCreationJob; readonly completedSessionConnect: boolean } {
  let steps = [...job.steps];
  if (event.stage === 'lru_evict' && !steps.some((s) => s.key === 'lru_evict')) {
    const lruStep: ProgressStepItem = {
      key: 'lru_evict',
      title: '清理空闲 Worktree',
      detail: event.detail ?? '释放最久未使用 worktree 槽位',
      state: 'pending',
    };
    const wtIdx = steps.findIndex((s) => s.key === 'worktree_create');
    steps =
      wtIdx >= 0 ? [...steps.slice(0, wtIdx), lruStep, ...steps.slice(wtIdx)] : [lruStep, ...steps];
  }

  if (event.status === 'running') {
    steps = steps.map((step) => {
      if (step.key === event.stage) {
        return {
          ...step,
          state: 'running' as const,
          detail: event.detail ?? step.detail,
          startedAt: step.startedAt ?? event.ts,
          errorMessage: undefined,
        };
      }
      if (step.state === 'running') {
        return {
          ...step,
          state: 'done' as const,
          durationMs: step.startedAt !== undefined ? Math.max(0, event.ts - step.startedAt) : 0,
        };
      }
      return step;
    });
    return { job: { ...job, steps }, completedSessionConnect: false };
  }

  if (event.status === 'done') {
    return {
      job: {
        ...job,
        steps: advanceStepsAfterDone(steps, event.stage, event.ts, event.detail),
      },
      completedSessionConnect: event.stage === 'session_connect',
    };
  }

  const msg = event.errorMessage ?? '准备步骤执行失败';
  return {
    job: {
      ...job,
      phase: 'error',
      lastErrorCode: event.errorCode,
      steps: markStepErrorInList(steps, event.stage, msg, event.ts),
    },
    completedSessionConnect: false,
  };
}

export function formatWorkspaceCreationErrorToast(detail?: string | null): string {
  const trimmed = detail?.trim();
  if (!trimmed) return '创建工作区失败';
  return trimmed.startsWith('创建工作区失败') ? trimmed : `创建工作区失败：${trimmed}`;
}

export function shouldNotifyWorkspaceCreationError(
  wasAlreadyError: boolean,
  nextPhase: WorkspaceCreationJob['phase'],
  errorCode?: string,
  hasDirtyLruPrompt = false,
): boolean {
  return (
    !wasAlreadyError &&
    nextPhase === 'error' &&
    !hasDirtyLruPrompt &&
    errorCode !== 'WORKTREE_LRU_DIRTY_BLOCKED'
  );
}

export function buildCancelingJob(job: WorkspaceCreationJob): WorkspaceCreationJob {
  return {
    ...job,
    phase: 'canceling',
    steps: job.steps.map((step) =>
      step.state === 'pending' ? step : { ...step, state: 'canceling' as const },
    ),
  };
}

export function buildRetryingJob(job: WorkspaceCreationJob, now: number): WorkspaceCreationJob {
  return {
    ...job,
    phase: 'provisioning',
    lastErrorCode: undefined,
    steps: job.steps.map((s) =>
      s.state === 'error'
        ? { ...s, state: 'running' as const, startedAt: now, errorMessage: undefined }
        : s,
    ),
  };
}

export function buildCompletingJob(job: WorkspaceCreationJob, now: number): WorkspaceCreationJob {
  return {
    ...job,
    phase: 'completing',
    steps: job.steps.map((step) =>
      step.state === 'done'
        ? step
        : {
            ...step,
            state: 'done' as const,
            durationMs: step.startedAt !== undefined ? Math.max(0, now - step.startedAt) : 0,
          },
    ),
  };
}

export function buildRestoredDraftPatch(job: WorkspaceCreationJob) {
  return {
    activeWorkspaceId: null,
    draftComposer: {
      ...job.rollback.model,
      directoryId: job.rollback.directoryId,
      ...(job.rollback.pendingDirectoryPath
        ? { pendingDirectoryPath: job.rollback.pendingDirectoryPath }
        : {}),
    },
    draftPendingAttachments: [...job.rollback.attachments],
    workspaceCreationJob: null,
    pendingDirtyLru: null,
  };
}

export function buildInitialWorkspaceCreationJob(opts: {
  readonly clientJobId: string;
  readonly promptText: string;
  readonly draft: DraftComposerState;
  readonly directory: WorkDirectory | null;
  readonly pendingDirectoryPath?: string;
  readonly rollbackAttachments: readonly PendingAttachment[];
  readonly activeWorktreeCount: number;
  readonly maxWorktrees: number;
  readonly modelLabel: string;
}): WorkspaceCreationJob {
  const targetLabel =
    opts.directory?.name ??
    (opts.pendingDirectoryPath
      ? (opts.pendingDirectoryPath.replace(/\/+$/, '').split('/').filter(Boolean).pop() ?? '目录')
      : '临时项目');

  return {
    clientJobId: opts.clientJobId,
    workspaceId: null,
    sessionId: null,
    createdDirectoryId: null,
    uploadedAttachmentIds: [],
    phase: 'provisioning',
    startedAt: Date.now(),
    targetLabel,
    targetFooterContext: `目录: ${targetLabel} · 取消将撤回创建并还原输入`,
    promptText: opts.promptText,
    rollback: {
      text: opts.promptText,
      attachments: opts.rollbackAttachments,
      directoryId: opts.directory?.id ?? null,
      ...(opts.pendingDirectoryPath ? { pendingDirectoryPath: opts.pendingDirectoryPath } : {}),
      model: {
        provider: opts.draft.provider,
        modelId: opts.draft.modelId,
        thinkingLevel: opts.draft.thinkingLevel,
      },
    },
    steps: buildWorkspaceCreationSteps({
      directory: opts.directory,
      pendingDirectoryPath: opts.pendingDirectoryPath,
      attachmentNames: opts.rollbackAttachments.map((a) => a.file.name),
      activeWorktreeCount: opts.activeWorktreeCount,
      maxWorktrees: opts.maxWorktrees,
      modelLabel: opts.modelLabel,
    }),
  };
}
