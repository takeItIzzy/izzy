import type { Session, Workspace } from '@izzy/shared';
import type { NormalizedEntitiesState } from './entitiesSlice';

export function isSessionEligibleForUnread(
  ses: Session | undefined,
  workspacesById: Readonly<Record<string, Workspace>>,
): boolean {
  return Boolean(
    ses &&
    ses.kind === 'primary' &&
    ses.closedAt === undefined &&
    workspacesById[ses.workspaceId]?.status === 'active',
  );
}

export function clearSessionUnread(
  state: NormalizedEntitiesState,
  sessionId: string | null | undefined,
): NormalizedEntitiesState {
  if (!sessionId || !state.unreadCompletedSessionIds[sessionId]) return state;
  const next = { ...state.unreadCompletedSessionIds };
  delete next[sessionId];
  return { ...state, unreadCompletedSessionIds: next };
}

export function clearWorkspaceSessionUnreads(
  state: NormalizedEntitiesState,
  workspaceId: string,
): NormalizedEntitiesState {
  const sessionIds = state.primarySessionIdsByWorkspace[workspaceId];
  if (!sessionIds || sessionIds.length === 0) return state;
  let next: Record<string, true> | null = null;
  for (const sid of sessionIds) {
    if (state.unreadCompletedSessionIds[sid]) {
      if (!next) next = { ...state.unreadCompletedSessionIds };
      delete next[sid];
    }
  }
  return next ? { ...state, unreadCompletedSessionIds: next } : state;
}

export function markSessionReadOptimistic(
  state: NormalizedEntitiesState,
  sessionId: string | null | undefined,
): { readonly nextState: NormalizedEntitiesState; readonly seqToReport: number | null } {
  if (!sessionId) {
    return { nextState: state, seqToReport: null };
  }
  const completedSeq = state.sessionLastCompletedSeqById[sessionId] ?? 0;
  const prevReadSeq = state.sessionLastReadSeqById[sessionId] ?? 0;
  const seqToReport = completedSeq > prevReadSeq ? completedSeq : null;
  const wasUnread = Boolean(state.unreadCompletedSessionIds[sessionId]);

  if (!wasUnread && seqToReport === null) {
    return { nextState: state, seqToReport: null };
  }

  let nextUnread = state.unreadCompletedSessionIds;
  if (wasUnread) {
    nextUnread = { ...state.unreadCompletedSessionIds };
    delete nextUnread[sessionId];
  }
  const nextReadMap =
    seqToReport !== null
      ? { ...state.sessionLastReadSeqById, [sessionId]: completedSeq }
      : state.sessionLastReadSeqById;

  return {
    nextState: {
      ...state,
      unreadCompletedSessionIds: nextUnread,
      sessionLastReadSeqById: nextReadMap,
    },
    seqToReport,
  };
}

/**
 * Applies authoritative server lastReadTurnSeq without mutating sessionsById so
 * chat panes, headers, composers, and unaffected rows never re-render.
 */
export function reduceSessionReadUpdated(
  state: NormalizedEntitiesState,
  sessionId: string,
  lastReadTurnSeq: number,
): NormalizedEntitiesState {
  const prevReadSeq = state.sessionLastReadSeqById[sessionId] ?? 0;
  const completedSeq = state.sessionLastCompletedSeqById[sessionId] ?? 0;
  const ses = state.sessionsById[sessionId];
  const shouldBeUnread =
    isSessionEligibleForUnread(ses, state.workspacesById) &&
    ses!.status !== 'running' &&
    completedSeq > lastReadTurnSeq;
  const wasUnread = Boolean(state.unreadCompletedSessionIds[sessionId]);

  if (lastReadTurnSeq === prevReadSeq && shouldBeUnread === wasUnread) {
    return state;
  }

  let nextUnread = state.unreadCompletedSessionIds;
  if (shouldBeUnread !== wasUnread) {
    nextUnread = { ...state.unreadCompletedSessionIds };
    if (shouldBeUnread) {
      nextUnread[sessionId] = true;
    } else {
      delete nextUnread[sessionId];
    }
  }

  const nextReadMap =
    lastReadTurnSeq === prevReadSeq && sessionId in state.sessionLastReadSeqById
      ? state.sessionLastReadSeqById
      : { ...state.sessionLastReadSeqById, [sessionId]: lastReadTurnSeq };

  return {
    ...state,
    sessionLastReadSeqById: nextReadMap,
    unreadCompletedSessionIds: nextUnread,
  };
}

export function buildBootstrapReadState(
  prev: NormalizedEntitiesState,
  sessionsById: Readonly<Record<string, Session>>,
  workspacesById: Readonly<Record<string, Workspace>>,
): {
  readonly sessionLastCompletedSeqById: Record<string, number>;
  readonly sessionLastReadSeqById: Record<string, number>;
  readonly unreadCompletedSessionIds: Record<string, true>;
} {
  const sessionLastCompletedSeqById: Record<string, number> = {};
  const sessionLastReadSeqById: Record<string, number> = {};
  const unreadCompletedSessionIds: Record<string, true> = {};

  for (const ses of Object.values(sessionsById)) {
    const eligible = isSessionEligibleForUnread(ses, workspacesById);
    if (ses.lastCompletedTurnSeq !== undefined && ses.lastReadTurnSeq !== undefined) {
      sessionLastCompletedSeqById[ses.id] = ses.lastCompletedTurnSeq;
      sessionLastReadSeqById[ses.id] = ses.lastReadTurnSeq;
      if (eligible && ses.status !== 'running' && ses.lastCompletedTurnSeq > ses.lastReadTurnSeq) {
        unreadCompletedSessionIds[ses.id] = true;
      }
    } else {
      const prevCompleted = prev.sessionLastCompletedSeqById[ses.id];
      const prevRead = prev.sessionLastReadSeqById[ses.id];
      if (prevCompleted !== undefined) sessionLastCompletedSeqById[ses.id] = prevCompleted;
      if (prevRead !== undefined) sessionLastReadSeqById[ses.id] = prevRead;
      if (eligible && prev.unreadCompletedSessionIds[ses.id]) {
        unreadCompletedSessionIds[ses.id] = true;
      }
    }
  }

  return {
    sessionLastCompletedSeqById,
    sessionLastReadSeqById,
    unreadCompletedSessionIds,
  };
}

/**
 * Monotonically merges watermarks arriving inside session_updated so an
 * in-flight session_updated never regresses an optimistic local read.
 */
export function mergeSessionWatermarksFromSessions(
  state: NormalizedEntitiesState,
  sessions: readonly Session[],
): Pick<
  NormalizedEntitiesState,
  'sessionLastCompletedSeqById' | 'sessionLastReadSeqById' | 'unreadCompletedSessionIds'
> {
  let nextCompleted = state.sessionLastCompletedSeqById;
  let nextRead = state.sessionLastReadSeqById;
  let nextUnread = state.unreadCompletedSessionIds;

  for (const ses of sessions) {
    if (ses.lastCompletedTurnSeq !== undefined) {
      const prevCompleted = nextCompleted[ses.id] ?? 0;
      const mergedCompleted = Math.max(prevCompleted, ses.lastCompletedTurnSeq);
      if (mergedCompleted !== prevCompleted || !(ses.id in nextCompleted)) {
        if (nextCompleted === state.sessionLastCompletedSeqById) {
          nextCompleted = { ...state.sessionLastCompletedSeqById };
        }
        nextCompleted[ses.id] = mergedCompleted;
      }
    }
    if (ses.lastReadTurnSeq !== undefined) {
      const prevRead = nextRead[ses.id] ?? 0;
      const mergedRead = Math.max(prevRead, ses.lastReadTurnSeq);
      if (mergedRead !== prevRead || !(ses.id in nextRead)) {
        if (nextRead === state.sessionLastReadSeqById) {
          nextRead = { ...state.sessionLastReadSeqById };
        }
        nextRead[ses.id] = mergedRead;
      }
    }
    if (ses.closedAt !== undefined && nextUnread[ses.id]) {
      if (nextUnread === state.unreadCompletedSessionIds) {
        nextUnread = { ...state.unreadCompletedSessionIds };
      }
      delete nextUnread[ses.id];
    }
  }

  return {
    sessionLastCompletedSeqById: nextCompleted,
    sessionLastReadSeqById: nextRead,
    unreadCompletedSessionIds: nextUnread,
  };
}
