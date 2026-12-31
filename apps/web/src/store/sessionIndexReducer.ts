import type { Session } from '@izzy/shared';
import type { NormalizedEntitiesState } from './entitiesSlice';
import { mergeSessionWatermarksFromSessions } from './sessionReadReducer';

function sortPrimaryTabs(a: Session, b: Session): number {
  return a.openedAt - b.openedAt || a.createdAt - b.createdAt;
}

function sortSideSessions(a: Session, b: Session): number {
  return b.updatedAt - a.updatedAt;
}

export function rebuildSessionIndexes(sessionsById: Readonly<Record<string, Session>>): {
  sessionIdsByWorkspace: Record<string, string[]>;
  primarySessionIdsByWorkspace: Record<string, string[]>;
  sideSessionIdsByParent: Record<string, string[]>;
} {
  const allByWs = new Map<string, string[]>();
  const primaryBuckets = new Map<string, Session[]>();
  const sideBuckets = new Map<string, Session[]>();

  for (const ses of Object.values(sessionsById)) {
    const wsList = allByWs.get(ses.workspaceId) ?? [];
    wsList.push(ses.id);
    allByWs.set(ses.workspaceId, wsList);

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

  const sessionIdsByWorkspace: Record<string, string[]> = {};
  for (const [wsId, list] of allByWs) {
    sessionIdsByWorkspace[wsId] = list;
  }

  const primarySessionIdsByWorkspace: Record<string, string[]> = {};
  for (const [wsId, list] of primaryBuckets) {
    primarySessionIdsByWorkspace[wsId] = list.sort(sortPrimaryTabs).map((s) => s.id);
  }

  const sideSessionIdsByParent: Record<string, string[]> = {};
  for (const [parentId, list] of sideBuckets) {
    sideSessionIdsByParent[parentId] = list.sort(sortSideSessions).map((s) => s.id);
  }

  return { sessionIdsByWorkspace, primarySessionIdsByWorkspace, sideSessionIdsByParent };
}

export function upsertSessionsIntoState(
  state: NormalizedEntitiesState,
  sessions: readonly Session[],
): NormalizedEntitiesState {
  if (sessions.length === 0) return state;

  const nextSessionsById = { ...state.sessionsById };
  const touchedAllWorkspaces = new Set<string>();
  const touchedWorkspaces = new Set<string>();
  const touchedParents = new Set<string>();

  for (const ses of sessions) {
    const prev = nextSessionsById[ses.id];
    nextSessionsById[ses.id] = ses;
    if (!prev || prev.workspaceId !== ses.workspaceId) {
      touchedAllWorkspaces.add(ses.workspaceId);
      if (prev && prev.workspaceId !== ses.workspaceId) {
        touchedAllWorkspaces.add(prev.workspaceId);
      }
    }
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

  let nextAllByWs = state.sessionIdsByWorkspace;
  if (touchedAllWorkspaces.size > 0) {
    nextAllByWs = { ...state.sessionIdsByWorkspace };
    for (const wsId of touchedAllWorkspaces) {
      const list = Object.values(nextSessionsById)
        .filter((s) => s.workspaceId === wsId)
        .map((s) => s.id);
      if (list.length > 0) {
        nextAllByWs[wsId] = list;
      } else {
        delete nextAllByWs[wsId];
      }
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
    sessionIdsByWorkspace: nextAllByWs,
    primarySessionIdsByWorkspace: nextPrimaryByWs,
    sideSessionIdsByParent: nextSideByParent,
  };
}
