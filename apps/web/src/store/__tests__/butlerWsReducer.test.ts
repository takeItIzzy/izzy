import type { ButlerEntry, ButlerMemory } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_BUTLER_STATE,
  reduceButlerBootstrap,
  reduceButlerOlderPage,
  reduceButlerSummary,
  reduceButlerViewingChange,
  reduceButlerWsEvent,
} from '../butlerWsReducer';

const BASE_CONFIG = {
  provider: 'antigravity' as const,
  modelId: 'gemini-2.5-pro',
  thinkingLevel: 'high' as const,
};

function makeUser(seq: number): ButlerEntry {
  return { id: `u_${seq}`, seq, role: 'user', text: `msg ${seq}`, createdAt: seq * 1000 };
}

function makeAssistant(
  seq: number,
  status: 'running' | 'completed' = 'completed',
): Extract<ButlerEntry, { role: 'assistant' }> {
  return {
    id: `a_${seq}`,
    seq,
    role: 'assistant',
    segmentId: 'bseg_1',
    provider: 'antigravity',
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'high',
    status,
    bubbles: [{ id: 'b1', text: '好，' }],
    steps: [],
    entityRefs: [],
    confirmations: [],
    createdAt: seq * 1000,
  };
}

describe('butlerWsReducer', () => {
  it('applies bootstrap summary and full state snapshot cleanly', () => {
    const withSummary = reduceButlerSummary(INITIAL_BUTLER_STATE, {
      config: BASE_CONFIG,
      isRunning: true,
      activeEntryId: 'a_2',
      pendingConfirmationCount: 2,
      memoryCount: 4,
      latestSeq: 2,
    });
    expect(withSummary.isRunning).toBe(true);
    expect(withSummary.pendingConfirmationCount).toBe(2);
    expect(withSummary.memoryCount).toBe(4);

    const mem: ButlerMemory = {
      id: 'bmem_1',
      content: '先草稿后确认',
      source: 'user',
      createdAt: 100,
      updatedAt: 100,
    };
    const boot = reduceButlerBootstrap(withSummary, {
      state: {
        config: BASE_CONFIG,
        isRunning: false,
        activeEntryId: null,
        pendingConfirmationCount: 0,
        memoryCount: 1,
        latestSeq: 4,
      },
      entries: [makeAssistant(4), makeUser(3)],
      hasMore: true,
      memories: [mem],
    });
    expect(boot.hydrated).toBe(true);
    expect(boot.entryOrder).toEqual(['u_3', 'a_4']);
    expect(boot.hasMore).toBe(true);
    expect(boot.memories).toEqual([mem]);
  });

  it('prepends older pages deduplicated and sorted ascending by seq', () => {
    let state = reduceButlerBootstrap(INITIAL_BUTLER_STATE, {
      state: {
        config: BASE_CONFIG,
        isRunning: false,
        activeEntryId: null,
        pendingConfirmationCount: 0,
        memoryCount: 0,
        latestSeq: 4,
      },
      entries: [makeUser(3), makeAssistant(4)],
      hasMore: true,
      memories: [],
    });
    state = reduceButlerOlderPage(state, [makeUser(1), makeAssistant(2), makeUser(3)], false);
    expect(state.entryOrder).toEqual(['u_1', 'a_2', 'u_3', 'a_4']);
    expect(state.hasMore).toBe(false);
    expect(state.loadingOlder).toBe(false);
  });

  it('keeps entryOrder referentially identical on streaming bubble deltas', () => {
    const initial = reduceButlerWsEvent(INITIAL_BUTLER_STATE, {
      eventSeq: 1,
      type: 'butler_entry_created',
      entry: makeAssistant(2, 'running'),
    });
    const prevOrder = initial.entryOrder;
    const prevRef = initial.entriesById['a_2'];

    const afterDelta = reduceButlerWsEvent(initial, {
      eventSeq: 2,
      type: 'butler_bubble_delta',
      entryId: 'a_2',
      bubbleId: 'b1',
      textDelta: '我来处理。',
    });
    expect(afterDelta.entryOrder).toBe(prevOrder);
    expect(afterDelta.entriesById['a_2']).not.toBe(prevRef);
    const updated = afterDelta.entriesById['a_2'];
    expect(updated?.role === 'assistant' ? updated.bubbles[0]?.text : '').toBe('好，我来处理。');

    const afterFinish = reduceButlerWsEvent(afterDelta, {
      eventSeq: 3,
      type: 'butler_entry_patched',
      entryId: 'a_2',
      patch: { status: 'completed', liveStatus: null, completedAt: 5000 },
    });
    expect(afterFinish.isRunning).toBe(false);
    expect(afterFinish.activeEntryId).toBeNull();
  });

  it('tracks pending confirmation counts and memory upsert/delete accurately', () => {
    let state = reduceButlerWsEvent(INITIAL_BUTLER_STATE, {
      eventSeq: 1,
      type: 'butler_entry_created',
      entry: makeAssistant(1, 'completed'),
    });
    state = reduceButlerWsEvent(state, {
      eventSeq: 2,
      type: 'butler_confirmation_upserted',
      confirmation: {
        id: 'bcf_1',
        entryId: 'a_1',
        title: '归档工作区',
        summary: '确认归档',
        confirmLabel: '确认',
        cancelLabel: '取消',
        status: 'pending',
        createdAt: 1,
      },
    });
    expect(state.pendingConfirmationCount).toBe(1);

    state = reduceButlerWsEvent(state, {
      eventSeq: 3,
      type: 'butler_confirmation_upserted',
      confirmation: {
        id: 'bcf_1',
        entryId: 'a_1',
        title: '归档工作区',
        summary: '确认归档',
        confirmLabel: '确认',
        cancelLabel: '取消',
        status: 'confirmed',
        resolvedNote: '已执行',
        createdAt: 1,
        resolvedAt: 2,
      },
    });
    expect(state.pendingConfirmationCount).toBe(0);

    state = reduceButlerWsEvent(state, {
      eventSeq: 4,
      type: 'butler_memory_upserted',
      memory: { id: 'm1', content: 'A', source: 'user', createdAt: 1, updatedAt: 1 },
    });
    expect(state.memoryCount).toBe(1);
    state = reduceButlerWsEvent(state, {
      eventSeq: 5,
      type: 'butler_memory_deleted',
      memoryId: 'm1',
    });
    expect(state.memoryCount).toBe(0);
  });

  it('tracks unread while away, promotes session-only divider on enter, preserves across bootstrap, and clears on leave', () => {
    // Empty running placeholder must NOT mark unread
    let state = reduceButlerWsEvent(INITIAL_BUTLER_STATE, {
      eventSeq: 1,
      type: 'butler_entry_created',
      entry: { ...makeAssistant(1, 'running'), bubbles: [] },
    });
    expect(state.hasUnread).toBe(false);
    expect(state.pendingUnreadEntryId).toBeNull();

    // Unhydrated visible delta marks unread with earliest entry id
    state = reduceButlerWsEvent(state, {
      eventSeq: 2,
      type: 'butler_bubble_delta',
      entryId: 'a_early',
      bubbleId: 'b1',
      textDelta: '新回复到达',
    });
    expect(state.hasUnread).toBe(true);
    expect(state.pendingUnreadEntryId).toBe('a_early');

    // Subsequent replies keep the earliest unread entry id
    state = reduceButlerWsEvent(state, {
      eventSeq: 3,
      type: 'butler_bubble_delta',
      entryId: 'a_later',
      bubbleId: 'b1',
      textDelta: '第二条消息',
    });
    expect(state.pendingUnreadEntryId).toBe('a_early');

    // Entering Butler clears unread badge and promotes anchor to session divider
    state = reduceButlerViewingChange(state, true);
    expect(state.isViewing).toBe(true);
    expect(state.hasUnread).toBe(false);
    expect(state.pendingUnreadEntryId).toBeNull();
    expect(state.sessionUnreadDividerEntryId).toBe('a_early');

    // Hydrating full state while viewing MUST preserve sessionUnreadDividerEntryId
    state = reduceButlerBootstrap(state, {
      state: {
        config: BASE_CONFIG,
        isRunning: false,
        activeEntryId: null,
        pendingConfirmationCount: 0,
        memoryCount: 0,
        latestSeq: 2,
      },
      entries: [makeUser(1), { ...makeAssistant(2, 'completed'), id: 'a_early' }],
      hasMore: false,
      memories: [],
    });
    expect(state.sessionUnreadDividerEntryId).toBe('a_early');

    // Streaming while viewing must NOT mark unread
    state = reduceButlerWsEvent(state, {
      eventSeq: 4,
      type: 'butler_bubble_delta',
      entryId: 'a_live',
      bubbleId: 'b1',
      textDelta: '正在看',
    });
    expect(state.hasUnread).toBe(false);

    // Leaving Butler clears the session-only divider
    state = reduceButlerViewingChange(state, false);
    expect(state.isViewing).toBe(false);
    expect(state.sessionUnreadDividerEntryId).toBeNull();

    // Re-entering without new replies shows no divider
    state = reduceButlerViewingChange(state, true);
    expect(state.sessionUnreadDividerEntryId).toBeNull();
  });

  it('keeps isRunning true without flicker on steer rotation and bumps timelineVersion when empty assistant entry settles', () => {
    let state = reduceButlerWsEvent(INITIAL_BUTLER_STATE, {
      eventSeq: 1,
      type: 'butler_entry_created',
      entry: { ...makeAssistant(1, 'running'), bubbles: [] },
    });
    const versionBefore = state.timelineVersion;

    // Steer rotation order: user created -> next running assistant created -> prev empty assistant completed
    state = reduceButlerWsEvent(state, {
      eventSeq: 2,
      type: 'butler_entry_created',
      entry: makeUser(2),
    });
    state = reduceButlerWsEvent(state, {
      eventSeq: 3,
      type: 'butler_entry_created',
      entry: { ...makeAssistant(3, 'running'), bubbles: [] },
    });
    state = reduceButlerWsEvent(state, {
      eventSeq: 4,
      type: 'butler_entry_patched',
      entryId: 'a_1',
      patch: { status: 'completed', liveStatus: null, completedAt: 5000 },
    });

    expect(state.isRunning).toBe(true);
    expect(state.activeEntryId).toBe('a_3');
    expect(state.timelineVersion).toBe(versionBefore + 1);
  });

  it('tracks dispatchModel updates via summary, bootstrap, and butler_config_updated events', () => {
    const dispatchModel = {
      provider: 'codex' as const,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'medium' as const,
    };

    const withSummary = reduceButlerSummary(INITIAL_BUTLER_STATE, {
      config: BASE_CONFIG,
      dispatchModel,
      isRunning: false,
      activeEntryId: null,
      pendingConfirmationCount: 0,
      memoryCount: 0,
      latestSeq: 0,
    });
    expect(withSummary.dispatchModel).toEqual(dispatchModel);

    const clearedByWs = reduceButlerWsEvent(withSummary, {
      eventSeq: 1,
      type: 'butler_config_updated',
      config: BASE_CONFIG,
      dispatchModel: null,
    });
    expect(clearedByWs.dispatchModel).toBeNull();

    const setByWs = reduceButlerWsEvent(clearedByWs, {
      eventSeq: 2,
      type: 'butler_config_updated',
      config: BASE_CONFIG,
      dispatchModel,
    });
    expect(setByWs.dispatchModel).toEqual(dispatchModel);

    const afterBootstrap = reduceButlerBootstrap(setByWs, {
      state: {
        config: BASE_CONFIG,
        dispatchModel: null,
        isRunning: false,
        activeEntryId: null,
        pendingConfirmationCount: 0,
        memoryCount: 0,
        latestSeq: 0,
      },
      entries: [],
      hasMore: false,
      memories: [],
    });
    expect(afterBootstrap.dispatchModel).toBeNull();
  });
});
