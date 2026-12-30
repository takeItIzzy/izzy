import { describe, expect, it } from 'vitest';
import { findNodeOffset, resolveOffsetRange } from '../textAnchor';

describe('TextQuoteAnchor pure resolution & binary search', () => {
  it('takes the O(1) exact offset fast path when text has not shifted', () => {
    const full = 'Alpha beta gamma delta beta.';
    const res = resolveOffsetRange(full, {
      quote: 'beta',
      prefix: 'Alpha ',
      suffix: ' gamma',
      startOffset: 6,
      endOffset: 10,
    });
    expect(res).toEqual({ start: 6, end: 10 });
  });

  it('disambiguates duplicate quotes via prefix/suffix scoring when offsets shift', () => {
    const full = 'Intro added. First target here. Middle spacer. Second target there.';
    // Original capture was around the second "target" before "Intro added. " shifted offsets by 13 chars
    const res = resolveOffsetRange(full, {
      quote: 'target',
      prefix: 'Second ',
      suffix: ' there.',
      startOffset: 3,
      endOffset: 9,
    });
    expect(res).toEqual({
      start: full.indexOf('Second target') + 'Second '.length,
      end: full.indexOf('Second target') + 'Second target'.length,
    });
  });

  it('returns null safely when quote is no longer present', () => {
    const res = resolveOffsetRange('unrelated content', {
      quote: 'missing phrase',
      prefix: '',
      suffix: '',
      startOffset: 0,
      endOffset: 14,
    });
    expect(res).toBeNull();
  });

  it('binary searches multi-node start/end offsets cleanly including boundary conditions', () => {
    // Nodes: ["Hello", " world", "!"] -> starts: [0, 5, 11], lengths: [5, 6, 1]
    const starts = [0, 5, 11];
    const lengths = [5, 6, 1];

    expect(findNodeOffset(starts, lengths, 0, false)).toEqual({ nodeIndex: 0, offset: 0 });
    // Start at exact boundary 5 belongs to start of node 1
    expect(findNodeOffset(starts, lengths, 5, false)).toEqual({ nodeIndex: 1, offset: 0 });
    // End at exact boundary 5 stays at end of node 0
    expect(findNodeOffset(starts, lengths, 5, true)).toEqual({ nodeIndex: 0, offset: 5 });
    // End at exact total end 12 stays at end of node 2
    expect(findNodeOffset(starts, lengths, 12, true)).toEqual({ nodeIndex: 2, offset: 1 });
    // Empty nodes
    expect(findNodeOffset([], [], 0, false)).toBeNull();
  });
});
