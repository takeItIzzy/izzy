import { describe, expect, it } from 'vitest';
import { matchesAnchorHint } from '../runtime/anchorMatch';

const makeEl = (tagName: string, textContent: string) =>
  ({ tagName, textContent }) as unknown as Element;

describe('matchesAnchorHint', () => {
  it('accepts stable #id matches when tag matches even if text changed, rejecting tag mismatch', () => {
    expect(
      matchesAnchorHint(makeEl('BUTTON', '全新文案'), '#cta', {
        expectedTagName: 'button',
        expectedTextExcerpt: '旧文案',
      }),
    ).toBe(true);
    expect(
      matchesAnchorHint(makeEl('DIV', '旧文案'), '#cta', {
        expectedTagName: 'button',
        expectedTextExcerpt: '旧文案',
      }),
    ).toBe(false);
  });

  it('allows dynamic counter updates on fragile :nth-of-type selectors while rejecting unrelated replacements', () => {
    const fragileSel = 'section > div:nth-of-type(2) > button:nth-of-type(1)';
    expect(
      matchesAnchorHint(makeEl('BUTTON', '点击计数：3'), fragileSel, {
        expectedTagName: 'button',
        expectedTextExcerpt: '点击计数：0',
      }),
    ).toBe(true);
    expect(
      matchesAnchorHint(makeEl('TH', '嵌套 iframe'), fragileSel, {
        expectedTagName: 'th',
        expectedTextExcerpt: '预期行为',
      }),
    ).toBe(false);
  });
});
