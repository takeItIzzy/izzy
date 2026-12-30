import { describe, expect, it } from 'vitest';
import { detectMentionTriggerBeforeText } from '../mentionDom';

describe('detectMentionTriggerBeforeText', () => {
  it('triggers at start of line with empty or populated query', () => {
    expect(detectMentionTriggerBeforeText('@')).toEqual({ startOffset: 0, query: '' });
    expect(detectMentionTriggerBeforeText('@fix')).toEqual({ startOffset: 0, query: 'fix' });
    expect(detectMentionTriggerBeforeText('@任务看板')).toEqual({
      startOffset: 0,
      query: '任务看板',
    });
  });

  it('triggers after ASCII whitespace, tabs, newlines, or CJK followed by space', () => {
    expect(detectMentionTriggerBeforeText('please @')).toEqual({ startOffset: 7, query: '' });
    expect(detectMentionTriggerBeforeText('please @tsk_1234')).toEqual({
      startOffset: 7,
      query: 'tsk_1234',
    });
    expect(detectMentionTriggerBeforeText('line1\n@next')).toEqual({
      startOffset: 6,
      query: 'next',
    });
    expect(detectMentionTriggerBeforeText('请查看 @需求')).toEqual({
      startOffset: 4,
      query: '需求',
    });
  });

  it('ignores emails, embedded @, whitespace after @, and consecutive @', () => {
    expect(detectMentionTriggerBeforeText('user@example.com')).toBeNull();
    expect(detectMentionTriggerBeforeText('foo@bar')).toBeNull();
    expect(detectMentionTriggerBeforeText('请看@任务')).toBeNull();
    expect(detectMentionTriggerBeforeText('@ after')).toBeNull();
    expect(detectMentionTriggerBeforeText('@@dup')).toBeNull();
    expect(detectMentionTriggerBeforeText('plain text')).toBeNull();
  });
});
