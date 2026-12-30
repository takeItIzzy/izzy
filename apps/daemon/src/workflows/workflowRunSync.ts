import {
  isAgentWorkflowNode,
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  type PendingUserInputRequest,
  TurnStatus,
  WorkflowRun,
} from '@izzy/shared';
import { mergeUniqueIds, nextRunTimestamp } from './workflowStateMachine';

function formatPendingPrompt(pending: PendingUserInputRequest): string {
  const firstQ = pending.questions[0]?.question?.trim();
  return pending.title?.trim() || firstQ || '等待用户回答';
}

export function applyTurnStartedToRun(
  run: WorkflowRun,
  nodeId: string,
  now: number,
): WorkflowRun | null {
  if (run.currentNodeId !== nodeId) return null;
  if (
    run.status !== 'error' &&
    run.status !== 'paused' &&
    run.status !== 'stopped_without_handoff' &&
    run.status !== 'waiting_input'
  ) {
    return null;
  }
  const prev = run.nodeStates[nodeId];
  if (!prev) return null;
  return {
    ...run,
    status: 'running',
    errorMessage: null,
    pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: {
        ...prev,
        status: prev.status === 'waiting_subworkflow' && prev.waitingSubworkflowRunId
          ? 'waiting_subworkflow'
          : 'running',
      },
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function applyTurnSettledToRun(opts: {
  readonly run: WorkflowRun;
  readonly nodeId: string;
  readonly finalStatus: TurnStatus;
  readonly replySummary: string;
  readonly artifactIds: readonly string[];
  readonly errorMessage?: string;
  readonly hasPendingUserInput: boolean;
  readonly keepWaitingSubworkflow?: boolean;
  readonly now: number;
}): WorkflowRun | null {
  const { run, nodeId } = opts;
  if (run.currentNodeId !== nodeId) return null;
  if (run.status === 'completed' || run.status === 'draft' || run.status === 'paused_limit') {
    return null;
  }
  const node = run.graph.nodes.find((n) => n.id === nodeId);
  const prev = run.nodeStates[nodeId];
  if (!node || !prev) return null;

  const mergedArts = mergeUniqueIds(prev.artifactIds, opts.artifactIds);
  const latestSummary = opts.replySummary.trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);

  let nextRunStatus = run.status;
  let nextNodeStatus = prev.status;
  let errorMessage: string | null = null;

  if (opts.finalStatus === 'failed') {
    nextRunStatus = 'error';
    nextNodeStatus = 'error';
    errorMessage = opts.errorMessage ?? '节点执行失败';
  } else if (opts.finalStatus === 'interrupted') {
    nextRunStatus = 'paused';
    nextNodeStatus = prev.status === 'done' ? 'done' : 'waiting_input';
  } else if (opts.hasPendingUserInput) {
    nextRunStatus = 'waiting_input';
    nextNodeStatus = 'waiting_input';
  } else if (opts.keepWaitingSubworkflow) {
    nextRunStatus = 'running';
    nextNodeStatus = 'waiting_subworkflow';
  } else if (isAgentWorkflowNode(node) && node.mode === 'auto') {
    nextRunStatus = 'stopped_without_handoff';
    nextNodeStatus = 'waiting_input';
  } else {
    nextRunStatus = 'waiting_input';
    nextNodeStatus = 'waiting_input';
  }

  const preserveAutoSummary =
    isAgentWorkflowNode(node) &&
    node.mode === 'auto' &&
    prev.summary.trim().length > 0 &&
    (opts.finalStatus === 'failed' ||
      opts.finalStatus === 'interrupted' ||
      nextRunStatus === 'stopped_without_handoff');
  const nextSummary = preserveAutoSummary ? prev.summary : latestSummary || prev.summary;

  return {
    ...run,
    status: nextRunStatus,
    errorMessage,
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: {
        ...prev,
        status: nextNodeStatus,
        summary: nextSummary,
        artifactIds: mergedArts,
      },
    },
    updatedAt: nextRunTimestamp(run.updatedAt, opts.now),
  };
}

export function applyUserInputChangedToRun(opts: {
  readonly run: WorkflowRun;
  readonly nodeId: string;
  readonly pending: PendingUserInputRequest | null;
  readonly isSessionRunning: boolean;
  readonly now: number;
}): WorkflowRun | null {
  const { run, nodeId, pending, isSessionRunning, now } = opts;
  if (run.currentNodeId !== nodeId) return null;
  if (run.status === 'completed' || run.status === 'draft' || run.status === 'paused_limit') {
    return null;
  }
  const prev = run.nodeStates[nodeId];
  if (!prev) return null;

  const updatedAt = nextRunTimestamp(run.updatedAt, now);
  if (pending) {
    return {
      ...run,
      status: 'waiting_input',
      pendingQuestionPrompt: formatPendingPrompt(pending),
      nodeStates: { ...run.nodeStates, [nodeId]: { ...prev, status: 'waiting_input' } },
      updatedAt,
    };
  }
  return {
    ...run,
    status: isSessionRunning ? 'running' : run.status,
    pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: { ...prev, status: isSessionRunning ? 'running' : prev.status },
    },
    updatedAt,
  };
}
