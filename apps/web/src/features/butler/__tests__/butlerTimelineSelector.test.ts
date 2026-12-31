import type { ButlerEntry } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  buildButlerVirtualItems,
  estimateButlerEntryHeight,
  formatButlerDateLabel,
} from '../butlerTimelineSelector';

describe('butlerTimelineSelector', () => {
  it('groups entries into local day dividers with stable keys', () => {
    const now = new Date(2026, 11, 22, 15, 0, 0).getTime();
    const yesterday = new Date(2026, 11, 21, 10, 0, 0).getTime();
    const older = new Date(2026, 11, 10, 9, 0, 0).getTime();

    const entries: Record<string, ButlerEntry> = {
      e1: { id: 'e1', seq: 1, role: 'user', text: '1', createdAt: older },
      e2: { id: 'e2', seq: 2, role: 'user', text: '2', createdAt: yesterday },
      e3: { id: 'e3', seq: 3, role: 'user', text: '3', createdAt: now - 1000 },
      e4: { id: 'e4', seq: 4, role: 'user', text: '4', createdAt: now },
    };

    const items = buildButlerVirtualItems(['e1', 'e2', 'e3', 'e4'], entries, now);
    expect(items.map((it) => it.kind)).toEqual([
      'date_divider',
      'entry',
      'date_divider',
      'entry',
      'date_divider',
      'entry',
      'entry',
    ]);
    expect(items[0]).toEqual({ kind: 'date_divider', key: 'day:2026-12-10', label: '12 月 10 日' });
    expect(items[2]).toEqual({ kind: 'date_divider', key: 'day:2026-12-21', label: '昨天' });
    expect(items[4]).toEqual({ kind: 'date_divider', key: 'day:2026-12-22', label: '今天' });
    expect(formatButlerDateLabel(new Date(2025, 0, 5).getTime(), now)).toBe('2025 年 1 月 5 日');
  });

  it('inserts an unread_divider immediately before unreadDividerEntryId after any date divider', () => {
    const now = new Date(2026, 11, 22, 15, 0, 0).getTime();
    const entries: Record<string, ButlerEntry> = {
      e1: { id: 'e1', seq: 1, role: 'user', text: '1', createdAt: now - 1000 },
      e2: { id: 'e2', seq: 2, role: 'user', text: '2', createdAt: now },
    };

    const items = buildButlerVirtualItems(['e1', 'e2'], entries, now, 'e1');
    expect(items.map((it) => it.kind)).toEqual([
      'date_divider',
      'unread_divider',
      'entry',
      'entry',
    ]);
    expect(items[1]).toEqual({ kind: 'unread_divider', key: 'unread:e1' });
  });

  it('skips empty settled assistant entries while keeping running and non-empty entries', () => {
    const now = new Date(2026, 11, 22, 15, 0, 0).getTime();
    const baseAssistant = {
      role: 'assistant' as const,
      segmentId: 'bseg_1',
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high' as const,
      bubbles: [],
      steps: [],
      entityRefs: [],
      confirmations: [],
      createdAt: now,
    };
    const entries: Record<string, ButlerEntry> = {
      u1: { id: 'u1', seq: 1, role: 'user', text: '1', createdAt: now },
      emptyDone: { ...baseAssistant, id: 'emptyDone', seq: 2, status: 'completed' },
      u2: { id: 'u2', seq: 3, role: 'user', text: '2', createdAt: now },
      runningEmpty: { ...baseAssistant, id: 'runningEmpty', seq: 4, status: 'running' },
      withBubble: {
        ...baseAssistant,
        id: 'withBubble',
        seq: 5,
        status: 'completed',
        bubbles: [{ id: 'b1', text: '回复' }],
      },
    };

    const items = buildButlerVirtualItems(
      ['u1', 'emptyDone', 'u2', 'runningEmpty', 'withBubble'],
      entries,
      now,
    );
    expect(items.filter((i) => i.kind === 'entry').map((i) => i.entryId)).toEqual([
      'u1',
      'u2',
      'runningEmpty',
      'withBubble',
    ]);
  });

  it('computes estimatedHeight for user entries and assistant entity refs by kind', () => {
    const now = new Date(2026, 11, 22, 15, 0, 0).getTime();
    const userEntry: ButlerEntry = { id: 'u1', seq: 1, role: 'user', text: 'hi', createdAt: now };
    const assistantEntry: ButlerEntry = {
      id: 'a1',
      seq: 2,
      role: 'assistant',
      segmentId: 'bseg_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      bubbles: [{ id: 'b1', text: '巡检结果' }],
      steps: [],
      entityRefs: [
        { kind: 'artifact', id: 'a_html', title: 'r.html', subtitle: '', artifactKind: 'html' },
        { kind: 'artifact', id: 'a_img', title: 'i.png', subtitle: '', artifactKind: 'image' },
        { kind: 'artifact', id: 'a_vid', title: 'v.mp4', subtitle: '', artifactKind: 'video' },
        { kind: 'artifact', id: 'a_md', title: 'm.md', subtitle: '', artifactKind: 'markdown' },
        { kind: 'artifact', id: 'a_unknown', title: 'u.md', subtitle: '' },
        { kind: 'workflow_run', id: 'wfr_1', title: 'WF', subtitle: '' },
        { kind: 'session', id: 'ses_1', title: 'S', subtitle: '' },
        { kind: 'task', id: 'tsk_1', title: 'T', subtitle: '' },
      ],
      confirmations: [],
      status: 'completed',
      createdAt: now,
    };

    expect(estimateButlerEntryHeight(userEntry)).toBe(112);
    expect(estimateButlerEntryHeight(assistantEntry)).toBe(
      112 + 360 + 240 + 240 + 76 + 76 + 140 + 92 + 92,
    );

    const items = buildButlerVirtualItems(['u1', 'a1'], { u1: userEntry, a1: assistantEntry }, now);
    const entryItems = items.filter((it) => it.kind === 'entry');
    expect(entryItems.map((it) => it.estimatedHeight)).toEqual([
      112,
      112 + 360 + 240 + 240 + 76 + 76 + 140 + 92 + 92,
    ]);
  });
});
