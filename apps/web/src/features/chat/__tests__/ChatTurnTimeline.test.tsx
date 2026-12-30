import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ChatTurnTimeline,
  computeTimelineTargetScrollTop,
  formatTurnTimelinePreview,
} from '../ChatTurnTimeline';

describe('formatTurnTimelinePreview', () => {
  it('collapses multiline and extra whitespace from user prompts', () => {
    expect(formatTurnTimelinePreview('  第一行   测试 \n\n  第二行\t内容  ', [])).toBe(
      '第一行 测试 第二行 内容',
    );
  });

  it('falls back to the first attachment name when prompt text is blank', () => {
    expect(formatTurnTimelinePreview('   \n\t ', ['architecture.md', 'diagram.png'])).toBe(
      'architecture.md',
    );
  });

  it('falls back to a placeholder label when both text and attachments are empty', () => {
    expect(formatTurnTimelinePreview('   ', [])).toBe('空消息');
  });
});

describe('computeTimelineTargetScrollTop', () => {
  it('returns null when the rail is not scrollable', () => {
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 0,
        clientHeight: 400,
        scrollHeight: 380,
        itemTop: 20,
        itemHeight: 10,
      }),
    ).toBeNull();
  });

  it('returns null when the active tick is already inside the comfortable visible band', () => {
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 100,
        clientHeight: 300,
        scrollHeight: 800,
        itemTop: 180,
        itemHeight: 10,
      }),
    ).toBeNull();
  });

  it('scrolls up with padding when the active tick is above the visible band and clamps at 0', () => {
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 200,
        clientHeight: 300,
        scrollHeight: 800,
        itemTop: 100,
        itemHeight: 10,
      }),
    ).toBe(72);
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 50,
        clientHeight: 300,
        scrollHeight: 800,
        itemTop: 10,
        itemHeight: 10,
      }),
    ).toBe(0);
  });

  it('scrolls down with padding when the active tick is below the visible band and clamps at maxScrollTop', () => {
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 100,
        clientHeight: 300,
        scrollHeight: 800,
        itemTop: 420,
        itemHeight: 10,
      }),
    ).toBe(158);
    expect(
      computeTimelineTargetScrollTop({
        scrollTop: 200,
        clientHeight: 300,
        scrollHeight: 800,
        itemTop: 790,
        itemHeight: 10,
      }),
    ).toBe(500);
  });
});

describe('ChatTurnTimeline SSR layout and labels', () => {
  it('renders a bounded flex-col rail scroller and uses item.seq in aria-label', () => {
    const html = renderToStaticMarkup(
      <ChatTurnTimeline
        items={[
          { id: 'trn_56', seq: 56, preview: '第 56 轮' },
          { id: 'trn_57', seq: 57, preview: '第 57 轮' },
        ]}
        activeTurnId="trn_57"
        onSelectTurn={() => {}}
      />,
    );

    const navTag = html.match(/<nav[^>]*aria-label="对话时间线"[^>]*>/)?.[0] ?? '';
    expect(navTag).toContain('flex-col');
    expect(navTag).toContain('justify-center');

    const scrollerTag = html.match(/<div[^>]*data-timeline-scroller="true"[^>]*>/)?.[0] ?? '';
    expect(scrollerTag).toContain('min-h-0');
    expect(scrollerTag).toContain('overflow-y-auto');

    expect(html).toContain('aria-label="跳转到第 56 轮：第 56 轮"');
    expect(html).toContain('aria-label="跳转到第 57 轮：第 57 轮"');
    expect(html).not.toContain('跳转到第 1 轮');
  });
});
