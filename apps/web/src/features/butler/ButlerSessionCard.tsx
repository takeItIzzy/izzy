import type {
  ButlerEntityRef,
  ModelDescriptor,
  PendingUserInputRequest,
  Session,
  WorkDirectory,
  WorkflowRun,
  Workspace,
} from '@izzy/shared';
import { useShallow } from 'zustand/react/shallow';
import {
  SessionStatusCard,
  type SessionStatusCardStatus,
} from '@/components/patterns/SessionStatusCard';
import { resolveModelDisplay } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface ButlerSessionCardViewModel {
  readonly status: SessionStatusCardStatus;
  readonly statusLabel: string;
  readonly directoryLabel: string | undefined;
  readonly title: string;
  readonly preview: string | undefined;
  readonly footerMeta: string;
}

export interface ButlerSessionCardStoreSlice {
  readonly workspacesById: Readonly<Record<string, Workspace>>;
  readonly directoriesById: Readonly<Record<string, WorkDirectory>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly pendingUserInputsBySession: Readonly<Record<string, PendingUserInputRequest>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowRunIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly models: readonly ModelDescriptor[];
}

function resolveDirectoryLabel(
  workspace: Workspace | undefined,
  directoriesById: Readonly<Record<string, WorkDirectory>>,
): string | undefined {
  if (!workspace) return undefined;
  if (workspace.directoryId) {
    const dirName = directoriesById[workspace.directoryId]?.name;
    if (dirName) return dirName;
  }
  return workspace.kind === 'scratch' ? '临时项目' : undefined;
}

function resolveMissingSessionStatus(subtitle: string): {
  readonly status: SessionStatusCardStatus;
  readonly statusLabel: string;
} {
  if (subtitle.includes('失败') || subtitle.includes('异常')) {
    return { status: 'error', statusLabel: '异常' };
  }
  if (subtitle.includes('已完成')) {
    return { status: 'done', statusLabel: '已完成' };
  }
  if (subtitle.includes('已中断')) {
    return { status: 'neutral', statusLabel: '已中断' };
  }
  if (subtitle.includes('已归档')) {
    return { status: 'neutral', statusLabel: '已归档' };
  }
  return { status: 'neutral', statusLabel: '会话' };
}

function resolveSessionCardModel(
  entity: ButlerEntityRef,
  state: ButlerSessionCardStoreSlice,
): ButlerSessionCardViewModel {
  const session = state.sessionsById[entity.id];
  const workspaceId = entity.workspaceId ?? session?.workspaceId;
  const workspace = workspaceId ? state.workspacesById[workspaceId] : undefined;
  const pendingInput = state.pendingUserInputsBySession[entity.id];
  const isUnread = Boolean(state.unreadCompletedSessionIds[entity.id]);
  const title = session?.title ?? entity.title;
  const directoryLabel = resolveDirectoryLabel(workspace, state.directoriesById);

  let status: SessionStatusCardStatus;
  let statusLabel: string;
  if (pendingInput) {
    status = 'waiting';
    statusLabel = '待确认';
  } else if (session?.status === 'error') {
    status = 'error';
    statusLabel = '异常';
  } else if (session?.status === 'running') {
    status = 'running';
    statusLabel = '运行中';
  } else if (session && (session.closedAt !== undefined || workspace?.status === 'archived')) {
    status = 'neutral';
    statusLabel = '已归档';
  } else if (session && (isUnread || session.turnCount > 0)) {
    status = 'done';
    statusLabel = '已完成';
  } else if (session) {
    status = 'neutral';
    statusLabel = '会话';
  } else {
    const fallback = resolveMissingSessionStatus(entity.subtitle);
    status = fallback.status;
    statusLabel = fallback.statusLabel;
  }

  let preview: string | undefined;
  if (pendingInput) {
    preview =
      pendingInput.questions[0]?.question ?? workspace?.title ?? (entity.subtitle || undefined);
  } else if (workspace?.title && workspace.title !== title) {
    preview = workspace.title;
  } else {
    preview = entity.subtitle || undefined;
  }

  const footerMeta = session ? resolveModelDisplay(state.models, session).label : '会话';

  return {
    status,
    statusLabel,
    directoryLabel,
    title,
    preview,
    footerMeta,
  };
}

function resolveWorkspaceCardModel(
  entity: ButlerEntityRef,
  state: ButlerSessionCardStoreSlice,
): ButlerSessionCardViewModel {
  const workspace = state.workspacesById[entity.id];
  const title = workspace?.title ?? entity.title;
  const directoryLabel = resolveDirectoryLabel(workspace, state.directoriesById);
  const sessionIds = state.primarySessionIdsByWorkspace[entity.id] ?? [];
  const openSessions = sessionIds
    .map((id) => state.sessionsById[id])
    .filter((s): s is Session => Boolean(s && s.closedAt === undefined));
  const runs = (state.workflowRunIdsByWorkspace[entity.id] ?? [])
    .map((id) => state.workflowRunsById[id])
    .filter((r): r is WorkflowRun => Boolean(r));

  let status: SessionStatusCardStatus = 'neutral';
  let statusLabel = '工作区';
  let matchedPreview: string | undefined;

  const pendingSes = openSessions.find((s) => Boolean(state.pendingUserInputsBySession[s.id]));
  const waitingRun = runs.find((r) => r.status === 'waiting_input');
  const errorRun = runs.find((r) => r.status === 'error' || r.status === 'paused_limit');
  const errorSes = openSessions.find((s) => s.status === 'error');
  const runningSes = openSessions.find((s) => s.status === 'running');
  const runningRun = runs.find((r) => r.status === 'running');
  const unreadSes = openSessions.find((s) => Boolean(state.unreadCompletedSessionIds[s.id]));
  const hasCompletedTurn = openSessions.some((s) => s.turnCount > 0);

  if (pendingSes) {
    status = 'waiting';
    statusLabel = '待确认';
    matchedPreview =
      state.pendingUserInputsBySession[pendingSes.id]?.questions[0]?.question ?? '等待你的确认';
  } else if (waitingRun) {
    status = 'waiting';
    statusLabel = '待确认';
    matchedPreview = waitingRun.pendingQuestionPrompt ?? waitingRun.name;
  } else if (errorRun) {
    status = 'error';
    statusLabel = errorRun.status === 'paused_limit' ? '达上限' : '异常';
    matchedPreview = errorRun.errorMessage ?? errorRun.name;
  } else if (errorSes) {
    status = 'error';
    statusLabel = '异常';
    matchedPreview = errorSes.title !== title ? errorSes.title : undefined;
  } else if (runningSes) {
    status = 'running';
    statusLabel = '运行中';
    matchedPreview = runningSes.title !== title ? runningSes.title : undefined;
  } else if (runningRun) {
    status = 'running';
    statusLabel = '运行中';
    matchedPreview = runningRun.name;
  } else if (workspace?.status === 'archived') {
    status = 'neutral';
    statusLabel = '已归档';
  } else if (unreadSes || hasCompletedTurn) {
    status = 'done';
    statusLabel = '已完成';
    if (unreadSes && unreadSes.title !== title) {
      matchedPreview = unreadSes.title;
    }
  } else if (!workspace) {
    status = 'neutral';
    statusLabel = entity.subtitle.includes('已归档') ? '已归档' : '工作区';
  }

  const fallbackSessionTitle =
    openSessions[0]?.title && openSessions[0].title !== title ? openSessions[0].title : undefined;
  const preview = matchedPreview ?? fallbackSessionTitle ?? (entity.subtitle || undefined);
  const footerMeta = workspace ? `${openSessions.length} 会话` : '工作区';

  return {
    status,
    statusLabel,
    directoryLabel,
    title,
    preview,
    footerMeta,
  };
}

export function resolveButlerSessionCardModel(
  entity: ButlerEntityRef,
  state: ButlerSessionCardStoreSlice,
): ButlerSessionCardViewModel {
  if (entity.kind === 'workspace') {
    return resolveWorkspaceCardModel(entity, state);
  }
  return resolveSessionCardModel(entity, state);
}

export function ButlerSessionCard({
  entity,
  mobile = false,
  onClick,
}: {
  readonly entity: ButlerEntityRef;
  readonly mobile?: boolean;
  readonly onClick: () => void;
}) {
  const vm = useWorkbenchStore(useShallow((s) => resolveButlerSessionCardModel(entity, s)));

  return (
    <SessionStatusCard
      auraId={`butler-${entity.kind}-${entity.id}`}
      status={vm.status}
      statusLabel={vm.statusLabel}
      directoryLabel={vm.directoryLabel}
      title={vm.title}
      preview={vm.preview}
      footerMeta={vm.footerMeta}
      onClick={onClick}
      className={cn('w-full', mobile ? 'max-w-full' : 'max-w-[min(92%,420px)]')}
    />
  );
}
