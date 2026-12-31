import type { ServerWsEvent, Session, Turn, TurnItem, Workspace } from '@izzy/shared';
import type { NormalizedEntitiesState } from './entitiesSlice';
import { withRecordedTurnActivity } from './sessionActivityState';
import {
  clearSessionUnread,
  clearWorkspaceSessionUnreads,
  isSessionEligibleForUnread,
  mergeSessionWatermarksFromSessions,
} from './sessionReadReducer';
import { enforceTurnLru, touchLruKey } from './turnLruCache';
import {
  getPinnedSessionIds,
  isSessionPinned,
  markTurnsStale,
  pruneStaleTurnsForMap,
} from './turnStaleState';

export { clearSessionUnread, clearWorkspaceSessionUnreads, getPinnedSessionIds };
export { markTurnsStale } from './turnStaleState';

function sortPrimaryTabs(a: Session, b: Session): number {
  return a.openedAt - b.openedAt || a.createdAt - b.createdAt;
}

function sortSideSessions(a: Session, b: Session): number {
  return b.updatedAt - a.updatedAt;
}

export function rebuildSessionIndexes(sessionsById: Readonly<Record<string, Session>>): {
  primarySessionIdsByWorkspace: Record<string, string[]>;
  sideSessionIdsByParent: Record<string, string[]>;
} {
  const primaryBuckets = new Map<string, Session[]>();
  const sideBuckets = new Map<string, Session[]>();

  for (const ses of Object.values(sessionsById)) {
    if (ses.kind === 'primary') {
      const list = primaryBuckets.get(ses.workspaceId) ?? [];
      list.push(ses);
      primaryBuckets.set(ses.workspaceId, list);
    } else if (ses.kind === 'side' && ses.parentSessionId) {
      const list = sideBuckets.get(ses.parentSessionId) ?? [];
      list.push(ses);
      sideBuckets.set(ses.parentSessionId, list);
    }
  }

  const primarySessionIdsByWorkspace: Record<string, string[]> = {};
  for (const [wsId, list] of primaryBuckets) {
    primarySessionIdsByWorkspace[wsId] = list.sort(sortPrimaryTabs).map((s) => s.id);
  }

  const sideSessionIdsByParent: Record<string, string[]> = {};
  for (const [parentId, list] of sideBuckets) {
    sideSessionIdsByParent[parentId] = list.sort(sortSideSessions).map((s) => s.id);
  }

  return { primarySessionIdsByWorkspace, sideSessionIdsByParent };
}

export function upsertSessionsIntoState(
  state: NormalizedEntitiesState,
  sessions: readonly Session[],
): NormalizedEntitiesState {
  if (sessions.length === 0) return state;

  const nextSessionsById = { ...state.sessionsById };
  const touchedWorkspaces = new Set<string>();
  const touchedParents = new Set<string>();

  for (const ses of sessions) {
    const prev = nextSessionsById[ses.id];
    nextSessionsById[ses.id] = ses;
    if (ses.kind === 'primary' || prev?.kind === 'primary') {
      touchedWorkspaces.add(ses.workspaceId);
      if (prev && prev.workspaceId !== ses.workspaceId) {
        touchedWorkspaces.add(prev.workspaceId);
      }
    }
    if (ses.kind === 'side' && ses.parentSessionId) {
      touchedParents.add(ses.parentSessionId);
    }
    if (prev?.kind === 'side' && prev.parentSessionId) {
      touchedParents.add(prev.parentSessionId);
    }
  }

  let nextPrimaryByWs = state.primarySessionIdsByWorkspace;
  if (touchedWorkspaces.size > 0) {
    nextPrimaryByWs = { ...state.primarySessionIdsByWorkspace };
    for (const wsId of touchedWorkspaces) {
      const list = Object.values(nextSessionsById)
        .filter((s) => s.workspaceId === wsId && s.kind === 'primary')
        .sort(sortPrimaryTabs)
        .map((s) => s.id);
      if (list.length > 0) {
        nextPrimaryByWs[wsId] = list;
      } else {
        delete nextPrimaryByWs[wsId];
      }
    }
  }

  let nextSideByParent = state.sideSessionIdsByParent;
  if (touchedParents.size > 0) {
    nextSideByParent = { ...state.sideSessionIdsByParent };
    for (const parentId of touchedParents) {
      const list = Object.values(nextSessionsById)
        .filter((s) => s.kind === 'side' && s.parentSessionId === parentId)
        .sort(sortSideSessions)
        .map((s) => s.id);
      if (list.length > 0) {
        nextSideByParent[parentId] = list;
      } else {
        delete nextSideByParent[parentId];
      }
    }
  }

  const watermarks = mergeSessionWatermarksFromSessions(state, sessions);

  return {
    ...state,
    ...watermarks,
    sessionsById: nextSessionsById,
    primarySessionIdsByWorkspace: nextPrimaryByWs,
    sideSessionIdsByParent: nextSideByParent,
  };
}

export function countActiveWorktreesMap(workspacesById: Record<string, Workspace>): number {
  let count = 0;
  for (const ws of Object.values(workspacesById)) {
    if (ws.status === 'active' && ws.worktreeState === 'active') count++;
  }
  return count;
}

export function upsertWorkspaceAndSession(
  state: NormalizedEntitiesState,
  workspace: Workspace,
  session?: Session,
): NormalizedEntitiesState {
  const exists = Boolean(state.workspacesById[workspace.id]);
  const nextWorkspaces = { ...state.workspacesById, [workspace.id]: workspace };
  const baseState: NormalizedEntitiesState = session
    ? upsertSessionsIntoState(state, [session])
    : state;

  return {
    ...baseState,
    workspacesById: nextWorkspaces,
    workspaceOrder: exists ? state.workspaceOrder : [workspace.id, ...state.workspaceOrder],
    activeWorktreeCount: countActiveWorktreesMap(nextWorkspaces),
  };
}

export function hasCompleteTurnsCache(
  state: Pick<NormalizedEntitiesState, 'turnsBySession' | 'hasMoreTurnsBySession'>,
  sessionId: string,
): boolean {
  const turns = state.turnsBySession[sessionId];
  if (turns === undefined) return false;
  if (turns.length === 0) return true;
  return turns[0]!.seq <= 1 || Boolean(state.hasMoreTurnsBySession[sessionId]);
}

export function reduceTurnsPage(
  state: NormalizedEntitiesState,
  sessionId: string,
  incoming: readonly Turn[],
  hasMore: boolean,
  prepend: boolean,
  activeSessionIds: string | readonly string[] | null,
  clearStale = true,
): NormalizedEntitiesState {
  const existing = state.turnsBySession[sessionId] ?? [];
  let merged: Turn[];
  if (!prepend) {
    merged = [...incoming];
  } else {
    const existingIds = new Set(existing.map((t) => t.id));
    merged = [...incoming.filter((t) => !existingIds.has(t.id)), ...existing];
  }

  const nextTurns = { ...state.turnsBySession, [sessionId]: merged };
  const nextHasMore = { ...state.hasMoreTurnsBySession, [sessionId]: hasMore };
  const nextOrder = touchLruKey(state.turnLruOrder, sessionId);
  const evicted = enforceTurnLru(
    nextTurns,
    nextHasMore,
    nextOrder,
    getPinnedSessionIds(state.sessionsById, state.pendingUserInputsBySession, activeSessionIds),
  );

  let nextTurnLoadErrors = state.turnLoadErrorBySession;
  if (sessionId in state.turnLoadErrorBySession) {
    nextTurnLoadErrors = { ...state.turnLoadErrorBySession };
    delete nextTurnLoadErrors[sessionId];
  }

  let nextStaleTurns = pruneStaleTurnsForMap(state.staleTurnsBySession, evicted.turnsBySession);
  if (!prepend && clearStale && sessionId in nextStaleTurns) {
    nextStaleTurns = { ...nextStaleTurns };
    delete nextStaleTurns[sessionId];
  }

  return {
    ...state,
    turnsBySession: evicted.turnsBySession,
    hasMoreTurnsBySession: evicted.hasMoreBySession,
    staleTurnsBySession: nextStaleTurns,
    turnLoadErrorBySession: nextTurnLoadErrors,
    turnLruOrder: evicted.lruOrder,
  };
}

export function mergeSendTurnResult(
  state: NormalizedEntitiesState,
  sessionId: string,
  res: {
    readonly workspace: Workspace;
    readonly session: Session;
    readonly turn: Turn;
    readonly steered?: boolean;
  },
  pinnedSessionIds: string | readonly string[] | null = sessionId,
): NormalizedEntitiesState {
  const cachedTurns = state.turnsBySession[sessionId];
  const prevTurns = cachedTurns ?? [];
  const existingTurn = prevTurns.find((t) => t.id === res.turn.id);
  const existingSes = state.sessionsById[res.session.id];
  const existingWs = state.workspacesById[res.workspace.id];
  const staleRunningSes =
    existingTurn !== undefined &&
    existingTurn.status !== 'running' &&
    res.session.status === 'running';
  const mergedSession =
    existingSes && (existingSes.updatedAt > res.session.updatedAt || staleRunningSes)
      ? existingSes
      : res.session;
  const mergedWorkspace =
    existingWs && existingWs.lastUsedAt > res.workspace.lastUsedAt ? existingWs : res.workspace;
  const withActivity = withRecordedTurnActivity(
    upsertWorkspaceAndSession(state, mergedWorkspace, mergedSession),
    res.session.id,
    res.turn.createdAt,
  );
  const hasTurn = existingTurn !== undefined;
  const mergedTurns = !hasTurn
    ? [...prevTurns, res.turn]
    : res.steered
      ? prevTurns.map((t) => {
          if (t.id !== res.turn.id) return t;
          const byId = new Map(t.items.map((it) => [it.id, it]));
          for (const it of res.turn.items) {
            if (!byId.has(it.id)) byId.set(it.id, it);
          }
          const items = Array.from(byId.values()).sort((a, b) => a.seq - b.seq);
          return t.status === 'running' ? { ...res.turn, items } : { ...t, items };
        })
      : prevTurns;

  const nextHasMore =
    cachedTurns === undefined
      ? res.turn.seq > 1
      : (withActivity.hasMoreTurnsBySession[sessionId] ?? false);

  return reduceTurnsPage(
    withActivity,
    sessionId,
    mergedTurns,
    nextHasMore,
    false,
    pinnedSessionIds,
    false,
  );
}

function upsertTurnItemInList(items: readonly TurnItem[], nextItem: TurnItem): TurnItem[] {
  const idx = items.findIndex((it) => it.id === nextItem.id);
  if (idx === -1) {
    return [...items, nextItem].sort((a, b) => a.seq - b.seq);
  }
  const copy = [...items];
  copy[idx] = nextItem;
  return copy;
}

export function reduceTurnStartedEvent(
  state: NormalizedEntitiesState,
  event: Extract<ServerWsEvent, { type: 'turn_started' }>,
  activeSessionIds: string | readonly string[] | null,
): NormalizedEntitiesState {
  const withActivity = withRecordedTurnActivity(
    clearSessionUnread(state, event.sessionId),
    event.sessionId,
    event.turn.createdAt,
  );
  const cached = withActivity.turnsBySession[event.sessionId];
  if (cached === undefined && event.turn.seq > 1) {
    return withActivity;
  }
  const existing = cached ?? [];
  if (existing.some((t) => t.id === event.turn.id)) {
    return !isSessionPinned(activeSessionIds, event.sessionId)
      ? markTurnsStale(withActivity, [event.sessionId])
      : withActivity;
  }
  const nextTurns = {
    ...withActivity.turnsBySession,
    [event.sessionId]: [...existing, event.turn],
  };
  const nextHasMore =
    cached === undefined
      ? { ...withActivity.hasMoreTurnsBySession, [event.sessionId]: false }
      : withActivity.hasMoreTurnsBySession;
  const nextOrder = touchLruKey(withActivity.turnLruOrder, event.sessionId);
  const evicted = enforceTurnLru(
    nextTurns,
    nextHasMore,
    nextOrder,
    getPinnedSessionIds(
      withActivity.sessionsById,
      withActivity.pendingUserInputsBySession,
      activeSessionIds,
    ),
  );
  const updated: NormalizedEntitiesState = {
    ...withActivity,
    turnsBySession: evicted.turnsBySession,
    hasMoreTurnsBySession: evicted.hasMoreBySession,
    staleTurnsBySession: pruneStaleTurnsForMap(
      withActivity.staleTurnsBySession,
      evicted.turnsBySession,
    ),
    turnLruOrder: evicted.lruOrder,
  };
  return !isSessionPinned(activeSessionIds, event.sessionId)
    ? markTurnsStale(updated, [event.sessionId])
    : updated;
}

export function reduceTurnItemDeltaEvent(
  state: NormalizedEntitiesState,
  event: Extract<ServerWsEvent, { type: 'turn_item_delta' }>,
): NormalizedEntitiesState {
  const turns = state.turnsBySession[event.sessionId];
  if (!turns) return state;
  const turnIdx = turns.findIndex((t) => t.id === event.turnId);
  if (turnIdx === -1) return state;

  const targetTurn = turns[turnIdx]!;
  const itemIdx = targetTurn.items.findIndex((it) => it.id === event.itemId);
  let nextItems: TurnItem[];
  if (itemIdx === -1) {
    const created: TurnItem =
      event.itemType === 'reasoning'
        ? { id: event.itemId, seq: event.seq, type: 'reasoning', text: event.textDelta }
        : { id: event.itemId, seq: event.seq, type: 'assistant_text', text: event.textDelta };
    nextItems = [...targetTurn.items, created].sort((a, b) => a.seq - b.seq);
  } else {
    const cur = targetTurn.items[itemIdx]!;
    if (cur.type !== 'assistant_text' && cur.type !== 'reasoning') return state;
    nextItems = [...targetTurn.items];
    nextItems[itemIdx] = { ...cur, text: cur.text + event.textDelta };
  }

  const nextTurnsForSession = [...turns];
  nextTurnsForSession[turnIdx] = { ...targetTurn, items: nextItems };
  return {
    ...state,
    turnsBySession: { ...state.turnsBySession, [event.sessionId]: nextTurnsForSession },
  };
}

export function reduceTurnItemUpsertEvent(
  state: NormalizedEntitiesState,
  event: Extract<ServerWsEvent, { type: 'turn_item_upsert' }>,
): NormalizedEntitiesState {
  const turns = state.turnsBySession[event.sessionId];
  if (!turns) return state;
  const turnIdx = turns.findIndex((t) => t.id === event.turnId);
  if (turnIdx === -1) return state;

  const targetTurn = turns[turnIdx]!;
  const nextTurnsForSession = [...turns];
  nextTurnsForSession[turnIdx] = {
    ...targetTurn,
    items: upsertTurnItemInList(targetTurn.items, event.item),
  };
  return {
    ...state,
    turnsBySession: { ...state.turnsBySession, [event.sessionId]: nextTurnsForSession },
  };
}

export function reduceHydrateTurnItems(
  state: NormalizedEntitiesState,
  sessionId: string,
  turnId: string,
  items: readonly TurnItem[],
): NormalizedEntitiesState {
  const turns = state.turnsBySession[sessionId];
  if (!turns) return state;
  const turnIdx = turns.findIndex((t) => t.id === turnId);
  if (turnIdx === -1) return state;

  const targetTurn = turns[turnIdx]!;
  const nextTurn: Turn = { ...targetTurn, items: [...items] };
  delete nextTurn.collapsedTrace;
  const nextTurnsForSession = [...turns];
  nextTurnsForSession[turnIdx] = nextTurn;
  return {
    ...state,
    turnsBySession: { ...state.turnsBySession, [sessionId]: nextTurnsForSession },
  };
}

export function reduceTurnFinishedEvent(
  state: NormalizedEntitiesState,
  event: Extract<ServerWsEvent, { type: 'turn_finished' }>,
  activeSessionIds: string | readonly string[] | null,
  opts?: { readonly activelyViewedSessionId?: string | null },
): NormalizedEntitiesState {
  const finishedSes = state.sessionsById[event.sessionId];
  const isPinned = isSessionPinned(activeSessionIds, event.sessionId);
  const isActivelyViewed =
    opts !== undefined ? opts.activelyViewedSessionId === event.sessionId : isPinned;
  const turns = state.turnsBySession[event.sessionId];
  const turnIdx = turns ? turns.findIndex((t) => t.id === event.turnId) : -1;

  let sessionLastCompletedSeqById = state.sessionLastCompletedSeqById;
  let unreadCompletedSessionIds = state.unreadCompletedSessionIds;
  if (
    event.status === 'completed' &&
    finishedSes &&
    (finishedSes.kind === 'primary' ||
      (finishedSes.kind === 'workflow_node' && finishedSes.closedAt === undefined))
  ) {
    const prevCompleted = state.sessionLastCompletedSeqById[event.sessionId] ?? 0;
    const cachedSeq = turnIdx >= 0 ? turns![turnIdx]!.seq : undefined;
    const nextCompleted = Math.max(prevCompleted, event.turnSeq ?? cachedSeq ?? prevCompleted + 1);
    if (nextCompleted !== prevCompleted || !(event.sessionId in sessionLastCompletedSeqById)) {
      sessionLastCompletedSeqById = {
        ...sessionLastCompletedSeqById,
        [event.sessionId]: nextCompleted,
      };
    }
    const readSeq = state.sessionLastReadSeqById[event.sessionId] ?? 0;
    if (
      !isActivelyViewed &&
      isSessionEligibleForUnread(finishedSes, state.workspacesById) &&
      nextCompleted > readSeq &&
      !unreadCompletedSessionIds[event.sessionId]
    ) {
      unreadCompletedSessionIds = { ...unreadCompletedSessionIds, [event.sessionId]: true };
    }
  }
  const readChanged =
    sessionLastCompletedSeqById !== state.sessionLastCompletedSeqById ||
    unreadCompletedSessionIds !== state.unreadCompletedSessionIds;
  if (!turns) {
    return readChanged
      ? { ...state, sessionLastCompletedSeqById, unreadCompletedSessionIds }
      : state;
  }
  const staleState = !isPinned ? markTurnsStale(state, [event.sessionId]) : state;
  if (turnIdx === -1) {
    return readChanged || staleState !== state
      ? { ...staleState, sessionLastCompletedSeqById, unreadCompletedSessionIds }
      : state;
  }

  const nextTurnsForSession = [...turns];
  nextTurnsForSession[turnIdx] = {
    ...turns[turnIdx]!,
    status: event.status,
    completedAt: event.completedAt,
    ...(event.gitHeadAfter ? { gitHeadAfter: event.gitHeadAfter } : {}),
  };
  return {
    ...staleState,
    sessionLastCompletedSeqById,
    unreadCompletedSessionIds,
    turnsBySession: { ...staleState.turnsBySession, [event.sessionId]: nextTurnsForSession },
  };
}
