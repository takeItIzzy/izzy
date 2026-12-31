import { isSessionActivelyBoundToWorkflow, type WorkflowRun } from '@izzy/shared';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { EventBus } from '../http/wsHub';

export function findActiveBoundWorkflowRun(
  workflowRunRepo: WorkflowRunRepo,
  sessionId: string,
): { readonly run: WorkflowRun; readonly nodeId: string } | null {
  const found = workflowRunRepo.findBySessionId(sessionId);
  if (!found) return null;
  const ses = {
    id: sessionId,
    kind: 'workflow_node',
    workflowNodeRunId: `${found.run.id}:${found.nodeId}`,
  };
  return isSessionActivelyBoundToWorkflow(ses, found.run) ? found : null;
}

export function markSessionReadAndPublish(
  sessionRepo: SessionRepo,
  eventBus: EventBus,
  sessionId: string,
  upToTurnSeq: number,
): void {
  const nextRead = sessionRepo.markRead(sessionId, upToTurnSeq);
  if (nextRead !== null) {
    eventBus.publish({
      type: 'session_read_updated',
      sessionId,
      lastReadTurnSeq: nextRead,
    });
  }
}

export function clearExistingUnreadAndPublish(
  sessionRepo: SessionRepo,
  eventBus: EventBus,
  sessionId: string,
): void {
  const ses = sessionRepo.findById(sessionId);
  if (ses?.lastCompletedTurnSeq && ses.lastCompletedTurnSeq > (ses.lastReadTurnSeq ?? 0)) {
    markSessionReadAndPublish(sessionRepo, eventBus, sessionId, ses.lastCompletedTurnSeq);
  }
}

export function failWorkflowDispatchRun(opts: {
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly eventBus: EventBus;
  readonly sessionId: string;
  readonly err: unknown;
  readonly onChildError?: (failedRun: WorkflowRun, message: string, now: number) => void;
}): void {
  const message =
    opts.err instanceof Error ? opts.err.message : 'Failed to start workflow node turn';
  const found = opts.workflowRunRepo.findBySessionId(opts.sessionId);
  if (!found || found.run.currentNodeId !== found.nodeId) return;
  const prev = found.run.nodeStates[found.nodeId];
  if (!prev) return;
  const now = Date.now();
  const failedRun: WorkflowRun = {
    ...found.run,
    status: 'error',
    errorMessage: message,
    nodeStates: {
      ...found.run.nodeStates,
      [found.nodeId]: { ...prev, status: 'error' },
    },
    updatedAt: now,
  };
  opts.workflowRunRepo.update(failedRun);
  opts.eventBus.publish({ type: 'workflow_run_upserted', run: failedRun });
  if (failedRun.parentRunId || failedRun.parentSessionId) {
    opts.onChildError?.(failedRun, message, now);
  }
}
