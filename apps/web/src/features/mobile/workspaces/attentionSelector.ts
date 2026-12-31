import type { PendingUserInputRequest, Session, WorkflowRun, Workspace } from '@izzy/shared';
import {
  resolveWorkflowRunSessionId,
  selectWorkspaceStatusAggregate,
  type WorkspaceStatusInfo,
  type WorkspaceStatusLevel,
} from '@/features/workspaces/workspaceStatusSelector';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSlice';

export { resolveWorkflowRunSessionId };

export type WorkspaceAttentionLevel = WorkspaceStatusLevel;
export type WorkspaceAttentionInfo = WorkspaceStatusInfo;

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
  readonly sessionIdsByWorkspace?: Readonly<Record<string, readonly string[]>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly pendingUserInputsBySession: Readonly<Record<string, PendingUserInputRequest>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowRunIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly workspaceCreationJob?: Pick<WorkspaceCreationJob, 'workspaceId' | 'phase'> | null;
}

export function getWorkspaceAttentionInfo(
  workspaceId: string,
  input: Omit<AttentionSelectorInput, 'workspaceOrder' | 'workspacesById'> & {
    readonly workspacesById?: Readonly<Record<string, Workspace>>;
  },
): {
  readonly info: WorkspaceAttentionInfo;
  readonly targetSessionId: string | null;
  readonly targetWorkflowRunId: string | null;
  readonly preview: string;
  readonly sessionCount: number;
} {
  const agg = selectWorkspaceStatusAggregate(workspaceId, input);
  return {
    info: agg.primary.info,
    targetSessionId: agg.primary.targetSessionId,
    targetWorkflowRunId: agg.primary.targetWorkflowRunId,
    preview: agg.primary.preview,
    sessionCount: agg.sessionCount,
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

export function selectRunningAttentionItems(
  input: AttentionSelectorInput,
): AttentionWorkspaceItem[] {
  const items: AttentionWorkspaceItem[] = [];
  for (const wsId of input.workspaceOrder) {
    const ws = input.workspacesById[wsId];
    if (!ws || ws.status !== 'active') continue;
    const agg = selectWorkspaceStatusAggregate(ws.id, input);
    if (!agg.hasRunning || !agg.runningTarget) continue;
    items.push({
      workspace: ws,
      info: agg.runningTarget.info,
      preview: agg.runningTarget.preview,
      targetSessionId: agg.runningTarget.targetSessionId,
      targetWorkflowRunId: agg.runningTarget.targetWorkflowRunId,
      sessionCount: agg.sessionCount,
    });
  }
  return items.sort((a, b) => b.workspace.lastUsedAt - a.workspace.lastUsedAt);
}
