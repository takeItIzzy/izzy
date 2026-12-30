import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  computeNextThumbState,
  SegmentedTabButton,
  SegmentedTabsGroup,
  type SegmentedThumbRect,
  type SegmentedThumbState,
} from '../SegmentedTabs';

const RECT_A: SegmentedThumbRect = {
  left: 2,
  top: 2,
  width: 60,
  height: 24,
  borderRadius: '9999px',
};

const RECT_B: SegmentedThumbRect = {
  left: 64,
  top: 2,
  width: 48,
  height: 24,
  borderRadius: '9999px',
};

describe('computeNextThumbState', () => {
  it('places thumb without sliding on initial mount', () => {
    const next = computeNextThumbState(null, RECT_A, {
      sameElement: false,
      fromResize: false,
    });
    expect(next).toEqual({ ...RECT_A, visible: true, animatePosition: false });
  });

  it('slides smoothly when switching from one visible tab to another', () => {
    const prev: SegmentedThumbState = { ...RECT_A, visible: true, animatePosition: false };
    const next = computeNextThumbState(prev, RECT_B, {
      sameElement: false,
      fromResize: false,
    });
    expect(next).toEqual({ ...RECT_B, visible: true, animatePosition: true });
  });

  it('disables slide animation on resize of the same active tab', () => {
    const prev: SegmentedThumbState = { ...RECT_B, visible: true, animatePosition: true };
    const next = computeNextThumbState(prev, RECT_B, {
      sameElement: true,
      fromResize: true,
    });
    expect(next).toEqual({ ...RECT_B, visible: true, animatePosition: false });
  });

  it('preserves reference when geometry and state are unchanged', () => {
    const prev: SegmentedThumbState = { ...RECT_B, visible: true, animatePosition: true };
    const next = computeNextThumbState(prev, RECT_B, {
      sameElement: true,
      fromResize: false,
    });
    expect(next).toBe(prev);
  });

  it('keeps last geometry while fading out when active tab is cleared', () => {
    const prev: SegmentedThumbState = { ...RECT_B, visible: true, animatePosition: true };
    const hidden = computeNextThumbState(prev, null, {
      sameElement: false,
      fromResize: false,
    });
    expect(hidden).toEqual({ ...RECT_B, visible: false, animatePosition: false });
    expect(
      computeNextThumbState(hidden, null, {
        sameElement: false,
        fromResize: false,
      }),
    ).toBe(hidden);
  });

  it('reappears in place without sliding after being hidden', () => {
    const hidden: SegmentedThumbState = { ...RECT_B, visible: false, animatePosition: false };
    const next = computeNextThumbState(hidden, RECT_A, {
      sameElement: false,
      fromResize: false,
    });
    expect(next).toEqual({ ...RECT_A, visible: true, animatePosition: false });
  });
});

describe('SegmentedTabs SSR rendering', () => {
  it('renders auto-measured mode with active marker and static SSR thumb fallback', () => {
    const html = renderToStaticMarkup(
      <SegmentedTabsGroup size="sm" aria-label="评论筛选">
        <SegmentedTabButton size="sm" active>
          未处理
        </SegmentedTabButton>
        <SegmentedTabButton size="sm">全部</SegmentedTabButton>
      </SegmentedTabsGroup>,
    );

    expect(html).toContain('data-segmented-tab=""');
    expect(html).toContain('data-segmented-active="true"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('[background:var(--ds-segmented-thumb-bg)]');
  });

  it('renders indexed slider fallback when activeIndex and tabCount are provided', () => {
    const html = renderToStaticMarkup(
      <SegmentedTabsGroup activeIndex={1} tabCount={3} aria-label="筛选">
        <SegmentedTabButton sliding active={false}>
          A
        </SegmentedTabButton>
        <SegmentedTabButton sliding active>
          B
        </SegmentedTabButton>
        <SegmentedTabButton sliding active={false}>
          C
        </SegmentedTabButton>
      </SegmentedTabsGroup>,
    );

    expect(html).toContain('data-segmented-slider=""');
    expect(html).toContain('transform:translateX(100%)');
  });
});
