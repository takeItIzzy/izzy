import { renderToStaticMarkup } from 'react-dom/server';
import { Workflow } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { Button } from '@/components/ui/button';
import { SessionStatusCard } from '../SessionStatusCard';

const noop = () => {};

describe('SessionStatusCard', () => {
  it('renders semantic article, running AuraOrbLoader badge, directory pill, title, preview, and footer meta', () => {
    const html = renderToStaticMarkup(
      <SessionStatusCard
        auraId="test-running"
        status="running"
        statusLabel="运行中"
        directoryLabel="acme-backend"
        title="核对近期同步消息"
        preview="拉取最近 7 天讨论并对比代码"
        footerMeta="2 会话"
        onClick={noop}
      />,
    );

    expect(html.startsWith('<article')).toBe(true);
    expect(html).toContain('data-session-status-card="running"');
    expect(html).toContain('data-aura-surface="running"');
    expect(html).toContain('data-aura-orb="dot"');
    expect(html).toContain('size-2.5');
    expect(html).toContain('运行中');
    expect(html).toContain('acme-backend');
    expect(html).toContain('核对近期同步消息');
    expect(html).toContain('拉取最近 7 天讨论并对比代码');
    expect(html).toContain('2 会话');
  });

  it('uses success badge styling for done status and keeps buttons unnested when trailingAction is provided', () => {
    const html = renderToStaticMarkup(
      <SessionStatusCard
        auraId="test-done"
        status="done"
        statusLabel="已完成"
        directoryLabel="izzy"
        title="会话标题"
        trailingAction={
          <Button type="button" variant="ghost" size="icon-xs" aria-label="查看工作流执行状态">
            <Workflow className="size-3.5" />
          </Button>
        }
        onClick={noop}
      />,
    );

    expect(html).toContain('data-session-status-card="done"');
    expect(html).toContain('bg-success-soft text-success');
    expect(html).toContain('data-card-primary-trigger="true"');
    expect(html).toContain('after:inset-0');
    expect(html).toContain('relative z-20 shrink-0');

    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const btn of buttons) {
      expect(btn.match(/<button/g)).toHaveLength(1);
    }
  });

  it('renders plain heading text without a button when onClick is omitted', () => {
    const html = renderToStaticMarkup(
      <SessionStatusCard
        auraId="test-static"
        status="neutral"
        statusLabel="已归档"
        title="已归档会话"
      />,
    );

    expect(html).toContain('data-session-status-card="neutral"');
    expect(html).toContain('已归档会话');
    expect(html).not.toContain('<button');
  });
});
