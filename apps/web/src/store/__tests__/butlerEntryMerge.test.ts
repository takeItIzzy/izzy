import type { ButlerEntry } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { butlerApi } from '@/api/butlerApi';
import { useButlerStore } from '../butlerStore';
import {
  INITIAL_BUTLER_STATE,
  reduceButlerEntryUpsert,
  reduceButlerWsEvent,
} from '../butlerWsReducer';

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

describe('butlerEntryMerge monotonic upsert & HTTP-vs-WS race', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useButlerStore.setState(INITIAL_BUTLER_STATE);
  });

  it('merges late empty running assistantEntry monotonically without losing WS terminal state or content', () => {
    const emptyRunning: Extract<ButlerEntry, { role: 'assistant' }> = {
      ...makeAssistant(2, 'running'),
      bubbles: [],
      steps: [],
      entityRefs: [],
      confirmations: [],
    };
    const wsCompleted: Extract<ButlerEntry, { role: 'assistant' }> = {
      ...makeAssistant(2, 'completed'),
      bubbles: [{ id: 'b1', text: '已完成回复' }],
      steps: [
        {
          id: 's1',
          toolName: 'izzy_query',
          label: '巡检',
          status: 'done',
          startedAt: 10,
          completedAt: 12,
        },
      ],
      entityRefs: [{ kind: 'workflow_run', id: 'wfr_1', title: 'W1', subtitle: '工作流' }],
      confirmations: [
        {
          id: 'bcf_1',
          entryId: 'a_2',
          title: '高风险确认',
          summary: '请确认',
          confirmLabel: '确认',
          cancelLabel: '取消',
          status: 'pending',
          createdAt: 15,
        },
      ],
      completedAt: 20,
    };

    const settledState = reduceButlerWsEvent(INITIAL_BUTLER_STATE, {
      eventSeq: 1,
      type: 'butler_entry_created',
      entry: wsCompleted,
    });
    const afterLateHttp = reduceButlerEntryUpsert(settledState, emptyRunning);
    const merged = afterLateHttp.entriesById['a_2'] as Extract<ButlerEntry, { role: 'assistant' }>;
    expect(merged.status).toBe('completed');
    expect(merged.bubbles).toEqual(wsCompleted.bubbles);
    expect(merged.steps).toEqual(wsCompleted.steps);
    expect(merged.entityRefs).toEqual(wsCompleted.entityRefs);
    expect(merged.confirmations).toEqual(wsCompleted.confirmations);
    expect(merged.completedAt).toBe(20);
    expect(afterLateHttp.isRunning).toBe(false);
    expect(afterLateHttp.activeEntryId).toBeNull();
    expect(afterLateHttp.pendingConfirmationCount).toBe(1);
  });

  it('preserves streamed running content, bumps timelineVersion on renderability change, and protects newer activeEntryId', () => {
    const emptyRunning1: Extract<ButlerEntry, { role: 'assistant' }> = {
      ...makeAssistant(1, 'running'),
      bubbles: [],
    };
    let state = reduceButlerEntryUpsert(INITIAL_BUTLER_STATE, emptyRunning1);
    state = reduceButlerWsEvent(state, {
      eventSeq: 1,
      type: 'butler_bubble_delta',
      entryId: 'a_1',
      bubbleId: 'b1',
      textDelta: '增量内容',
    });
    state = reduceButlerWsEvent(state, {
      eventSeq: 2,
      type: 'butler_entry_patched',
      entryId: 'a_1',
      patch: {
        liveStatus: '正在查询',
        steps: [
          { id: 'st1', toolName: 'izzy_query', label: '查询', status: 'running', startedAt: 1 },
        ],
        entityRefs: [{ kind: 'artifact', id: 'art_1', title: '报告', subtitle: '产物' }],
      },
    });
    const afterLateEmpty = reduceButlerEntryUpsert(state, emptyRunning1);
    const e1 = afterLateEmpty.entriesById['a_1'] as Extract<ButlerEntry, { role: 'assistant' }>;
    expect(e1.bubbles[0]?.text).toBe('增量内容');
    expect(e1.liveStatus).toBe('正在查询');
    expect(e1.steps).toHaveLength(1);
    expect(e1.entityRefs).toHaveLength(1);

    const emptyDone = { ...makeAssistant(5, 'completed'), id: 'a_5', bubbles: [] };
    let vState = reduceButlerEntryUpsert(INITIAL_BUTLER_STATE, emptyDone);
    const vBefore = vState.timelineVersion;
    vState = reduceButlerEntryUpsert(vState, {
      ...emptyDone,
      entityRefs: [{ kind: 'task', id: 'tsk_1', title: 'T1', subtitle: '任务' }],
    });
    expect(vState.timelineVersion).toBe(vBefore + 1);

    const withNewer = reduceButlerEntryUpsert(afterLateEmpty, {
      ...makeAssistant(3, 'running'),
      bubbles: [],
    });
    expect(withNewer.activeEntryId).toBe('a_3');
    const afterStaleOld = reduceButlerEntryUpsert(withNewer, emptyRunning1);
    expect(afterStaleOld.activeEntryId).toBe('a_3');
    expect(afterStaleOld.isRunning).toBe(true);
  });

  it('sendMessage does not regress WS-completed entry when HTTP response resolves late', async () => {
    const userEntry = makeUser(1);
    const initialAssistant: Extract<ButlerEntry, { role: 'assistant' }> = {
      ...makeAssistant(2, 'running'),
      bubbles: [],
    };
    let resolveHttp!: (v: { userEntry: ButlerEntry; assistantEntry: ButlerEntry }) => void;
    vi.spyOn(butlerApi, 'sendMessage').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHttp = resolve;
        }),
    );

    const promise = useButlerStore.getState().sendMessage('开始巡检');
    const store = useButlerStore.getState();
    store.applyWsEvent({ eventSeq: 1, type: 'butler_entry_created', entry: userEntry });
    store.applyWsEvent({ eventSeq: 2, type: 'butler_entry_created', entry: initialAssistant });
    store.applyWsEvent({
      eventSeq: 3,
      type: 'butler_bubble_delta',
      entryId: 'a_2',
      bubbleId: 'b1',
      textDelta: '巡检完成。',
    });
    store.applyWsEvent({
      eventSeq: 4,
      type: 'butler_confirmation_upserted',
      confirmation: {
        id: 'bcf_late',
        entryId: 'a_2',
        title: '确认执行',
        summary: '继续放行',
        confirmLabel: '确认',
        cancelLabel: '取消',
        status: 'pending',
        createdAt: 30,
      },
    });
    store.applyWsEvent({
      eventSeq: 5,
      type: 'butler_entry_patched',
      entryId: 'a_2',
      patch: {
        status: 'completed',
        liveStatus: null,
        completedAt: 40,
        steps: [
          {
            id: 'st1',
            toolName: 'izzy_query',
            label: '巡检',
            status: 'done',
            startedAt: 10,
            completedAt: 35,
          },
        ],
        entityRefs: [{ kind: 'workflow_run', id: 'wfr_2', title: '发布流', subtitle: '工作流' }],
      },
    });

    resolveHttp({ userEntry, assistantEntry: initialAssistant });
    await expect(promise).resolves.toBe(true);
    const finalState = useButlerStore.getState();
    const entry = finalState.entriesById['a_2'] as Extract<ButlerEntry, { role: 'assistant' }>;
    expect(entry.status).toBe('completed');
    expect(entry.bubbles[0]?.text).toBe('巡检完成。');
    expect(entry.steps).toHaveLength(1);
    expect(entry.entityRefs).toHaveLength(1);
    expect(entry.confirmations).toHaveLength(1);
    expect(finalState.isRunning).toBe(false);
    expect(finalState.activeEntryId).toBeNull();
  });
});
