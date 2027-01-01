import type { StoreApi } from 'zustand';
import { daemonClient, isAbortError } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  hasCompleteTurnsCache,
  reduceHydrateTurnItems,
  reduceTurnsPage,
  upsertWorkspaceArtifacts,
} from './entitiesSlice';
import {
  resolveActiveMainSessionId,
  resolveActiveSideSessionId,
  type WorkbenchState,
} from './storeTypes';

export const DEFAULT_TURNS_PAGE_LIMIT = 20;

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

interface InFlightTurnsRequest {
  readonly promise: Promise<void>;
  readonly controller: AbortController;
}

export function createSessionHydration(deps: {
  readonly set: StoreSet;
  readonly get: StoreGet;
  readonly getPinnedSessionIds: () => string[];
  readonly syncSubscribedSessions: () => void;
}) {
  const { set, get, getPinnedSessionIds, syncSubscribedSessions } = deps;
  const inFlightBySession = new Map<string, InFlightTurnsRequest>();
  const inFlightTurnItems = new Map<string, Promise<boolean>>();
  const hydratedArtifactBindingsByWorkspace = new Set<string>();

  const fetchSessionTurns = (sessionId: string, force = false): Promise<void> => {
    const state = get();
    const session = state.sessionsById[sessionId];
    const cachedTurns = state.turnsBySession[sessionId];
    const latestCachedSeq = cachedTurns?.at(-1)?.seq ?? 0;
    const isStale = Boolean(state.staleTurnsBySession[sessionId]);
    const hasTurns =
      !force &&
      !isStale &&
      hasCompleteTurnsCache(state, sessionId) &&
      (!session || session.turnCount === 0 || latestCachedSeq >= session.turnCount);
    if (hasTurns) return Promise.resolve();

    const existing = inFlightBySession.get(sessionId);
    if (!force && existing) {
      return existing.promise;
    }
    if (force && existing) {
      existing.controller.abort();
    }

    const controller = new AbortController();

    set((s) => {
      const nextErrors =
        sessionId in s.turnLoadErrorBySession
          ? (() => {
              const copy = { ...s.turnLoadErrorBySession };
              delete copy[sessionId];
              return copy;
            })()
          : s.turnLoadErrorBySession;
      return {
        loadingTurnsBySession: { ...s.loadingTurnsBySession, [sessionId]: true as const },
        turnLoadErrorBySession: nextErrors,
      };
    });

    const req = daemonClient
      .listTurns(sessionId, undefined, DEFAULT_TURNS_PAGE_LIMIT, {
        mode: 'summary',
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted) return;
        set((s) =>
          reduceTurnsPage(s, sessionId, res.turns, res.hasMore, false, getPinnedSessionIds()),
        );
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        const message =
          err instanceof Error && err.message.trim() ? err.message : '加载历史消息失败';
        set((s) => ({
          turnLoadErrorBySession: { ...s.turnLoadErrorBySession, [sessionId]: message },
        }));
        notifyToast('error', '加载历史消息失败');
      })
      .finally(() => {
        if (inFlightBySession.get(sessionId)?.promise === req) {
          inFlightBySession.delete(sessionId);
          set((s) => {
            if (!(sessionId in s.loadingTurnsBySession)) return s;
            const nextLoading = { ...s.loadingTurnsBySession };
            delete nextLoading[sessionId];
            return { loadingTurnsBySession: nextLoading };
          });
        }
      });

    inFlightBySession.set(sessionId, { promise: req, controller });
    return req;
  };

  const hydrateTurnItems = (sessionId: string, turnId: string): Promise<boolean> => {
    const turn = get().turnsBySession[sessionId]?.find((t) => t.id === turnId);
    if (!turn || !turn.collapsedTrace) {
      return Promise.resolve(true);
    }

    const existing = inFlightTurnItems.get(turnId);
    if (existing) return existing;

    const req = daemonClient
      .getTurnItems(turnId)
      .then((res) => {
        set((s) => reduceHydrateTurnItems(s, sessionId, turnId, res.items));
        return true;
      })
      .catch(() => {
        notifyToast('error', '加载历史消息失败');
        return false;
      })
      .finally(() => {
        if (inFlightTurnItems.get(turnId) === req) {
          inFlightTurnItems.delete(turnId);
        }
      });

    inFlightTurnItems.set(turnId, req);
    return req;
  };

  const hydrateSession = async (sessionId: string, force = false): Promise<void> => {
    const state = get();
    const hasAnnotations = !force && state.annotationIdsBySession[sessionId] !== undefined;
    await Promise.all([
      fetchSessionTurns(sessionId, force),
      hasAnnotations ? Promise.resolve() : get().hydrateSessionAnnotations(sessionId),
    ]);
  };

  const hydrateSideTurns = (sessionId: string, force = false): Promise<void> =>
    fetchSessionTurns(sessionId, force);

  const hydrateWorkspace = async (workspaceId: string, force = false): Promise<void> => {
    const ws = get().workspacesById[workspaceId];
    if (!ws) return;

    syncSubscribedSessions();

    const state = get();
    const activeMainId = resolveActiveMainSessionId({
      workspaceId,
      workspacesById: state.workspacesById,
      sessionsById: state.sessionsById,
      primarySessionIdsByWorkspace: state.primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace: state.activeSessionIdByWorkspace,
      workflowTabGroupByWorkspace: state.workflowTabGroupByWorkspace,
    });
    const cachedArtIds = state.artifactIdsByWorkspace[workspaceId];
    const hasKnownEmptyArtifacts = cachedArtIds !== undefined && cachedArtIds.length === 0;
    const hasArtifacts =
      !force &&
      cachedArtIds !== undefined &&
      (hydratedArtifactBindingsByWorkspace.has(workspaceId) || hasKnownEmptyArtifacts);
    const isSideOpen = Boolean(activeMainId && state.sideChatOpenBySession[activeMainId]);
    const sideId =
      activeMainId && isSideOpen
        ? resolveActiveSideSessionId({
            parentSessionId: activeMainId,
            sessionsById: state.sessionsById,
            sideSessionIdsByParent: state.sideSessionIdsByParent,
            activeSideSessionByParent: state.activeSideSessionByParent,
          })
        : null;

    await Promise.all([
      activeMainId ? hydrateSession(activeMainId, force) : Promise.resolve(),
      hasArtifacts
        ? Promise.resolve()
        : daemonClient
            .listArtifacts(workspaceId)
            .then((res) => {
              hydratedArtifactBindingsByWorkspace.add(workspaceId);
              set((s) => {
                const updated = upsertWorkspaceArtifacts(
                  s,
                  workspaceId,
                  res.artifacts,
                  res.turnBindings,
                );
                const currentArtId = s.activeArtifactIdByWorkspace[workspaceId] ?? null;
                const belongs =
                  currentArtId !== null && res.artifacts.some((a) => a.id === currentArtId);
                return {
                  ...updated,
                  activeArtifactIdByWorkspace: {
                    ...s.activeArtifactIdByWorkspace,
                    [workspaceId]: belongs ? currentArtId : null,
                  },
                };
              });
            })
            .catch(() => {}),
      sideId ? fetchSessionTurns(sideId, force) : Promise.resolve(),
    ]);
  };

  return {
    hydrateSession,
    hydrateSideTurns,
    hydrateTurnItems,
    hydrateWorkspace,
  };
}
