import type { PendingUserInputRequest, Session, Turn } from '@izzy/shared';
import type { NormalizedEntitiesState } from './entitiesSlice';

export function getPinnedSessionIds(
  sessionsById: Record<string, Session>,
  pendingUserInputsBySession: Record<string, PendingUserInputRequest>,
  activeSessionIds: string | readonly string[] | null,
): Set<string> {
  const pinned = new Set<string>();
  if (typeof activeSessionIds === 'string') {
    pinned.add(activeSessionIds);
  } else if (Array.isArray(activeSessionIds)) {
    for (const id of activeSessionIds) {
      if (id) pinned.add(id);
    }
  }
  for (const ses of Object.values(sessionsById)) {
    if (ses.status === 'running') pinned.add(ses.id);
  }
  for (const sessionId of Object.keys(pendingUserInputsBySession)) {
    pinned.add(sessionId);
  }
  return pinned;
}

export function isSessionPinned(
  activeSessionIds: string | readonly string[] | null,
  sessionId: string,
): boolean {
  return typeof activeSessionIds === 'string'
    ? activeSessionIds === sessionId
    : Array.isArray(activeSessionIds) && activeSessionIds.includes(sessionId);
}

export function markTurnsStale(
  state: NormalizedEntitiesState,
  sessionIds: readonly string[],
): NormalizedEntitiesState {
  let nextStale: Record<string, true> | null = null;
  for (const sid of sessionIds) {
    if (!sid || state.turnsBySession[sid] === undefined || state.staleTurnsBySession[sid]) {
      continue;
    }
    if (!nextStale) nextStale = { ...state.staleTurnsBySession };
    nextStale[sid] = true;
  }
  return nextStale ? { ...state, staleTurnsBySession: nextStale } : state;
}

export function pruneStaleTurnsForMap(
  stale: Record<string, true>,
  turnsBySession: Record<string, Turn[]>,
): Record<string, true> {
  let next: Record<string, true> | null = null;
  for (const sid of Object.keys(stale)) {
    if (!(sid in turnsBySession)) {
      if (!next) next = { ...stale };
      delete next[sid];
    }
  }
  return next ?? stale;
}
