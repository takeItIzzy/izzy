import { describe, expect, it } from 'vitest';
import {
  extractMentionIds,
  formatMentionsAsPlainText,
  hasNonEmptyMentionOrText,
  parseMentionSegments,
  serializeMentionToken,
} from '../domain/mention';

describe('inline mention protocol codec', () => {
  it('round-trips serialized task tokens and parses mixed or adjacent segments', () => {
    const t1 = serializeMentionToken('task', 'tsk_alpha1');
    const t2 = serializeMentionToken('task', 'tsk_beta2');
    expect(t1).toBe('@[task:tsk_alpha1]');

    const input = `请处理 ${t1}${t2} 并补充测试`;
    expect(parseMentionSegments(input)).toEqual([
      { type: 'text', value: '请处理 ' },
      { type: 'mention', kind: 'task', id: 'tsk_alpha1' },
      { type: 'mention', kind: 'task', id: 'tsk_beta2' },
      { type: 'text', value: ' 并补充测试' },
    ]);
  });

  it('ignores email addresses and unsupported or malformed tokens', () => {
    const input = 'Contact foo@bar.com @[unknown:abc_123] @[task:x] @[task:valid_1]';
    expect(parseMentionSegments(input)).toEqual([
      { type: 'text', value: 'Contact foo@bar.com @[unknown:abc_123] @[task:x] ' },
      { type: 'mention', kind: 'task', id: 'valid_1' },
    ]);
    expect(extractMentionIds(input, 'task')).toEqual(['valid_1']);
  });

  it('deduplicates extracted IDs while preserving first-appearance order', () => {
    const input = '@[task:tsk_b] then @[task:tsk_a] and again @[task:tsk_b]';
    expect(extractMentionIds(input, 'task')).toEqual(['tsk_b', 'tsk_a']);
    expect(extractMentionIds('plain text only', 'task')).toEqual([]);
  });

  it('evaluates non-empty content for mention-only and whitespace-only strings', () => {
    expect(hasNonEmptyMentionOrText('')).toBe(false);
    expect(hasNonEmptyMentionOrText('   \n\t  ')).toBe(false);
    expect(hasNonEmptyMentionOrText('@[task:tsk_123]')).toBe(true);
    expect(hasNonEmptyMentionOrText('hello')).toBe(true);
  });

  it('formats mentions into readable text and preserves raw token on unresolved fallback', () => {
    const input = '先看 @[task:tsk_1] 和 @[task:tsk_missing]';
    expect(
      formatMentionsAsPlainText(input, (ref) =>
        ref.id === 'tsk_1' ? '多语言本地化支持' : undefined,
      ),
    ).toBe('先看 多语言本地化支持 和 @[task:tsk_missing]');
  });
});
