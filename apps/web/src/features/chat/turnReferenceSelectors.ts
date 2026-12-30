import type { MessageOrigin, Session, Turn, WorkflowRun } from '@izzy/shared';

export const EMPTY_SESSIONS: Readonly<Record<string, Session>> = {};
export const EMPTY_WORKFLOW_RUNS: Readonly<Record<string, WorkflowRun>> = {};

export interface TurnReferenceIds {
  readonly originSessionIds: readonly string[];
  readonly wakeupChildRunIds: readonly string[];
}

function collectOriginIds(
  origin: MessageOrigin | undefined,
  originSessionId: string | undefined,
  sessionIds: Set<string>,
  childRunIds: Set<string>,
): void {
  if (originSessionId) sessionIds.add(originSessionId);
  if (!origin) return;
  if (origin.kind === 'session_message' || origin.kind === 'workflow_handoff') {
    if (origin.sourceSessionId) sessionIds.add(origin.sourceSessionId);
  } else if (origin.kind === 'subworkflow_wakeup') {
    if (origin.childRunId) childRunIds.add(origin.childRunId);
  }
}

export function collectTurnReferenceIds(turn: Turn): TurnReferenceIds {
  const sessionIds = new Set<string>();
  const childRunIds = new Set<string>();
  collectOriginIds(turn.origin, turn.originSessionId, sessionIds, childRunIds);
  if (turn.userMessages) {
    for (const msg of turn.userMessages) {
      collectOriginIds(msg.origin, msg.originSessionId, sessionIds, childRunIds);
    }
  }
  return {
    originSessionIds: Array.from(sessionIds),
    wakeupChildRunIds: Array.from(childRunIds),
  };
}

export function selectReferencedSessions(
  sessionsById: Readonly<Record<string, Session>>,
  ids: readonly string[],
): Readonly<Record<string, Session>> {
  if (ids.length === 0) return EMPTY_SESSIONS;
  const out: Record<string, Session> = {};
  for (const id of ids) {
    const ses = sessionsById[id];
    if (ses) out[id] = ses;
  }
  return out;
}

export type ResolvedOriginTarget =
  | { readonly kind: 'side'; readonly sessionId: string }
  | { readonly kind: 'session'; readonly workspaceId: string; readonly sessionId: string }
  | { readonly kind: 'node'; readonly sessionId: string }
  | { readonly kind: 'workflow'; readonly workspaceId: string; readonly runId: string }
  | { readonly kind: 'butler' }
  | null;

export function resolveOriginTarget(
  origin: MessageOrigin,
  sessionsById: Readonly<Record<string, Session>>,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
  hasSideHandler: boolean,
): ResolvedOriginTarget {
  if (origin.kind === 'session_message') {
    const targetSes = sessionsById[origin.sourceSessionId];
    if (targetSes?.kind === 'side' && hasSideHandler) {
      return { kind: 'side', sessionId: origin.sourceSessionId };
    }
    return targetSes
      ? { kind: 'session', workspaceId: targetSes.workspaceId, sessionId: targetSes.id }
      : { kind: 'node', sessionId: origin.sourceSessionId };
  }
  if (origin.kind === 'workflow_handoff') {
    const targetSes = origin.sourceSessionId ? sessionsById[origin.sourceSessionId] : undefined;
    if (targetSes)
      return { kind: 'session', workspaceId: targetSes.workspaceId, sessionId: targetSes.id };
    const sourceRun = workflowRunsById[origin.sourceRunId];
    return sourceRun
      ? { kind: 'workflow', workspaceId: sourceRun.workspaceId, runId: sourceRun.id }
      : null;
  }
  if (origin.kind === 'subworkflow_wakeup') {
    const child = workflowRunsById[origin.childRunId];
    return child ? { kind: 'workflow', workspaceId: child.workspaceId, runId: child.id } : null;
  }
  return origin.kind === 'butler_dispatch' ? { kind: 'butler' } : null;
}

export function selectReferencedWorkflowRuns(
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
  ids: readonly string[],
): Readonly<Record<string, WorkflowRun>> {
  if (ids.length === 0) return EMPTY_WORKFLOW_RUNS;
  const out: Record<string, WorkflowRun> = {};
  for (const id of ids) {
    const run = workflowRunsById[id];
    if (run) out[id] = run;
  }
  return out;
}
