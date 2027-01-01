import type { ButlerModelConfig, ButlerStateSnapshot } from '@izzy/shared';
import { create } from 'zustand';
import { butlerApi } from '@/api/butlerApi';
import { reportButlerRead } from '@/api/wsSessionBridge';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  INITIAL_BUTLER_STATE,
  reduceButlerBootstrap,
  reduceButlerConfirmationUpsert,
  reduceButlerEntryUpsert,
  reduceButlerOlderPage,
  reduceButlerSummary,
  reduceButlerViewingChange,
  reduceButlerWsEvent,
  type ButlerDataState,
  type ButlerWsEvent,
} from './butlerWsReducer';

export type ButlerScrollAnchor =
  | { readonly mode: 'bottom' }
  | {
      readonly mode: 'entry';
      readonly entryId: string;
      readonly offsetInViewport: number;
    };

export function areButlerScrollAnchorsEqual(
  a: ButlerScrollAnchor | null,
  b: ButlerScrollAnchor | null,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.mode !== b.mode) return false;
  if (a.mode === 'bottom') return true;
  return b.mode === 'entry' && a.entryId === b.entryId && a.offsetInViewport === b.offsetInViewport;
}

export interface ButlerStoreState extends ButlerDataState {
  readonly savedScrollAnchor: ButlerScrollAnchor | null;
  readonly setSavedScrollAnchor: (anchor: ButlerScrollAnchor | null) => void;
  readonly applySummary: (summary: ButlerStateSnapshot) => void;
  readonly hydrate: (force?: boolean, opts?: { readonly silent?: boolean }) => Promise<void>;
  readonly resync: () => Promise<void>;
  readonly loadOlderEntries: () => Promise<boolean>;
  readonly sendMessage: (text: string) => Promise<boolean>;
  readonly interrupt: () => Promise<void>;
  readonly updateModel: (next: ButlerModelConfig) => Promise<void>;
  readonly updateDispatchModel: (next: ButlerModelConfig | null) => Promise<void>;
  readonly resolveConfirmation: (
    confirmationId: string,
    decision: 'confirmed' | 'dismissed',
  ) => Promise<void>;
  readonly addMemory: (content: string) => Promise<void>;
  readonly updateMemory: (id: string, content: string) => Promise<void>;
  readonly removeMemory: (id: string) => Promise<void>;
  readonly applyWsEvent: (event: ButlerWsEvent) => void;
  readonly setViewing: (viewing: boolean) => void;
  readonly markReadToLatest: () => void;
}

const DEFAULT_PAGE_LIMIT = 40;
let hydrateInFlight: Promise<void> | null = null;
let loadOlderInFlight: Promise<boolean> | null = null;

function errorMessageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

export const useButlerStore = create<ButlerStoreState>((set, get) => ({
  ...INITIAL_BUTLER_STATE,
  savedScrollAnchor: null,

  setSavedScrollAnchor: (anchor) => {
    if (areButlerScrollAnchorsEqual(get().savedScrollAnchor, anchor)) return;
    set({ savedScrollAnchor: anchor });
  },

  applySummary: (summary) => {
    set((s) => reduceButlerSummary(s, summary));
  },

  hydrate: async (force = false, opts) => {
    if (!force && get().hydrated) return;
    if (hydrateInFlight) return hydrateInFlight;
    hydrateInFlight = butlerApi
      .getState(DEFAULT_PAGE_LIMIT)
      .then((res) => {
        set((s) => reduceButlerBootstrap(s, res));
      })
      .catch((err) => {
        if (!opts?.silent) {
          notifyToast('error', errorMessageOf(err, '加载管家状态失败'));
        }
      })
      .finally(() => {
        hydrateInFlight = null;
      });
    return hydrateInFlight;
  },

  resync: async () => {
    if (!get().hydrated) return;
    await get().hydrate(true);
  },

  loadOlderEntries: async () => {
    const state = get();
    if (!state.hasMore || state.loadingOlder || state.entryOrder.length === 0) return true;
    if (loadOlderInFlight) return loadOlderInFlight;

    const firstId = state.entryOrder[0]!;
    const beforeSeq = state.entriesById[firstId]?.seq;
    if (!beforeSeq) return true;

    set({ loadingOlder: true });
    loadOlderInFlight = butlerApi
      .listEntries(beforeSeq, DEFAULT_PAGE_LIMIT)
      .then((res) => {
        set((s) => reduceButlerOlderPage(s, res.entries, res.hasMore));
        return true;
      })
      .catch((err) => {
        set({ loadingOlder: false });
        notifyToast('error', errorMessageOf(err, '加载历史消息失败'));
        return false;
      })
      .finally(() => {
        loadOlderInFlight = null;
      });
    return loadOlderInFlight;
  },

  sendMessage: async (text) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    try {
      const res = await butlerApi.sendMessage({ text: trimmed });
      set((s) => {
        const next = reduceButlerEntryUpsert(s, res.userEntry);
        return res.assistantEntry ? reduceButlerEntryUpsert(next, res.assistantEntry) : next;
      });
      return true;
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '发送消息失败'));
      return false;
    }
  },

  interrupt: async () => {
    if (!get().isRunning) return;
    try {
      await butlerApi.interrupt();
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '停止失败'));
    }
  },

  updateModel: async (next) => {
    const prev = get().config;
    set({ config: next });
    try {
      const res = await butlerApi.updateModel(next);
      set({ config: res.config });
    } catch (err) {
      set({ config: prev });
      notifyToast('error', errorMessageOf(err, '切换模型失败'));
    }
  },

  updateDispatchModel: async (next) => {
    const prev = get().dispatchModel;
    set({ dispatchModel: next });
    try {
      const res = await butlerApi.updateDispatchModel({ dispatchModel: next });
      set({ dispatchModel: res.dispatchModel });
    } catch (err) {
      set({ dispatchModel: prev });
      notifyToast('error', errorMessageOf(err, '更新派发模型失败'));
    }
  },

  resolveConfirmation: async (confirmationId, decision) => {
    if (get().resolvingConfirmationIds[confirmationId]) return;
    set((s) => ({
      resolvingConfirmationIds: { ...s.resolvingConfirmationIds, [confirmationId]: true },
    }));
    try {
      const res = await butlerApi.resolveConfirmation(confirmationId, { decision });
      set((s) => {
        let next = reduceButlerConfirmationUpsert(s, res.confirmation);
        if (res.followUpEntry) {
          next = reduceButlerEntryUpsert(next, res.followUpEntry);
        }
        return next;
      });
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '处理确认失败'));
    } finally {
      set((s) => {
        const nextMap = { ...s.resolvingConfirmationIds };
        delete nextMap[confirmationId];
        return { resolvingConfirmationIds: nextMap };
      });
    }
  },

  addMemory: async (content) => {
    try {
      const res = await butlerApi.createMemory({ content });
      set((s) => {
        if (s.memories.some((m) => m.id === res.memory.id)) return s;
        const memories = [res.memory, ...s.memories];
        return { memories, memoryCount: memories.length };
      });
      notifyToast('success', '已保存记忆');
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '保存记忆失败'));
    }
  },

  updateMemory: async (id, content) => {
    try {
      const res = await butlerApi.updateMemory(id, { content });
      set((s) => ({
        memories: s.memories.map((m) => (m.id === id ? res.memory : m)),
      }));
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '更新记忆失败'));
    }
  },

  removeMemory: async (id) => {
    try {
      await butlerApi.deleteMemory(id);
      set((s) => {
        const memories = s.memories.filter((m) => m.id !== id);
        return { memories, memoryCount: memories.length };
      });
    } catch (err) {
      notifyToast('error', errorMessageOf(err, '删除记忆失败'));
    }
  },

  applyWsEvent: (event) => {
    set((s) => reduceButlerWsEvent(s, event));
  },

  setViewing: (viewing) => {
    const prev = get();
    const shouldReport = viewing && prev.latestNotifiableSeq > prev.lastReadEntrySeq;
    const targetSeq = prev.latestNotifiableSeq;
    set((s) => reduceButlerViewingChange(s, viewing));
    if (shouldReport) {
      reportButlerRead(targetSeq);
    }
  },

  markReadToLatest: () => {
    const prev = get();
    if (prev.latestNotifiableSeq <= prev.lastReadEntrySeq) return;
    const targetSeq = prev.latestNotifiableSeq;
    set((s) => ({
      lastReadEntrySeq: Math.max(s.lastReadEntrySeq, targetSeq),
      hasUnread: false,
      pendingUnreadEntryId: null,
    }));
    reportButlerRead(targetSeq);
  },
}));
