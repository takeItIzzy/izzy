import type {
  ButlerConfirmation,
  ButlerEntry,
  ButlerMemory,
  ButlerModelConfig,
  ButlerStateResponse,
  ButlerStateSnapshot,
  ServerWsEvent,
} from '@izzy/shared';
import {
  countEntryPendingConfirmations,
  countPendingConfirmations,
  entryHasVisibleContent,
  findFirstUnreadEntryId,
  isRenderableButlerEntry,
  mergeButlerEntryMonotonic,
} from './butlerEntryMerge';

export { isRenderableButlerEntry };

export interface ButlerDataState {
  readonly entriesById: Record<string, ButlerEntry>;
  readonly entryOrder: string[];
  readonly hasMore: boolean;
  readonly loadingOlder: boolean;
  readonly hydrated: boolean;
  readonly config: ButlerModelConfig;
  readonly dispatchModel: ButlerModelConfig | null;
  readonly isRunning: boolean;
  readonly activeEntryId: string | null;
  readonly pendingConfirmationCount: number;
  readonly memoryCount: number;
  readonly memories: ButlerMemory[];
  readonly resolvingConfirmationIds: Record<string, true>;
  readonly isViewing: boolean;
  readonly hasUnread: boolean;
  readonly latestNotifiableSeq: number;
  readonly lastReadEntrySeq: number;
  readonly pendingUnreadEntryId: string | null;
  readonly sessionUnreadDividerEntryId: string | null;
  readonly unreadDividerAfterSeq: number | null;
  readonly timelineVersion: number;
}

export type ButlerWsEvent = Extract<
  ServerWsEvent,
  {
    type:
      | 'butler_config_updated'
      | 'butler_entry_created'
      | 'butler_bubble_delta'
      | 'butler_entry_patched'
      | 'butler_confirmation_upserted'
      | 'butler_memory_upserted'
      | 'butler_memory_deleted'
      | 'butler_read_updated';
  }
>;

export function isButlerWsEvent(event: ServerWsEvent): event is ButlerWsEvent {
  return event.type.startsWith('butler_');
}

export const INITIAL_BUTLER_STATE: ButlerDataState = {
  entriesById: {},
  entryOrder: [],
  hasMore: false,
  loadingOlder: false,
  hydrated: false,
  config: { provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
  dispatchModel: null,
  isRunning: false,
  activeEntryId: null,
  pendingConfirmationCount: 0,
  memoryCount: 0,
  memories: [],
  resolvingConfirmationIds: {},
  isViewing: false,
  hasUnread: false,
  latestNotifiableSeq: 0,
  lastReadEntrySeq: 0,
  pendingUnreadEntryId: null,
  sessionUnreadDividerEntryId: null,
  unreadDividerAfterSeq: null,
  timelineVersion: 0,
};

function mergeSortedEntries(
  existingById: Record<string, ButlerEntry>,
  incoming: readonly ButlerEntry[],
): { readonly entriesById: Record<string, ButlerEntry>; readonly entryOrder: string[] } {
  const nextById = { ...existingById };
  for (const entry of incoming) {
    const existing = nextById[entry.id];
    nextById[entry.id] = existing ? mergeButlerEntryMonotonic(existing, entry) : entry;
  }
  const order = Object.values(nextById)
    .sort((a, b) => a.seq - b.seq)
    .map((e) => e.id);
  return { entriesById: nextById, entryOrder: order };
}

export function reduceButlerSummary(
  state: ButlerDataState,
  summary: ButlerStateSnapshot,
): ButlerDataState {
  const latestNotifiableSeq = summary.latestNotifiableSeq ?? state.latestNotifiableSeq;
  const lastReadEntrySeq = summary.lastReadEntrySeq ?? state.lastReadEntrySeq;
  const hasWatermarks =
    summary.latestNotifiableSeq !== undefined && summary.lastReadEntrySeq !== undefined;
  const serverUnread = hasWatermarks ? latestNotifiableSeq > lastReadEntrySeq : state.hasUnread;
  return {
    ...state,
    config: summary.config,
    dispatchModel:
      summary.dispatchModel !== undefined ? summary.dispatchModel : state.dispatchModel,
    isRunning: summary.isRunning,
    activeEntryId: summary.activeEntryId,
    pendingConfirmationCount: summary.pendingConfirmationCount,
    memoryCount: summary.memoryCount,
    latestNotifiableSeq,
    lastReadEntrySeq,
    ...(hasWatermarks && !state.isViewing
      ? {
          hasUnread: serverUnread,
          ...(serverUnread ? {} : { pendingUnreadEntryId: null }),
        }
      : {}),
  };
}

function markPendingUnread(state: ButlerDataState, entryId: string): Partial<ButlerDataState> {
  if (state.isViewing) return {};
  return {
    hasUnread: true,
    pendingUnreadEntryId: state.pendingUnreadEntryId ?? entryId,
  };
}

export function reduceButlerViewingChange(
  state: ButlerDataState,
  viewing: boolean,
): ButlerDataState {
  if (state.isViewing === viewing) return state;
  if (viewing) {
    const hasServerUnread = state.latestNotifiableSeq > state.lastReadEntrySeq;
    const dividerEntryId =
      state.pendingUnreadEntryId ??
      (hasServerUnread
        ? findFirstUnreadEntryId(state.entryOrder, state.entriesById, state.lastReadEntrySeq)
        : null);
    const unreadDividerAfterSeq =
      dividerEntryId === null && hasServerUnread ? state.lastReadEntrySeq : null;
    return {
      ...state,
      isViewing: true,
      hasUnread: false,
      pendingUnreadEntryId: null,
      sessionUnreadDividerEntryId: dividerEntryId,
      unreadDividerAfterSeq,
      lastReadEntrySeq: Math.max(state.lastReadEntrySeq, state.latestNotifiableSeq),
    };
  }
  return {
    ...state,
    isViewing: false,
    sessionUnreadDividerEntryId: null,
    unreadDividerAfterSeq: null,
  };
}

export function reduceButlerBootstrap(
  state: ButlerDataState,
  payload: ButlerStateResponse,
): ButlerDataState {
  const entriesById: Record<string, ButlerEntry> = {};
  const sorted = [...payload.entries].sort((a, b) => a.seq - b.seq);
  const entryOrder: string[] = [];
  for (const entry of sorted) {
    entriesById[entry.id] = entry;
    entryOrder.push(entry.id);
  }
  const latestNotifiableSeq = payload.state.latestNotifiableSeq ?? state.latestNotifiableSeq;
  const lastReadEntrySeq = payload.state.lastReadEntrySeq ?? state.lastReadEntrySeq;
  const hasWatermarks =
    payload.state.latestNotifiableSeq !== undefined && payload.state.lastReadEntrySeq !== undefined;
  const resolvedDivider =
    state.sessionUnreadDividerEntryId ??
    (state.isViewing && state.unreadDividerAfterSeq !== null
      ? findFirstUnreadEntryId(entryOrder, entriesById, state.unreadDividerAfterSeq)
      : null);
  const nextHasUnread = state.isViewing
    ? false
    : hasWatermarks
      ? latestNotifiableSeq > lastReadEntrySeq ||
        Boolean(payload.state.isRunning && state.pendingUnreadEntryId)
      : state.hasUnread;

  return {
    ...state,
    entriesById,
    entryOrder,
    hasMore: payload.hasMore,
    loadingOlder: false,
    hydrated: true,
    config: payload.state.config,
    dispatchModel: payload.state.dispatchModel !== undefined ? payload.state.dispatchModel : null,
    isRunning: payload.state.isRunning,
    activeEntryId: payload.state.activeEntryId,
    pendingConfirmationCount: payload.state.pendingConfirmationCount,
    memoryCount: payload.memories.length,
    memories: payload.memories,
    isViewing: state.isViewing,
    latestNotifiableSeq,
    lastReadEntrySeq,
    hasUnread: nextHasUnread,
    pendingUnreadEntryId: state.pendingUnreadEntryId,
    sessionUnreadDividerEntryId: resolvedDivider,
    unreadDividerAfterSeq: null,
  };
}

export function reduceButlerOlderPage(
  state: ButlerDataState,
  incoming: readonly ButlerEntry[],
  hasMore: boolean,
): ButlerDataState {
  if (incoming.length === 0) {
    return { ...state, hasMore, loadingOlder: false };
  }
  const merged = mergeSortedEntries(state.entriesById, incoming);
  return {
    ...state,
    entriesById: merged.entriesById,
    entryOrder: merged.entryOrder,
    hasMore,
    loadingOlder: false,
  };
}

export function reduceButlerEntryUpsert(
  state: ButlerDataState,
  entry: ButlerEntry,
): ButlerDataState {
  const existing = state.entriesById[entry.id];
  const merged = existing ? mergeButlerEntryMonotonic(existing, entry) : entry;
  const nextById = { ...state.entriesById, [merged.id]: merged };
  const nextOrder = existing
    ? state.entryOrder
    : Object.values(nextById)
        .sort((a, b) => a.seq - b.seq)
        .map((e) => e.id);
  const timelineChanged = Boolean(
    existing && isRenderableButlerEntry(existing) !== isRenderableButlerEntry(merged),
  );
  const pendingDelta =
    countEntryPendingConfirmations(merged) - countEntryPendingConfirmations(existing);
  const nextPendingCount = Math.max(0, state.pendingConfirmationCount + pendingDelta);
  const activeSeq =
    state.activeEntryId !== null ? (state.entriesById[state.activeEntryId]?.seq ?? 0) : 0;
  let runningPatch: Pick<ButlerDataState, 'isRunning' | 'activeEntryId'> | undefined;
  if (merged.role === 'assistant' && merged.status === 'running') {
    if (
      state.activeEntryId === null ||
      state.activeEntryId === merged.id ||
      activeSeq <= merged.seq
    ) {
      runningPatch = { isRunning: true, activeEntryId: merged.id };
    }
  } else if (
    merged.role === 'assistant' &&
    merged.status !== 'running' &&
    state.activeEntryId === merged.id
  ) {
    runningPatch = { isRunning: false, activeEntryId: null };
  }
  return {
    ...state,
    entriesById: nextById,
    entryOrder: nextOrder,
    ...(pendingDelta !== 0 ? { pendingConfirmationCount: nextPendingCount } : {}),
    ...(timelineChanged ? { timelineVersion: state.timelineVersion + 1 } : {}),
    ...runningPatch,
  };
}

export function reduceButlerConfirmationUpsert(
  state: ButlerDataState,
  confirmation: ButlerConfirmation,
): ButlerDataState {
  const entry = state.entriesById[confirmation.entryId];
  if (!entry || entry.role !== 'assistant') {
    return state;
  }
  const prevIdx = entry.confirmations.findIndex((c) => c.id === confirmation.id);
  const prevStatus = prevIdx >= 0 ? entry.confirmations[prevIdx]!.status : null;
  const nextConfirmations =
    prevIdx === -1
      ? [...entry.confirmations, confirmation]
      : entry.confirmations.map((c, idx) => (idx === prevIdx ? confirmation : c));

  let nextPendingCount = state.pendingConfirmationCount;
  if (prevStatus !== 'pending' && confirmation.status === 'pending') {
    nextPendingCount += 1;
  } else if (prevStatus === 'pending' && confirmation.status !== 'pending') {
    nextPendingCount = Math.max(0, nextPendingCount - 1);
  } else if (prevIdx === -1 && confirmation.status !== 'pending') {
    nextPendingCount = countPendingConfirmations({
      ...state.entriesById,
      [entry.id]: { ...entry, confirmations: nextConfirmations },
    });
  }

  const nextEntry: ButlerEntry = { ...entry, confirmations: nextConfirmations };
  const timelineChanged = isRenderableButlerEntry(entry) !== isRenderableButlerEntry(nextEntry);
  return {
    ...state,
    entriesById: {
      ...state.entriesById,
      [entry.id]: nextEntry,
    },
    pendingConfirmationCount: nextPendingCount,
    ...(timelineChanged ? { timelineVersion: state.timelineVersion + 1 } : {}),
  };
}

export function reduceButlerWsEvent(state: ButlerDataState, event: ButlerWsEvent): ButlerDataState {
  switch (event.type) {
    case 'butler_config_updated':
      return {
        ...state,
        config: event.config,
        ...(event.dispatchModel !== undefined ? { dispatchModel: event.dispatchModel } : {}),
      };

    case 'butler_entry_created': {
      const next = reduceButlerEntryUpsert(state, event.entry);
      const mergedEntry = next.entriesById[event.entry.id] ?? event.entry;
      const isCompletedVisible =
        mergedEntry.role === 'assistant' &&
        mergedEntry.status === 'completed' &&
        entryHasVisibleContent(mergedEntry);
      const latestNotifiableSeq = isCompletedVisible
        ? Math.max(next.latestNotifiableSeq, mergedEntry.seq)
        : next.latestNotifiableSeq;
      if (entryHasVisibleContent(mergedEntry)) {
        return {
          ...next,
          latestNotifiableSeq,
          ...markPendingUnread(next, mergedEntry.id),
        };
      }
      return next;
    }

    case 'butler_bubble_delta': {
      const hasVisibleDelta = event.textDelta.trim().length > 0;
      const entry = state.entriesById[event.entryId];
      if (!entry || entry.role !== 'assistant') {
        return hasVisibleDelta ? { ...state, ...markPendingUnread(state, event.entryId) } : state;
      }
      const idx = entry.bubbles.findIndex((b) => b.id === event.bubbleId);
      const nextBubbles =
        idx === -1
          ? [...entry.bubbles, { id: event.bubbleId, text: event.textDelta }]
          : entry.bubbles.map((b, i) =>
              i === idx ? { id: b.id, text: b.text + event.textDelta } : b,
            );
      // Keep entryOrder referentially identical so unaffected memoized rows never re-render.
      return {
        ...state,
        entriesById: {
          ...state.entriesById,
          [event.entryId]: { ...entry, bubbles: nextBubbles },
        },
        ...(hasVisibleDelta ? markPendingUnread(state, event.entryId) : {}),
      };
    }

    case 'butler_entry_patched': {
      const entry = state.entriesById[event.entryId];
      const { patch } = event;
      const latestNotifiableSeq =
        event.latestNotifiableSeq !== undefined
          ? Math.max(state.latestNotifiableSeq, event.latestNotifiableSeq)
          : state.latestNotifiableSeq;
      const prevError = entry?.role === 'assistant' ? entry.errorMessage : undefined;
      const finishedWithContent =
        patch.status === 'completed' ||
        (patch.status === 'failed' && Boolean(patch.errorMessage ?? prevError));
      if (!entry || entry.role !== 'assistant') {
        const shouldMark = finishedWithContent || latestNotifiableSeq > state.latestNotifiableSeq;
        return shouldMark
          ? {
              ...state,
              latestNotifiableSeq,
              ...markPendingUnread(state, event.entryId),
            }
          : state;
      }
      const nextEntry: ButlerEntry = {
        ...entry,
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.steps !== undefined ? { steps: patch.steps } : {}),
        ...(patch.entityRefs !== undefined ? { entityRefs: patch.entityRefs } : {}),
        ...(patch.completedAt !== undefined ? { completedAt: patch.completedAt } : {}),
        liveStatus:
          patch.liveStatus === undefined ? entry.liveStatus : (patch.liveStatus ?? undefined),
        errorMessage:
          patch.errorMessage === undefined ? entry.errorMessage : (patch.errorMessage ?? undefined),
      };
      const settled =
        patch.status !== undefined &&
        patch.status !== 'running' &&
        state.activeEntryId === event.entryId;
      const shouldUnread =
        finishedWithContent &&
        (entryHasVisibleContent(nextEntry) || Boolean(nextEntry.errorMessage));
      const timelineChanged = isRenderableButlerEntry(entry) !== isRenderableButlerEntry(nextEntry);
      return {
        ...state,
        latestNotifiableSeq,
        entriesById: { ...state.entriesById, [event.entryId]: nextEntry },
        ...(timelineChanged ? { timelineVersion: state.timelineVersion + 1 } : {}),
        ...(settled ? { isRunning: false, activeEntryId: null } : {}),
        ...(shouldUnread ? markPendingUnread(state, event.entryId) : {}),
      };
    }

    case 'butler_confirmation_upserted': {
      const next = reduceButlerConfirmationUpsert(state, event.confirmation);
      const latestNotifiableSeq =
        event.latestNotifiableSeq !== undefined
          ? Math.max(next.latestNotifiableSeq, event.latestNotifiableSeq)
          : next.latestNotifiableSeq;
      if (event.confirmation.status === 'pending') {
        return {
          ...next,
          latestNotifiableSeq,
          ...markPendingUnread(next, event.confirmation.entryId),
        };
      }
      return latestNotifiableSeq !== next.latestNotifiableSeq
        ? { ...next, latestNotifiableSeq }
        : next;
    }

    case 'butler_read_updated': {
      const lastReadEntrySeq = event.lastReadEntrySeq;
      const nextHasUnread = state.isViewing ? false : state.latestNotifiableSeq > lastReadEntrySeq;
      const nextPendingUnreadEntryId = nextHasUnread ? state.pendingUnreadEntryId : null;
      if (
        lastReadEntrySeq === state.lastReadEntrySeq &&
        nextHasUnread === state.hasUnread &&
        nextPendingUnreadEntryId === state.pendingUnreadEntryId
      ) {
        return state;
      }
      return {
        ...state,
        lastReadEntrySeq,
        hasUnread: nextHasUnread,
        pendingUnreadEntryId: nextPendingUnreadEntryId,
      };
    }

    case 'butler_memory_upserted': {
      const exists = state.memories.some((m) => m.id === event.memory.id);
      const nextMemories = exists
        ? state.memories.map((m) => (m.id === event.memory.id ? event.memory : m))
        : [event.memory, ...state.memories];
      return {
        ...state,
        memories: nextMemories,
        memoryCount: nextMemories.length,
      };
    }

    case 'butler_memory_deleted': {
      const nextMemories = state.memories.filter((m) => m.id !== event.memoryId);
      return {
        ...state,
        memories: nextMemories,
        memoryCount: nextMemories.length,
      };
    }
  }
}
