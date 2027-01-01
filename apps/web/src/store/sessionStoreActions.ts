import type { DirtyLruConflictDetails } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { mergeSendTurnResult, reduceArtifactContent, reduceTurnsPage } from './entitiesSlice';
import { DEFAULT_TURNS_PAGE_LIMIT } from './sessionHydration';
import { saveModelPreference, type ModelPreference, type WorkbenchState } from './storeTypes';
import { findPreviewRootRunId } from './workflowUxActions';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createSessionStoreActions(
  set: StoreSet,
  get: StoreGet,
  onGetPinnedSessionIds: () => readonly string[],
): Pick<
  WorkbenchState,
  | 'setSessionModel'
  | 'loadMoreTurns'
  | 'sendDraftMessage'
  | 'sendMessage'
  | 'resumeSession'
  | 'enqueueMessage'
  | 'replaceSessionQueue'
  | 'removeQueuedMessage'
  | 'directSendQueuedMessage'
  | 'resumeSessionQueue'
  | 'stopGeneration'
  | 'ensureArtifactContent'
> {
  const inFlightLoadMoreBySession = new Map<string, Promise<boolean>>();

  return {
    setSessionModel: async (sessionId, provider, modelId, thinkingLevel) => {
      try {
        const { session } = await daemonClient.updateSessionModel(sessionId, {
          provider,
          modelId,
          thinkingLevel,
        });
        const pref: ModelPreference = {
          provider: session.provider,
          modelId: session.modelId,
          thinkingLevel: session.thinkingLevel,
        };
        saveModelPreference(pref);
        set((s) => ({
          lastSelectedModel: pref,
          sessionsById: { ...s.sessionsById, [session.id]: session },
        }));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '切换模型失败');
      }
    },

    loadMoreTurns: (sessionId) => {
      const existingReq = inFlightLoadMoreBySession.get(sessionId);
      if (existingReq) return existingReq;

      const state = get();
      const existing = state.turnsBySession[sessionId] ?? [];
      const oldestSeq = existing[0]?.seq;
      if (oldestSeq === undefined || oldestSeq <= 1) {
        return Promise.resolve(true);
      }

      const req = daemonClient
        .listTurns(sessionId, oldestSeq, DEFAULT_TURNS_PAGE_LIMIT, {
          mode: 'summary',
        })
        .then((res) => {
          set((s) =>
            reduceTurnsPage(s, sessionId, res.turns, res.hasMore, true, onGetPinnedSessionIds()),
          );
          return true;
        })
        .catch((err) => {
          notifyToast('error', err instanceof Error ? err.message : '加载历史消息失败');
          return false;
        })
        .finally(() => {
          if (inFlightLoadMoreBySession.get(sessionId) === req) {
            inFlightLoadMoreBySession.delete(sessionId);
          }
        });

      inFlightLoadMoreBySession.set(sessionId, req);
      return req;
    },

    sendDraftMessage: async (text, files) => {
      return get().startDraftWorkspaceCreation(text, files);
    },

    sendMessage: async (
      sessionId,
      text,
      attachmentIds = [],
      forceEvictWorkspaceId,
      annotationIds = [],
      webAnnotations = [],
    ) => {
      try {
        const session = get().sessionsById[sessionId];
        const workspaceId = session?.workspaceId;
        const shareCommentIds = workspaceId
          ? [...(get().stagedShareCommentIdsByWorkspace[workspaceId] ?? [])]
          : [];
        const res = await daemonClient.sendTurn(sessionId, {
          text,
          attachmentIds: [...attachmentIds],
          ...(annotationIds.length > 0 ? { annotationIds: [...annotationIds] } : {}),
          ...(webAnnotations.length > 0 ? { webAnnotations: [...webAnnotations] } : {}),
          ...(shareCommentIds.length > 0 ? { shareCommentIds } : {}),
          ...(forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {}),
        });
        if (workspaceId && shareCommentIds.length > 0) {
          get().clearStagedShareComments(workspaceId);
        }

        let shouldBackfill = false;
        set((s) => {
          shouldBackfill = s.turnsBySession[sessionId] === undefined && res.turn.seq > 1;
          return {
            ...mergeSendTurnResult(s, sessionId, res, onGetPinnedSessionIds()),
            pendingDirtyLru: null,
          };
        });
        if (shouldBackfill) {
          void get().loadMoreTurns(sessionId);
        }
        if (workspaceId) {
          const previewRootId = findPreviewRootRunId(get(), workspaceId, sessionId);
          if (previewRootId) void get().pinWorkflowNodeTab(workspaceId, previewRootId, sessionId);
        }
        return true;
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: {
                kind: 'send',
                sessionId,
                text,
                attachmentIds,
                annotationIds,
                ...(webAnnotations.length > 0 ? { webAnnotations } : {}),
              },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return false;
        }
        notifyToast('error', err instanceof Error ? err.message : '发送消息失败');
        return false;
      }
    },

    resumeSession: async (sessionId, text) => {
      try {
        const res = await daemonClient.resumeSession(sessionId, text ? { text } : {});
        let shouldBackfill = false;
        set((s) => {
          shouldBackfill = s.turnsBySession[sessionId] === undefined && res.turn.seq > 1;
          return {
            ...mergeSendTurnResult(s, sessionId, res, onGetPinnedSessionIds()),
            pendingDirtyLru: null,
          };
        });
        if (shouldBackfill) {
          void get().loadMoreTurns(sessionId);
        }
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '继续执行失败');
        return false;
      }
    },

    stopGeneration: async (sessionId) => {
      try {
        await daemonClient.interruptTurn(sessionId);
        notifyToast('warning', '已发送中断请求');
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '中断失败');
      }
    },

    enqueueMessage: async (
      sessionId,
      text,
      attachmentIds = [],
      annotationIds = [],
      webAnnotations = [],
    ) => {
      try {
        const session = get().sessionsById[sessionId];
        const workspaceId = session?.workspaceId;
        const shareCommentIds = workspaceId
          ? [...(get().stagedShareCommentIdsByWorkspace[workspaceId] ?? [])]
          : [];
        const res = await daemonClient.enqueueMessage(sessionId, {
          text,
          attachmentIds: [...attachmentIds],
          ...(annotationIds.length > 0 ? { annotationIds: [...annotationIds] } : {}),
          ...(webAnnotations.length > 0 ? { webAnnotations: [...webAnnotations] } : {}),
          ...(shareCommentIds.length > 0 ? { shareCommentIds } : {}),
        });
        if (workspaceId && shareCommentIds.length > 0) {
          get().clearStagedShareComments(workspaceId);
        }
        set((s) => ({
          queuesBySession: {
            ...s.queuesBySession,
            [sessionId]: { batches: res.batches, paused: res.paused },
          },
        }));
        if (workspaceId) {
          const previewRootId = findPreviewRootRunId(get(), workspaceId, sessionId);
          if (previewRootId) void get().pinWorkflowNodeTab(workspaceId, previewRootId, sessionId);
        }
        return res.batches.length > 0 ? 'queued' : 'dispatched';
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '加入排队失败');
        return 'failed';
      }
    },

    replaceSessionQueue: async (sessionId, batches, paused) => {
      const prev = get().queuesBySession[sessionId];
      const optimisticPaused = paused ?? (batches.length === 0 ? false : (prev?.paused ?? false));
      set((s) => ({
        queuesBySession: {
          ...s.queuesBySession,
          [sessionId]: { batches: [...batches], paused: optimisticPaused },
        },
      }));
      try {
        const res = await daemonClient.replaceQueue(sessionId, {
          batches: batches.map((b) => ({
            id: b.id,
            messages: b.messages.map((m) => ({
              id: m.id,
              text: m.text,
              attachmentIds: m.attachments.map((a) => a.id),
              ...(m.annotations?.length
                ? { annotationIds: m.annotations.map((a) => a.annotationId) }
                : {}),
              ...(m.webAnnotations?.length ? { webAnnotations: [...m.webAnnotations] } : {}),
              ...(m.originSessionId ? { originSessionId: m.originSessionId } : {}),
              ...(m.origin ? { origin: m.origin } : {}),
              createdAt: m.createdAt,
            })),
          })),
          ...(paused !== undefined ? { paused } : {}),
        });
        set((s) => ({
          queuesBySession: {
            ...s.queuesBySession,
            [sessionId]: { batches: res.batches, paused: res.paused },
          },
        }));
        return true;
      } catch (err) {
        set((s) => {
          if (!prev) {
            const nextQueues = { ...s.queuesBySession };
            delete nextQueues[sessionId];
            return { queuesBySession: nextQueues };
          }
          return {
            queuesBySession: {
              ...s.queuesBySession,
              [sessionId]: prev,
            },
          };
        });
        notifyToast('error', err instanceof Error ? err.message : '更新排队顺序失败');
        return false;
      }
    },

    removeQueuedMessage: async (sessionId, messageId) => {
      const prev = get().queuesBySession[sessionId];
      if (!prev) return false;
      const nextBatches = prev.batches
        .map((b) => ({
          ...b,
          messages: b.messages.filter((m) => m.id !== messageId),
        }))
        .filter((b) => b.messages.length > 0);
      return get().replaceSessionQueue(
        sessionId,
        nextBatches,
        nextBatches.length === 0 ? false : prev.paused,
      );
    },

    directSendQueuedMessage: async (sessionId, messageId, forceEvictWorkspaceId) => {
      try {
        const res = await daemonClient.directSendQueuedMessage(sessionId, {
          messageId,
          ...(forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {}),
        });
        let shouldBackfill = false;
        set((s) => {
          shouldBackfill = s.turnsBySession[sessionId] === undefined && res.turn.seq > 1;
          return {
            ...mergeSendTurnResult(s, sessionId, res, onGetPinnedSessionIds()),
            pendingDirtyLru: null,
          };
        });
        if (shouldBackfill) {
          void get().loadMoreTurns(sessionId);
        }
        return true;
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: { kind: 'direct-send-queued', sessionId, messageId },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return false;
        }
        notifyToast('error', err instanceof Error ? err.message : '立即发送失败');
        return false;
      }
    },

    resumeSessionQueue: async (sessionId) => {
      try {
        const res = await daemonClient.resumeQueue(sessionId);
        set((s) => ({
          queuesBySession: {
            ...s.queuesBySession,
            [sessionId]: { batches: res.batches, paused: res.paused },
          },
        }));
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '继续排队发送失败');
        return false;
      }
    },

    ensureArtifactContent: async (artifactId, versionId) => {
      const state = get();
      const cacheKey = versionId ? `${artifactId}:${versionId}` : artifactId;
      if (state.artifactContentById[cacheKey] !== undefined) return;
      const meta = state.artifactsById[artifactId];
      if (!meta || (meta.kind !== 'markdown' && meta.kind !== 'html')) return;

      try {
        const res = await daemonClient.getArtifactContent(artifactId, versionId);
        set((s) => reduceArtifactContent(s, cacheKey, res.content));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '加载产物内容失败');
      }
    },
  };
}
