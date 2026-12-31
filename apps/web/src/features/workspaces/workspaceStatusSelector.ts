import {
  isSessionActivelyBoundToWorkflow,
  isSubworkflowNode,
  parseWorkflowNodeRunLink,
  type PendingUserInputRequest,
  type Session,
  type WorkflowRun,
  type Workspace,
} from '@izzy/shared';
import {
  findRootRunId,
  resolveDeepAttention,
} from '@/features/workflows/workflowHierarchySelectors';
import { selectOpenMainTabSessions } from '@/store/storeTypes';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSlice';

export type WorkspaceStatusLevel = 'waiting' | 'error' | 'unread' | 'running' | 'idle';

export interface WorkspaceStatusInfo {
  readonly level: WorkspaceStatusLevel;
  readonly rank: number;
  readonly label: string;
}

export interface WorkspaceStatusTarget {
  readonly info: WorkspaceStatusInfo;
  readonly targetSessionId: string | null;
  readonly targetWorkflowRunId: string | null;
  readonly preview: string;
}

export interface WorkspaceStatusInput {
  readonly workspacesById?: Readonly<Record<string, Workspace>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly sessionIdsByWorkspace?: Readonly<Record<string, readonly string[]>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly pendingUserInputsBySession: Readonly<Record<string, PendingUserInputRequest>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowRunIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly workspaceCreationJob?: Pick<WorkspaceCreationJob, 'workspaceId' | 'phase'> | null;
}

export interface WorkspaceStatusAggregate {
  readonly isProvisioning: boolean;
  readonly waitingCount: number;
  readonly errorCount: number;
  readonly unreadCount: number;
  readonly runningCount: number;
  readonly hasRunning: boolean;
  readonly primary: WorkspaceStatusTarget;
  readonly runningTarget: WorkspaceStatusTarget | null;
  readonly sessionCount: number;
}

const IDLE_INFO: WorkspaceStatusInfo = { level: 'idle', rank: 9, label: '' };
const RUNNING_INFO: WorkspaceStatusInfo = { level: 'running', rank: 4, label: '运行中' };
const UNREAD_INFO: WorkspaceStatusInfo = { level: 'unread', rank: 3, label: '已完成' };
const ERROR_INFO: WorkspaceStatusInfo = { level: 'error', rank: 2, label: '异常' };

export function resolveWorkflowRunSessionId(
  run: WorkflowRun,
  sessionsById: Readonly<Record<string, Session>>,
  workflowRunsById?: Readonly<Record<string, WorkflowRun>>,
  visited: Set<string> = new Set(),
): string | null {
  if (visited.has(run.id)) return null;
  visited.add(run.id);
  const pickLatestExisting = (sessionIds: readonly string[] | undefined): string | null => {
    if (!sessionIds) return null;
    for (let i = sessionIds.length - 1; i >= 0; i--) {
      const sid = sessionIds[i];
      if (sid && sessionsById[sid]) return sid;
    }
    return null;
  };
  const tryDescendChild = (nodeId: string): string | null => {
    if (!workflowRunsById) return null;
    const node = run.graph.nodes.find((n) => n.id === nodeId);
    const ns = run.nodeStates[nodeId];
    if (!node || !ns) return null;
    const childId = isSubworkflowNode(node)
      ? ns.childRunIds?.[ns.childRunIds.length - 1]
      : (ns.waitingSubworkflowRunId ??
        ns.dispatchedChildRunIds?.[ns.dispatchedChildRunIds.length - 1]);
    const childRun = childId ? workflowRunsById[childId] : undefined;
    if (!childRun) return null;
    return resolveWorkflowRunSessionId(childRun, sessionsById, workflowRunsById, visited);
  };
  if (run.currentNodeId) {
    const childSid = tryDescendChild(run.currentNodeId);
    if (childSid) return childSid;
    const currentSid = pickLatestExisting(run.nodeStates[run.currentNodeId]?.sessionIds);
    if (currentSid) return currentSid;
  }
  for (let i = run.graph.nodes.length - 1; i >= 0; i--) {
    const node = run.graph.nodes[i];
    if (!node) continue;
    const childSid = tryDescendChild(node.id);
    if (childSid) return childSid;
    const sid = pickLatestExisting(run.nodeStates[node.id]?.sessionIds);
    if (sid) return sid;
  }
  return null;
}

function resolveActiveWorkflowNodeTitle(
  run: WorkflowRun,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
  visited: Set<string> = new Set(),
): string | null {
  if (visited.has(run.id)) return null;
  visited.add(run.id);

  const focusNode =
    (run.currentNodeId ? run.graph.nodes.find((n) => n.id === run.currentNodeId) : undefined) ??
    run.graph.nodes.find((n) => {
      const status = run.nodeStates[n.id]?.status;
      return status === 'running' || status === 'waiting_subworkflow';
    }) ??
    run.graph.nodes[0];

  if (!focusNode) return null;

  const ns = run.nodeStates[focusNode.id];
  const childId = isSubworkflowNode(focusNode)
    ? ns?.childRunIds?.[ns.childRunIds.length - 1]
    : ns?.waitingSubworkflowRunId;
  const childRun = childId ? workflowRunsById[childId] : undefined;
  if (childRun && childRun.status === 'running') {
    const childTitle = resolveActiveWorkflowNodeTitle(childRun, workflowRunsById, visited);
    if (childTitle) return childTitle;
  }

  return focusNode.title;
}

function formatRunningWorkflowPreview(
  run: WorkflowRun,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
): string {
  const totalCount = run.graph.nodes.length;
  const doneCount = run.graph.nodes.filter((n) => run.nodeStates[n.id]?.status === 'done').length;
  const activeTitle = resolveActiveWorkflowNodeTitle(run, workflowRunsById);

  if (activeTitle && totalCount > 0) return `${activeTitle} · ${doneCount}/${totalCount}`;
  if (activeTitle) return activeTitle;
  if (totalCount > 0) return `${run.name} · ${doneCount}/${totalCount}`;
  return run.name;
}

function isSessionBoundToWorkflowRoot(
  session: Session,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
  targetRootIds: ReadonlySet<string>,
): boolean {
  if (targetRootIds.size === 0) return false;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link) return false;
  const run = workflowRunsById[link.runId];
  if (!isSessionActivelyBoundToWorkflow(session, run)) return false;
  return targetRootIds.has(findRootRunId(workflowRunsById, run!.id));
}

function waitingWorkflowLabel(
  kind: 'waiting_input' | 'stopped_without_handoff' | 'paused_limit',
): string {
  if (kind === 'stopped_without_handoff') return '待推进';
  if (kind === 'paused_limit') return '达上限';
  return '待确认';
}

export function selectWorkspaceStatusAggregate(
  workspaceId: string,
  input: WorkspaceStatusInput,
): WorkspaceStatusAggregate {
  const openMainSessions = selectOpenMainTabSessions({
    workspaceId,
    sessionsById: input.sessionsById,
    primarySessionIdsByWorkspace: input.primarySessionIdsByWorkspace,
  });
  const idleTarget: WorkspaceStatusTarget = {
    info: IDLE_INFO,
    targetSessionId: openMainSessions[0]?.id ?? null,
    targetWorkflowRunId: null,
    preview: openMainSessions[0]?.title ?? '',
  };

  if (input.workspacesById?.[workspaceId]?.status === 'archived') {
    return {
      isProvisioning: false,
      waitingCount: 0,
      errorCount: 0,
      unreadCount: 0,
      runningCount: 0,
      hasRunning: false,
      primary: idleTarget,
      runningTarget: null,
      sessionCount: openMainSessions.length,
    };
  }

  const allWorkspaceSessions: Session[] = input.sessionIdsByWorkspace
    ? (input.sessionIdsByWorkspace[workspaceId] ?? [])
        .map((sid) => input.sessionsById[sid])
        .filter((s): s is Session => Boolean(s))
    : Object.values(input.sessionsById).filter((s) => s.workspaceId === workspaceId);

  const openMainIdSet = new Set(openMainSessions.map((s) => s.id));
  const creationJob =
    input.workspaceCreationJob?.workspaceId === workspaceId ? input.workspaceCreationJob : null;
  const isCreationError = creationJob?.phase === 'error';
  const isProvisioning =
    workspaceId === '__provisioning__' || Boolean(creationJob && !isCreationError);

  const runs = (input.workflowRunIdsByWorkspace[workspaceId] ?? [])
    .map((id) => input.workflowRunsById[id])
    .filter((r): r is WorkflowRun => Boolean(r));
  const rootRuns = runs.filter((r) => r.parentRunId === null && r.status !== 'completed');
  const rootAttentions = rootRuns.map((run) => ({
    run,
    attention: resolveDeepAttention(run, input.workflowRunsById),
  }));

  // Waiting pool (rank 1)
  const pendingInputSessions: Session[] = [
    ...openMainSessions.filter((s) => Boolean(input.pendingUserInputsBySession[s.id])),
    ...allWorkspaceSessions.filter(
      (s) => !openMainIdSet.has(s.id) && Boolean(input.pendingUserInputsBySession[s.id]),
    ),
  ];
  const waitingWorkflowEntries = rootAttentions.filter(
    (
      item,
    ): item is {
      run: WorkflowRun;
      attention: NonNullable<typeof item.attention> & {
        kind: 'waiting_input' | 'stopped_without_handoff' | 'paused_limit';
      };
    } =>
      item.attention?.kind === 'waiting_input' ||
      item.attention?.kind === 'stopped_without_handoff' ||
      item.attention?.kind === 'paused_limit',
  );
  const waitingRootIds = new Set(waitingWorkflowEntries.map((item) => item.run.id));
  let waitingTarget: WorkspaceStatusTarget | null = null;
  if (pendingInputSessions.length > 0) {
    const ses = pendingInputSessions[0]!;
    const req = input.pendingUserInputsBySession[ses.id]!;
    waitingTarget = {
      info: { level: 'waiting', rank: 1, label: '待确认' },
      targetSessionId: ses.kind === 'side' ? (ses.parentSessionId ?? ses.id) : ses.id,
      targetWorkflowRunId: null,
      preview: req.questions[0]?.question ?? '等待你的确认',
    };
  } else if (waitingWorkflowEntries.length > 0) {
    const entry = waitingWorkflowEntries[0]!;
    const deepRun = input.workflowRunsById[entry.attention.deepRunId] ?? entry.run;
    waitingTarget = {
      info: { level: 'waiting', rank: 1, label: waitingWorkflowLabel(entry.attention.kind) },
      targetSessionId:
        resolveWorkflowRunSessionId(deepRun, input.sessionsById, input.workflowRunsById) ??
        openMainSessions[0]?.id ??
        null,
      targetWorkflowRunId: deepRun.id,
      preview: entry.attention.message || deepRun.name,
    };
  }
  const waitingCount =
    waitingWorkflowEntries.length +
    pendingInputSessions.filter(
      (s) => !isSessionBoundToWorkflowRoot(s, input.workflowRunsById, waitingRootIds),
    ).length;

  // Error pool (rank 2)
  const errorWorkflowEntries = rootAttentions.filter((item) => item.attention?.kind === 'error');
  const errorRootIds = new Set(errorWorkflowEntries.map((item) => item.run.id));
  const errorOpenSessions = openMainSessions.filter((s) => s.status === 'error');
  let errorTarget: WorkspaceStatusTarget | null = null;
  if (isCreationError) {
    errorTarget = {
      info: ERROR_INFO,
      targetSessionId: openMainSessions[0]?.id ?? null,
      targetWorkflowRunId: null,
      preview: '创建工作区失败',
    };
  } else if (errorWorkflowEntries.length > 0) {
    const entry = errorWorkflowEntries[0]!;
    const deepRun = input.workflowRunsById[entry.attention!.deepRunId] ?? entry.run;
    errorTarget = {
      info: ERROR_INFO,
      targetSessionId:
        resolveWorkflowRunSessionId(deepRun, input.sessionsById, input.workflowRunsById) ??
        openMainSessions[0]?.id ??
        null,
      targetWorkflowRunId: deepRun.id,
      preview: entry.attention!.message || deepRun.name,
    };
  } else if (errorOpenSessions.length > 0) {
    const ses = errorOpenSessions[0]!;
    errorTarget = {
      info: ERROR_INFO,
      targetSessionId: ses.id,
      targetWorkflowRunId: null,
      preview: ses.title,
    };
  }
  const errorCount =
    (isCreationError ? 1 : 0) +
    errorWorkflowEntries.length +
    errorOpenSessions.filter(
      (s) => !isSessionBoundToWorkflowRoot(s, input.workflowRunsById, errorRootIds),
    ).length;

  // Unread pool (rank 3 — higher than running)
  const unreadSessions: Session[] = [
    ...openMainSessions.filter((s) => Boolean(input.unreadCompletedSessionIds[s.id])),
    ...allWorkspaceSessions.filter(
      (s) =>
        !openMainIdSet.has(s.id) &&
        s.closedAt === undefined &&
        Boolean(input.unreadCompletedSessionIds[s.id]),
    ),
  ];
  const unreadTarget: WorkspaceStatusTarget | null =
    unreadSessions.length > 0
      ? {
          info: UNREAD_INFO,
          targetSessionId: unreadSessions[0]!.id,
          targetWorkflowRunId: null,
          preview: unreadSessions[0]!.title,
        }
      : null;
  const unreadCount = unreadSessions.length;

  // Running pool (rank 4)
  const runningRootRuns = rootRuns.filter((r) => r.status === 'running');
  const runningRootIds = new Set(runningRootRuns.map((r) => r.id));
  const allRunningSessions = allWorkspaceSessions.filter((s) => s.status === 'running');
  const standaloneOpenRunning = openMainSessions.filter(
    (s) =>
      s.status === 'running' &&
      !isSessionBoundToWorkflowRoot(s, input.workflowRunsById, runningRootIds),
  );
  const standaloneRunningSessions = allRunningSessions.filter(
    (s) => !isSessionBoundToWorkflowRoot(s, input.workflowRunsById, runningRootIds),
  );
  let runningTarget: WorkspaceStatusTarget | null = null;
  if (isProvisioning) {
    runningTarget = {
      info: RUNNING_INFO,
      targetSessionId: openMainSessions[0]?.id ?? null,
      targetWorkflowRunId: null,
      preview: '正在准备新工作区',
    };
  } else if (standaloneOpenRunning.length > 0) {
    const ses = standaloneOpenRunning[0]!;
    runningTarget = {
      info: RUNNING_INFO,
      targetSessionId: ses.id,
      targetWorkflowRunId: null,
      preview: ses.title,
    };
  } else if (runningRootRuns.length > 0) {
    const run = runningRootRuns[0]!;
    runningTarget = {
      info: RUNNING_INFO,
      targetSessionId:
        resolveWorkflowRunSessionId(run, input.sessionsById, input.workflowRunsById) ??
        openMainSessions[0]?.id ??
        null,
      targetWorkflowRunId: run.id,
      preview: formatRunningWorkflowPreview(run, input.workflowRunsById),
    };
  } else if (allRunningSessions.length > 0) {
    const ses = allRunningSessions[0]!;
    runningTarget = {
      info: RUNNING_INFO,
      targetSessionId: ses.kind === 'side' ? (ses.parentSessionId ?? ses.id) : ses.id,
      targetWorkflowRunId: null,
      preview: ses.title,
    };
  }
  const runningCount =
    (isProvisioning ? 1 : 0) + runningRootRuns.length + standaloneRunningSessions.length;
  const hasRunning = runningCount > 0 && runningTarget !== null;

  return {
    isProvisioning,
    waitingCount,
    errorCount,
    unreadCount,
    runningCount,
    hasRunning,
    primary: waitingTarget ?? errorTarget ?? unreadTarget ?? runningTarget ?? idleTarget,
    runningTarget,
    sessionCount: openMainSessions.length,
  };
}
