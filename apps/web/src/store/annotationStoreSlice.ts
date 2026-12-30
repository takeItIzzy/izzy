import type { Annotation, TextQuoteAnchor } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import type { AnchorRectSnapshot, JumpAnchorRequest, WorkbenchState } from './storeTypes';

export interface NormalizedAnnotationState {
  annotationsById: Record<string, Annotation>;
  annotationIdsBySession: Record<string, string[]>;
  annotationsByTurn: Record<string, Annotation[]>;
}

export const INITIAL_ANNOTATION_STATE: NormalizedAnnotationState = {
  annotationsById: {},
  annotationIdsBySession: {},
  annotationsByTurn: {},
};

function sortByCreatedAt(a: Annotation, b: Annotation): number {
  return a.createdAt - b.createdAt;
}

export function reduceSessionAnnotations<T extends NormalizedAnnotationState>(
  state: T,
  sessionId: string,
  annotations: readonly Annotation[],
): T {
  const prevIds = state.annotationIdsBySession[sessionId] ?? [];
  const nextById = { ...state.annotationsById };
  const affectedTurnIds = new Set<string>();

  for (const id of prevIds) {
    const existing = nextById[id];
    if (existing) {
      affectedTurnIds.add(existing.anchor.turnId);
      delete nextById[id];
    }
  }

  const ordered = [...annotations].sort(sortByCreatedAt);
  const nextSessionIds: string[] = [];
  const byTurnBucket = new Map<string, Annotation[]>();
  for (const ann of ordered) {
    nextById[ann.id] = ann;
    nextSessionIds.push(ann.id);
    affectedTurnIds.add(ann.anchor.turnId);
    const bucket = byTurnBucket.get(ann.anchor.turnId) ?? [];
    bucket.push(ann);
    byTurnBucket.set(ann.anchor.turnId, bucket);
  }

  const nextByTurn = { ...state.annotationsByTurn };
  for (const turnId of affectedTurnIds) {
    const list = byTurnBucket.get(turnId);
    if (list && list.length > 0) {
      nextByTurn[turnId] = list;
    } else {
      delete nextByTurn[turnId];
    }
  }

  return {
    ...state,
    annotationsById: nextById,
    annotationIdsBySession: {
      ...state.annotationIdsBySession,
      [sessionId]: nextSessionIds,
    },
    annotationsByTurn: nextByTurn,
  };
}

export function reduceUpsertAnnotations<T extends NormalizedAnnotationState>(
  state: T,
  incoming: readonly Annotation[],
): T {
  if (incoming.length === 0) return state;

  const nextById = { ...state.annotationsById };
  const affectedSessions = new Map<string, Set<string>>();
  const affectedTurns = new Set<string>();

  for (const ann of incoming) {
    const prev = nextById[ann.id];
    if (prev) affectedTurns.add(prev.anchor.turnId);
    nextById[ann.id] = ann;
    affectedTurns.add(ann.anchor.turnId);
    const set = affectedSessions.get(ann.sessionId) ?? new Set<string>();
    set.add(ann.id);
    affectedSessions.set(ann.sessionId, set);
  }

  const nextSessionIdsMap = { ...state.annotationIdsBySession };
  for (const [sessionId, addedIds] of affectedSessions) {
    const existing = nextSessionIdsMap[sessionId] ?? [];
    const mergedSet = new Set([...existing, ...addedIds]);
    nextSessionIdsMap[sessionId] = [...mergedSet].sort((idA, idB) => {
      const a = nextById[idA];
      const b = nextById[idB];
      return (a?.createdAt ?? 0) - (b?.createdAt ?? 0);
    });
  }

  const nextByTurn = { ...state.annotationsByTurn };
  for (const turnId of affectedTurns) {
    const matching = Object.values(nextById)
      .filter((a) => a.anchor.turnId === turnId)
      .sort(sortByCreatedAt);
    if (matching.length > 0) {
      nextByTurn[turnId] = matching;
    } else {
      delete nextByTurn[turnId];
    }
  }

  return {
    ...state,
    annotationsById: nextById,
    annotationIdsBySession: nextSessionIdsMap,
    annotationsByTurn: nextByTurn,
  };
}

export function reduceDeleteAnnotations<T extends NormalizedAnnotationState>(
  state: T,
  sessionId: string,
  annotationIds: readonly string[],
): T {
  if (annotationIds.length === 0) return state;
  const deleteSet = new Set(annotationIds);
  const nextById = { ...state.annotationsById };
  const affectedTurns = new Set<string>();

  for (const id of deleteSet) {
    const existing = nextById[id];
    if (existing) {
      affectedTurns.add(existing.anchor.turnId);
      delete nextById[id];
    }
  }

  if (affectedTurns.size === 0) {
    const existingList = state.annotationIdsBySession[sessionId];
    if (!existingList || !existingList.some((id) => deleteSet.has(id))) {
      return state;
    }
  }

  const prevSessionIds = state.annotationIdsBySession[sessionId] ?? [];
  const nextSessionIds = prevSessionIds.filter((id) => !deleteSet.has(id));

  const nextByTurn = { ...state.annotationsByTurn };
  for (const turnId of affectedTurns) {
    const remaining = (state.annotationsByTurn[turnId] ?? []).filter((a) => !deleteSet.has(a.id));
    if (remaining.length > 0) {
      nextByTurn[turnId] = remaining;
    } else {
      delete nextByTurn[turnId];
    }
  }

  return {
    ...state,
    annotationsById: nextById,
    annotationIdsBySession: {
      ...state.annotationIdsBySession,
      [sessionId]: nextSessionIds,
    },
    annotationsByTurn: nextByTurn,
  };
}

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

let jumpNonceSeq = 1;

export function createAnnotationStoreActions(
  set: StoreSet,
  get: StoreGet,
): Pick<
  WorkbenchState,
  | 'hydrateSessionAnnotations'
  | 'createAnnotation'
  | 'updateAnnotationComment'
  | 'deleteAnnotation'
  | 'clearPendingAnnotations'
  | 'openAnnotationPopover'
  | 'closeAnnotationPopover'
  | 'requestJumpToAnchor'
  | 'clearJumpRequest'
> {
  return {
    hydrateSessionAnnotations: async (sessionId) => {
      try {
        const res = await daemonClient.listAnnotations(sessionId);
        set((s) => reduceSessionAnnotations(s, sessionId, res.annotations));
      } catch {
        // Non-fatal hydration failure; avoid noisy banner on switch
      }
    },

    createAnnotation: async (
      sessionId: string,
      anchor: TextQuoteAnchor,
      rect: AnchorRectSnapshot,
    ): Promise<Annotation | null> => {
      try {
        const res = await daemonClient.createAnnotation(sessionId, { anchor, comment: '' });
        set((s) => ({
          ...reduceUpsertAnnotations(s, [res.annotation]),
          activeAnnotationPopover: { annotationId: res.annotation.id, rect },
        }));
        return res.annotation;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '添加批注失败');
        return null;
      }
    },

    updateAnnotationComment: async (annotationId, comment) => {
      try {
        const res = await daemonClient.patchAnnotation(annotationId, { comment });
        set((s) => reduceUpsertAnnotations(s, [res.annotation]));
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '更新批注失败');
        return false;
      }
    },

    deleteAnnotation: async (annotationId) => {
      const existing = get().annotationsById[annotationId];
      if (!existing) return false;
      try {
        await daemonClient.deleteAnnotation(annotationId);
        set((s) => {
          const reduced = reduceDeleteAnnotations(s, existing.sessionId, [annotationId]);
          return {
            ...reduced,
            activeAnnotationPopover:
              s.activeAnnotationPopover?.annotationId === annotationId
                ? null
                : s.activeAnnotationPopover,
          };
        });
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '删除批注失败');
        return false;
      }
    },

    clearPendingAnnotations: async (sessionId) => {
      try {
        const res = await daemonClient.clearPendingAnnotations(sessionId);
        if (res.deletedIds.length === 0) return;
        const deletedSet = new Set(res.deletedIds);
        set((s) => {
          const reduced = reduceDeleteAnnotations(s, sessionId, res.deletedIds);
          return {
            ...reduced,
            activeAnnotationPopover:
              s.activeAnnotationPopover && deletedSet.has(s.activeAnnotationPopover.annotationId)
                ? null
                : s.activeAnnotationPopover,
          };
        });
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '删除批注失败');
      }
    },

    openAnnotationPopover: (annotationId, rect) => {
      set({ activeAnnotationPopover: { annotationId, rect } });
    },

    closeAnnotationPopover: () => {
      set({ activeAnnotationPopover: null });
    },

    requestJumpToAnchor: (target: Omit<JumpAnchorRequest, 'nonce'>) => {
      set({ jumpRequest: { ...target, nonce: jumpNonceSeq++ } });
    },

    clearJumpRequest: () => {
      set({ jumpRequest: null });
    },
  };
}
