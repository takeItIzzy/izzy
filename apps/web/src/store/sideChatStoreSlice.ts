import type { DirtyLruConflictDetails, QuoteReference } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { hasCompleteTurnsCache, mergeSendTurnResult, reduceTurnsPage } from './entitiesSlice';
import { DEFAULT_TURNS_PAGE_LIMIT } from './sessionHydration';
import {
  isPersistedWorkspaceRightDrawerMode,
  updateRightDrawerPrefsForMainCollapsed,
  updateWorkspaceRightDrawerPref,
} from './rightDrawerPreferences';
import {
  canCoexistOuterAndSideChat,
  clampSideChatWidth,
  saveSideChatWidth,
} from './sideChatLayout';
import {
  resolveActiveSideSessionId,
  saveModelPreference,
  type ModelPreference,
  type WorkbenchState,
} from './storeTypes';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function draftSideComposerKey(parentSessionId: string): string {
  return `__draft_side__:${parentSessionId}`;
}

export function resolveSideComposerKey(
  parentSessionId: string,
  sideSessionId: string | null | undefined,
): string {
  return sideSessionId || draftSideComposerKey(parentSessionId);
}

function clearComposerTextKey(
  texts: Record<string, string>,
  composerKey: string,
): Record<string, string> {
  if (!(composerKey in texts)) return texts;
  const next = { ...texts };
  delete next[composerKey];
  return next;
}

export function createSideChatStoreActions(
  set: StoreSet,
  get: StoreGet,
  onSyncSessions: () => void,
  onGetPinnedSessionIds: () => readonly string[],
  onHydrateSideTurns?: (sessionId: string) => Promise<void>,
): Pick<
  WorkbenchState,
  | 'toggleTabSideChat'
  | 'setTabSideChatOpen'
  | 'setSideChatWidth'
  | 'selectSideSession'
  | 'appendSideQuote'
  | 'removeSideQuote'
  | 'clearSideQuotes'
  | 'setSideDraftModel'
  | 'sendSideMessage'
> {
  const hydrateSideTurnsIfNeeded = async (sessionId: string | null) => {
    if (!sessionId) return;
    if (onHydrateSideTurns) {
      await onHydrateSideTurns(sessionId);
      return;
    }
    if (hasCompleteTurnsCache(get(), sessionId)) return;
    try {
      const res = await daemonClient.listTurns(sessionId, undefined, DEFAULT_TURNS_PAGE_LIMIT, {
        mode: 'summary',
      });
      set((s) =>
        reduceTurnsPage(s, sessionId, res.turns, res.hasMore, false, onGetPinnedSessionIds()),
      );
    } catch {
      // Non-fatal hydration miss
    }
  };

  const openPanelForParent = async (parentSessionId: string) => {
    const state = get();
    const activeSideId = resolveActiveSideSessionId({
      parentSessionId,
      sessionsById: state.sessionsById,
      sideSessionIdsByParent: state.sideSessionIdsByParent,
      activeSideSessionByParent: state.activeSideSessionByParent,
    });
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const shouldCollapseOuter =
      state.rightDrawerMode !== 'closed' &&
      !canCoexistOuterAndSideChat({
        viewportWidth,
        sidebarOpen: state.sidebarOpen,
        rightDrawerWidth: state.rightDrawerWidth,
        sideChatWidth: state.sideChatWidth,
      });

    set((s) => {
      if (shouldCollapseOuter) {
        return {
          sideChatOpenBySession: { ...s.sideChatOpenBySession, [parentSessionId]: true },
          mainPaneCollapsed: false,
          rightDrawerMode: 'closed' as const,
          ...(isPersistedWorkspaceRightDrawerMode(s.rightDrawerMode) &&
          s.mainView === 'workspace' &&
          s.activeWorkspaceId !== null
            ? {
                rightDrawerPrefs: updateWorkspaceRightDrawerPref(
                  s.rightDrawerPrefs,
                  s.activeWorkspaceId,
                  { mode: 'closed' },
                ),
              }
            : {}),
        };
      }
      const nextPrefs = updateRightDrawerPrefsForMainCollapsed(s, false);
      return {
        sideChatOpenBySession: { ...s.sideChatOpenBySession, [parentSessionId]: true },
        mainPaneCollapsed: false,
        ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
      };
    });
    onSyncSessions();
    await hydrateSideTurnsIfNeeded(activeSideId);
  };

  return {
    toggleTabSideChat: async (parentSessionId) => {
      const isOpen = Boolean(get().sideChatOpenBySession[parentSessionId]);
      await get().setTabSideChatOpen(parentSessionId, !isOpen);
    },

    setTabSideChatOpen: async (parentSessionId, open) => {
      if (!open) {
        set((s) => ({
          sideChatOpenBySession: { ...s.sideChatOpenBySession, [parentSessionId]: false },
        }));
        onSyncSessions();
        return;
      }
      await openPanelForParent(parentSessionId);
    },

    setSideChatWidth: (width) => {
      const clamped = clampSideChatWidth(width);
      saveSideChatWidth(clamped);
      set({ sideChatWidth: clamped });
    },

    selectSideSession: async (parentSessionId, sessionId) => {
      set((s) => ({
        activeSideSessionByParent: {
          ...s.activeSideSessionByParent,
          [parentSessionId]: sessionId,
        },
      }));
      onSyncSessions();
      await hydrateSideTurnsIfNeeded(sessionId);
    },

    appendSideQuote: async (parentSessionId, quote) => {
      const state = get();
      const activeSideId = resolveActiveSideSessionId({
        parentSessionId,
        sessionsById: state.sessionsById,
        sideSessionIdsByParent: state.sideSessionIdsByParent,
        activeSideSessionByParent: state.activeSideSessionByParent,
      });
      set((s) => {
        const existing = s.sideDraftQuotesByParent[parentSessionId] ?? [];
        const duplicate = existing.some(
          (q) => q.turnId === quote.turnId && q.itemId === quote.itemId && q.quote === quote.quote,
        );
        const nextQuotes: QuoteReference[] = duplicate ? existing : [...existing, quote];
        return {
          sideDraftQuotesByParent: {
            ...s.sideDraftQuotesByParent,
            [parentSessionId]: nextQuotes,
          },
        };
      });
      await openPanelForParent(parentSessionId);
      await hydrateSideTurnsIfNeeded(activeSideId);
    },

    removeSideQuote: (parentSessionId, quoteId) => {
      set((s) => {
        const existing = s.sideDraftQuotesByParent[parentSessionId] ?? [];
        return {
          sideDraftQuotesByParent: {
            ...s.sideDraftQuotesByParent,
            [parentSessionId]: existing.filter((q) => q.id !== quoteId),
          },
        };
      });
    },

    clearSideQuotes: (parentSessionId) => {
      set((s) => ({
        sideDraftQuotesByParent: {
          ...s.sideDraftQuotesByParent,
          [parentSessionId]: [],
        },
      }));
    },

    setSideDraftModel: (provider, modelId, thinkingLevel) => {
      const pref: ModelPreference = { provider, modelId, thinkingLevel };
      saveModelPreference(pref);
      set({ lastSelectedModel: pref, sideDraftModel: pref });
    },

    sendSideMessage: async (workspaceId, parentSessionId, text, forceEvictWorkspaceId) => {
      const state = get();
      const quotes = state.sideDraftQuotesByParent[parentSessionId] ?? [];
      if (!text.trim() && quotes.length === 0) return false;

      const activeSideId = resolveActiveSideSessionId({
        parentSessionId,
        sessionsById: state.sessionsById,
        sideSessionIdsByParent: state.sideSessionIdsByParent,
        activeSideSessionByParent: state.activeSideSessionByParent,
      });
      const composerKey = resolveSideComposerKey(parentSessionId, activeSideId);

      try {
        if (!activeSideId) {
          const res = await daemonClient.createSideSession(workspaceId, {
            parentSessionId,
            provider: state.sideDraftModel.provider,
            modelId: state.sideDraftModel.modelId,
            thinkingLevel: state.sideDraftModel.thinkingLevel,
            text,
            quotes,
            ...(forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {}),
          });

          set((s) => {
            const withResult = mergeSendTurnResult(s, res.session.id, res, [
              ...onGetPinnedSessionIds(),
              res.session.id,
            ]);
            return {
              ...withResult,
              activeSideSessionByParent: {
                ...s.activeSideSessionByParent,
                [parentSessionId]: res.session.id,
              },
              sideDraftQuotesByParent: {
                ...s.sideDraftQuotesByParent,
                [parentSessionId]: [],
              },
              composerTextBySessionKey: clearComposerTextKey(
                s.composerTextBySessionKey,
                composerKey,
              ),
              pendingDirtyLru: null,
            };
          });
          onSyncSessions();
          return true;
        }

        const res = await daemonClient.sendTurn(activeSideId, {
          text,
          attachmentIds: [],
          quotes,
          ...(forceEvictWorkspaceId ? { forceEvictWorkspaceId } : {}),
        });
        let shouldBackfill = false;
        set((s) => {
          shouldBackfill = s.turnsBySession[activeSideId] === undefined && res.turn.seq > 1;
          return {
            ...mergeSendTurnResult(s, activeSideId, res, [
              ...onGetPinnedSessionIds(),
              activeSideId,
            ]),
            sideDraftQuotesByParent: {
              ...s.sideDraftQuotesByParent,
              [parentSessionId]: [],
            },
            composerTextBySessionKey: clearComposerTextKey(s.composerTextBySessionKey, composerKey),
            pendingDirtyLru: null,
          };
        });
        if (shouldBackfill) {
          void get().loadMoreTurns(activeSideId);
        }
        return true;
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'WORKTREE_LRU_DIRTY_BLOCKED') {
          set({
            pendingDirtyLru: {
              action: { kind: 'side-send', workspaceId, parentSessionId, text },
              details: err.details as DirtyLruConflictDetails,
            },
          });
          return false;
        }
        notifyToast('error', err instanceof Error ? err.message : '发送消息失败');
        return false;
      }
    },
  };
}
