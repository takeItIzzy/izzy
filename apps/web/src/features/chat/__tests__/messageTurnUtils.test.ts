import { describe, expect, it } from 'vitest';
import type { TurnItem } from '@izzy/shared';
import {
  extractAgentCopyText,
  extractUserMessagesCopyText,
  formatRunningWorkDuration,
  formatWorkDuration,
} from '../messageTurnUtils';
import { partitionTurnSegments } from '../turnSegments';

describe('formatWorkDuration', () => {
  it('returns null when completedAt is missing or non-finite', () => {
    expect(formatWorkDuration(1_000, undefined)).toBeNull();
    expect(formatWorkDuration(Number.NaN, 2_000)).toBeNull();
    expect(formatWorkDuration(1_000, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('formats sub-minute durations in seconds with a 1s floor', () => {
    expect(formatWorkDuration(10_000, 10_000)).toBe('工作了 1s');
    expect(formatWorkDuration(10_000, 10_400)).toBe('工作了 1s');
    expect(formatWorkDuration(10_000, 9_000)).toBe('工作了 1s');
    expect(formatWorkDuration(10_000, 28_000)).toBe('工作了 18s');
    expect(formatWorkDuration(10_000, 69_400)).toBe('工作了 59s');
  });

  it('formats minute and hour durations cleanly', () => {
    expect(formatWorkDuration(0, 59_600)).toBe('工作了 1m');
    expect(formatWorkDuration(0, 60_000)).toBe('工作了 1m');
    expect(formatWorkDuration(0, 180_000)).toBe('工作了 3m');
    expect(formatWorkDuration(0, 3_600_000)).toBe('工作了 1h');
    expect(formatWorkDuration(0, 4_800_000)).toBe('工作了 1h 20m');
  });
});

describe('formatRunningWorkDuration', () => {
  it('returns null for non-finite timestamps', () => {
    expect(formatRunningWorkDuration(Number.NaN, 2_000)).toBeNull();
    expect(formatRunningWorkDuration(1_000, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('formats sub-minute durations with floor semantics and a 1s minimum', () => {
    expect(formatRunningWorkDuration(10_000, 9_000)).toBe('已工作 1s');
    expect(formatRunningWorkDuration(10_000, 10_000)).toBe('已工作 1s');
    expect(formatRunningWorkDuration(10_000, 10_999)).toBe('已工作 1s');
    expect(formatRunningWorkDuration(10_000, 28_900)).toBe('已工作 18s');
    expect(formatRunningWorkDuration(10_000, 69_999)).toBe('已工作 59s');
  });

  it('formats minute and hour durations cleanly', () => {
    expect(formatRunningWorkDuration(0, 60_000)).toBe('已工作 1m');
    expect(formatRunningWorkDuration(0, 180_000)).toBe('已工作 3m');
    expect(formatRunningWorkDuration(0, 3_600_000)).toBe('已工作 1h');
    expect(formatRunningWorkDuration(0, 4_800_000)).toBe('已工作 1h 20m');
  });
});

describe('extractUserMessagesCopyText', () => {
  it('joins non-empty messages and resolves inline mention tokens', () => {
    expect(
      extractUserMessagesCopyText(
        [{ text: '先处理 @[task:tsk_1]' }, { text: '   ' }, { text: '再补测试' }],
        (ref) => (ref.kind === 'task' && ref.id === 'tsk_1' ? '登录修复' : undefined),
      ),
    ).toBe('先处理 登录修复\n\n再补测试');
  });

  it('returns empty string for empty or attachment-only messages', () => {
    expect(extractUserMessagesCopyText([{ text: '' }, { text: '  ' }])).toBe('');
  });
});

describe('extractAgentCopyText', () => {
  it('prefers visible final assistant text over collapsed intermediate commentary', () => {
    const items: TurnItem[] = [
      { id: 'a1', seq: 1, type: 'assistant_text', text: '中间排查说明' },
      { id: 'r1', seq: 2, type: 'reasoning', text: 'thinking', durationMs: 20 },
      { id: 'a2', seq: 3, type: 'assistant_text', text: '最终答复第一段' },
    ];
    const { visibleSegments } = partitionTurnSegments(items, 'completed');
    expect(extractAgentCopyText(visibleSegments, items)).toBe('最终答复第一段');
  });

  it('joins multiple visible assistant blocks and falls back to all items when needed', () => {
    const visibleItems: TurnItem[] = [
      { id: 'a1', seq: 1, type: 'assistant_text', text: '第一部分' },
      { id: 'a2', seq: 2, type: 'assistant_text', text: '第二部分' },
    ];
    const runningSegments = partitionTurnSegments(visibleItems, 'running').visibleSegments;
    expect(extractAgentCopyText(runningSegments, visibleItems)).toBe('第一部分\n\n第二部分');

    const fallbackItems: TurnItem[] = [
      { id: 'a1', seq: 1, type: 'assistant_text', text: '回退正文' },
    ];
    expect(extractAgentCopyText([], fallbackItems)).toBe('回退正文');

    const traceOnly: TurnItem[] = [
      { id: 'r1', seq: 1, type: 'reasoning', text: 'only reasoning', durationMs: 10 },
    ];
    expect(extractAgentCopyText([], traceOnly)).toBe('');
  });
});
