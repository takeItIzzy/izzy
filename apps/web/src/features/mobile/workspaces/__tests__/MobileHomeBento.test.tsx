import type { Workspace } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AttentionWorkspaceItem } from '../attentionSelector';
import { MobileHeroAuraCarousel, MobileHomeBentoRow } from '../MobileHomeBento';

function makeItem(id: string, title: string): AttentionWorkspaceItem {
  const workspace: Workspace = {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
  return {
    workspace,
    info: { level: 'unread', rank: 4, label: '已完成' },
    preview: `Preview ${title}`,
    targetSessionId: `ses_${id}`,
    targetWorkflowRunId: null,
    sessionCount: 1,
  };
}

describe('MobileHeroAuraCarousel', () => {
  it('renders carousel hooks and active dot markers cleanly in SSR', () => {
    const html = renderToStaticMarkup(
      <MobileHeroAuraCarousel
        directoriesById={{}}
        items={[makeItem('ws_a', 'Workspace A'), makeItem('ws_b', 'Workspace B')]}
        onOpenItem={vi.fn()}
      />,
    );

    expect(html).toContain('data-mobile-hero-carousel="true"');
    expect(html).toContain('data-hero-idx="0"');
    expect(html).toContain('data-hero-idx="1"');
    expect(html).toContain('data-mobile-hero-dots="true"');

    const dotTags = html.match(/<span[^>]*data-hero-dot-active="[^"]*"[^>]*>/g) ?? [];
    expect(dotTags).toHaveLength(2);
    expect(dotTags[0]).toContain('data-hero-dot-active="true"');
    expect(dotTags[1]).toContain('data-hero-dot-active="false"');
  });
});

describe('MobileHomeBentoRow', () => {
  it('replaces the recent artifact card with a label-free 7-day session trend card showing only today count and canvas', () => {
    const html = renderToStaticMarkup(
      <MobileHomeBentoRow
        dailyActivity={[
          { date: '2026-12-17', sessionCount: 1 },
          { date: '2026-12-18', sessionCount: 3 },
          { date: '2026-12-19', sessionCount: 2 },
          { date: '2026-12-20', sessionCount: 4 },
          { date: '2026-12-21', sessionCount: 3 },
          { date: '2026-12-22', sessionCount: 6 },
          { date: '2026-12-23', sessionCount: 5 },
        ]}
        onQuickChat={vi.fn()}
      />,
    );

    expect(html).toContain('快速对话');
    expect(html).toContain('data-mobile-session-trend-card="true"');
    expect(html).toContain('<canvas');
    expect(html).toContain('data-session-activity-today="5"');
    expect(html).toContain('aria-label="近 7 日活跃会话趋势，今日 5 个"');
    expect(html).not.toContain('最新产物');
    expect(html).not.toContain('查看最新产物');
    expect(html).not.toContain('2026-12-23');
    // Trend card itself uses canvas, contains no inline SVG, and shows only the corner numeral "5"
    const trendCardMatch = html.match(
      /data-mobile-session-trend-card="true"[\s\S]*?<\/div><\/div><\/div>/,
    );
    expect(trendCardMatch).not.toBeNull();
    const trendCardMarkup = trendCardMatch?.[0] ?? '';
    expect(trendCardMarkup).not.toContain('<svg');
    const visibleText = trendCardMarkup
      .replace(/<[^>]+>/g, '')
      .replace(/^data-mobile-session-trend-card="true"[^>]*>/, '')
      .trim();
    expect(visibleText).toBe('5');
  });
});
