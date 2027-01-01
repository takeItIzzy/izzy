import type { BootstrapResponse } from '@izzy/shared';
import type { NormalizedEntitiesState } from './entitiesSlice';
import {
  resolveActiveMainSessionId,
  resolveActiveSideSessionId,
  type WorkbenchState,
} from './storeTypes';

function pickRecord<T>(
  rec: Readonly<Record<string, T>>,
  keys: Iterable<string>,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const k of keys) {
    if (k in rec) out[k] = rec[k]!;
  }
  return out;
}

export function reconcileCachesOnResync(
  prev: WorkbenchState,
  nextBase: NormalizedEntitiesState,
  boot: BootstrapResponse,
  validActive: string | null,
): Partial<WorkbenchState> {
  const mainId = validActive
    ? resolveActiveMainSessionId({
        workspaceId: validActive,
        workspacesById: nextBase.workspacesById,
        sessionsById: nextBase.sessionsById,
        primarySessionIdsByWorkspace: nextBase.primarySessionIdsByWorkspace,
        activeSessionIdByWorkspace: prev.activeSessionIdByWorkspace,
        workflowTabGroupByWorkspace: prev.workflowTabGroupByWorkspace,
      })
    : null;
  const sideId =
    mainId && prev.sideChatOpenBySession[mainId]
      ? resolveActiveSideSessionId({
          parentSessionId: mainId,
          sessionsById: nextBase.sessionsById,
          sideSessionIdsByParent: nextBase.sideSessionIdsByParent,
          activeSideSessionByParent: prev.activeSideSessionByParent,
        })
      : null;

  const keepSessions = new Set<string>([mainId, sideId].filter((id): id is string => Boolean(id)));
  for (const sid of Object.keys(prev.turnsBySession)) {
    if (keepSessions.has(sid)) continue;
    const prevSes = prev.sessionsById[sid];
    const nextSes = nextBase.sessionsById[sid];
    if (
      prevSes &&
      nextSes &&
      prevSes.updatedAt === nextSes.updatedAt &&
      prevSes.turnCount === nextSes.turnCount &&
      prevSes.status !== 'running' &&
      nextSes.status !== 'running' &&
      !prev.staleTurnsBySession[sid]
    ) {
      keepSessions.add(sid);
    }
  }

  const keepTurns = pickRecord(prev.turnsBySession, keepSessions);
  const keepTurnIds = new Set(Object.values(keepTurns).flatMap((l) => l.map((t) => t.id)));
  const hasBootArtifacts = boot.artifacts !== undefined;
  const keepArtIds =
    (validActive &&
      (hasBootArtifacts
        ? nextBase.artifactIdsByWorkspace[validActive]
        : prev.artifactIdsByWorkspace[validActive])) ||
    undefined;
  const contentSource = hasBootArtifacts ? nextBase.artifactContentById : prev.artifactContentById;
  const contentOrderSource = hasBootArtifacts
    ? nextBase.artifactContentOrder
    : prev.artifactContentOrder;
  const keepArtIdSet = new Set(keepArtIds ?? []);
  const keepContent: Record<string, string> = {};
  for (const [k, v] of Object.entries(contentSource)) {
    const colonIdx = k.indexOf(':');
    const baseId = colonIdx === -1 ? k : k.slice(0, colonIdx);
    if (keepArtIdSet.has(baseId)) {
      keepContent[k] = v;
    }
  }

  const keepAnnBySession = pickRecord(prev.annotationIdsBySession, keepSessions);
  const keepAnnIds = Object.values(keepAnnBySession).flat();

  return {
    turnsBySession: keepTurns,
    hasMoreTurnsBySession: pickRecord(prev.hasMoreTurnsBySession, keepSessions),
    staleTurnsBySession: pickRecord(prev.staleTurnsBySession, keepSessions),
    turnLruOrder: prev.turnLruOrder.filter((sid) => keepSessions.has(sid)),
    ...(hasBootArtifacts
      ? {}
      : {
          artifactsById: pickRecord(prev.artifactsById, keepArtIds ?? []),
          artifactIdsByWorkspace: validActive && keepArtIds ? { [validActive]: keepArtIds } : {},
        }),
    artifactContentById: keepContent,
    artifactContentOrder: contentOrderSource.filter((id) => id in keepContent),
    turnArtifactVersionsByTurn: pickRecord(prev.turnArtifactVersionsByTurn, keepTurnIds),
    annotationsById: pickRecord(prev.annotationsById, keepAnnIds),
    annotationIdsBySession: keepAnnBySession,
    annotationsByTurn: pickRecord(prev.annotationsByTurn, keepTurnIds),
  };
}
