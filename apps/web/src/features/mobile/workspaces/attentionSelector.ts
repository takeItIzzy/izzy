import {
  isSubworkflowNode,
  type PendingUserInputRequest,
  type Session,
  type WorkflowRun,
  type Workspace,
} from '@izzy/shared';
import { resolveDeepAttention } from '@/features/workflows/workflowHierarchySelectors';
import { selectOpenMainTabSessions } from '@/store/storeTypes';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSlice';

export type WorkspaceAttentionLevel = 'waiting' | 'error' | 'running' | 'unread' | 'idle';

export interface WorkspaceAttentionInfo {
  readonly level: WorkspaceAttentionLevel;
  readonly rank: number;
  readonly label: string;
}

export interface AttentionWorkspaceItem {
  readonly workspace: Workspace;
  readonly info: WorkspaceAttentionInfo;
  readonly preview: string;
  readonly targetSessionId: string | null;
  readonly targetWorkflowRunId: string | null;
  readonly sessionCount: number;
}

export interface AttentionSelectorInput {
  readonly workspaceOrder: readonly string[];
  readonly workspacesById: Readonly<Record<string, Workspace>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly pendingUserInputsBySession: Readonly<Record<string, PendingUserInputRequest>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowRunIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly workspaceCreationJob?: Pick<WorkspaceCreationJob, 'workspaceId' | 'phase'> | null;
}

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

export function getWorkspaceAttentionInfo(
  workspaceId: string,
  input: Omit<AttentionSelectorInput, 'workspaceOrder' | 'workspacesById'>,
): {
  readonly info: WorkspaceAttentionInfo;
  readonly targetSessionId: string | null;
  readonly targetWorkflowRunId: string | null;
  readonly preview: string;
  readonly sessionCount: number;
} {
  const openSessions = selectOpenMainTabSessions({
    workspaceId,
    sessionsById: input.sessionsById,
    primarySessionIdsByWorkspace: input.primarySessionIdsByWorkspace,
  });
  const runs = (input.workflowRunIdsByWorkspace[workspaceId] ?? [])
    .map((id) => input.workflowRunsById[id])
    .filter((r): r is WorkflowRun => Boolean(r));

  const pendingSes = openSessions.find((s) => Boolean(input.pendingUserInputsBySession[s.id]));
  if (pendingSes) {
    const req = input.pendingUserInputsBySession[pendingSes.id]!;
    return {
      info: { level: 'waiting', rank: 1, label: '待确认' },
      targetSessionId: pendingSes.id,
      targetWorkflowRunId: null,
      preview: req.questions[0]?.question ?? '等待你的确认',
      sessionCount: openSessions.length,
    };
  }

  const rootRuns = runs.filter((r) => r.parentRunId === null && r.status !== 'completed');
  const rootAttentions = rootRuns.map((run) => ({
    run,
    attention: resolveDeepAttention(run, input.workflowRunsById),
  }));

  const waitingEntry = rootAttentions.find(
    (item) =>
      item.attention?.kind === 'waiting_input' ||
      item.attention?.kind === 'stopped_without_handoff',
  );
  if (waitingEntry?.attention) {
    const deepRun = input.workflowRunsById[waitingEntry.attention.deepRunId] ?? waitingEntry.run;
    return {
      info: {
        level: 'waiting',
        rank: 1,
        label: waitingEntry.attention.kind === 'stopped_without_handoff' ? '待推进' : '待确认',
      },
      targetSessionId:
        resolveWorkflowRunSessionId(deepRun, input.sessionsById, input.workflowRunsById) ??
        openSessions[0]?.id ??
        null,
      targetWorkflowRunId: deepRun.id,
      preview: waitingEntry.attention.message || deepRun.name,
      sessionCount: openSessions.length,
    };
  }

  const creationJob =
    input.workspaceCreationJob?.workspaceId === workspaceId ? input.workspaceCreationJob : null;
  if (creationJob?.phase === 'error') {
    return {
      info: { level: 'error', rank: 2, label: '异常' },
      targetSessionId: openSessions[0]?.id ?? null,
      targetWorkflowRunId: null,
      preview: '创建工作区失败',
      sessionCount: openSessions.length,
    };
  }

  const errorEntry = rootAttentions.find(
    (item) => item.attention?.kind === 'error' || item.attention?.kind === 'paused_limit',
  );
  if (errorEntry?.attention) {
    const deepRun = input.workflowRunsById[errorEntry.attention.deepRunId] ?? errorEntry.run;
    return {
      info: {
        level: 'error',
        rank: 2,
        label: errorEntry.attention.kind === 'paused_limit' ? '达上限' : '异常',
      },
      targetSessionId:
        resolveWorkflowRunSessionId(deepRun, input.sessionsById, input.workflowRunsById) ??
        openSessions[0]?.id ??
        null,
      targetWorkflowRunId: deepRun.id,
      preview: errorEntry.attention.message || deepRun.name,
      sessionCount: openSessions.length,
    };
  }

  const errorSes = openSessions.find((s) => s.status === 'error');
  if (errorSes) {
    return {
      info: { level: 'error', rank: 2, label: '异常' },
      targetSessionId: errorSes.id,
      targetWorkflowRunId: null,
      preview: errorSes.title,
      sessionCount: openSessions.length,
    };
  }

  if (creationJob) {
    return {
      info: { level: 'running', rank: 3, label: '运行中' },
      targetSessionId: openSessions[0]?.id ?? null,
      targetWorkflowRunId: null,
      preview: '正在准备新工作区',
      sessionCount: openSessions.length,
    };
  }

  const runningPrimarySes = openSessions.find(
    (s) => s.kind === 'primary' && s.status === 'running',
  );
  if (runningPrimarySes) {
    return {
      info: { level: 'running', rank: 3, label: '运行中' },
      targetSessionId: runningPrimarySes.id,
      targetWorkflowRunId: null,
      preview: runningPrimarySes.title,
      sessionCount: openSessions.length,
    };
  }

  const runningRun = rootRuns.find((r) => r.status === 'running');
  if (runningRun) {
    return {
      info: { level: 'running', rank: 3, label: '运行中' },
      targetSessionId:
        resolveWorkflowRunSessionId(runningRun, input.sessionsById, input.workflowRunsById) ??
        openSessions[0]?.id ??
        null,
      targetWorkflowRunId: runningRun.id,
      preview: formatRunningWorkflowPreview(runningRun, input.workflowRunsById),
      sessionCount: openSessions.length,
    };
  }

  const runningSes = openSessions.find((s) => s.status === 'running');
  if (runningSes) {
    return {
      info: { level: 'running', rank: 3, label: '运行中' },
      targetSessionId: runningSes.id,
      targetWorkflowRunId: null,
      preview: runningSes.title,
      sessionCount: openSessions.length,
    };
  }

  const unreadSes = openSessions.find((s) => Boolean(input.unreadCompletedSessionIds[s.id]));
  if (unreadSes) {
    return {
      info: { level: 'unread', rank: 4, label: '已完成' },
      targetSessionId: unreadSes.id,
      targetWorkflowRunId: null,
      preview: unreadSes.title,
      sessionCount: openSessions.length,
    };
  }

  return {
    info: { level: 'idle', rank: 9, label: '' },
    targetSessionId: openSessions[0]?.id ?? null,
    targetWorkflowRunId: null,
    preview: openSessions[0]?.title ?? '',
    sessionCount: openSessions.length,
  };
}

export function selectAttentionItems(input: AttentionSelectorInput): AttentionWorkspaceItem[] {
  const items: AttentionWorkspaceItem[] = [];
  for (const wsId of input.workspaceOrder) {
    const ws = input.workspacesById[wsId];
    if (!ws || ws.status !== 'active') continue;
    const summary = getWorkspaceAttentionInfo(ws.id, input);
    if (summary.info.level === 'idle') continue;
    items.push({
      workspace: ws,
      info: summary.info,
      preview: summary.preview,
      targetSessionId: summary.targetSessionId,
      targetWorkflowRunId: summary.targetWorkflowRunId,
      sessionCount: summary.sessionCount,
    });
  }
  return items.sort(
    (a, b) => a.info.rank - b.info.rank || b.workspace.lastUsedAt - a.workspace.lastUsedAt,
  );
}
