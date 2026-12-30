import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ShareHeaderControls } from '../ShareHeaderControls';

describe('ShareHeaderControls', () => {
  it('renders a single share button when unshared with zero comments', () => {
    const html = renderToStaticMarkup(
      <ShareHeaderControls
        isShared={false}
        commentCount={0}
        unreadCount={0}
        commentsOpen={false}
        onOpenShare={vi.fn()}
        onToggleComments={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="分享"');
    expect(html).not.toContain('role="group"');
    expect(html).not.toContain('aria-label="评论');
  });

  it('renders a unified capsule with share settings and review comments when active', () => {
    const html = renderToStaticMarkup(
      <ShareHeaderControls
        isShared
        commentCount={4}
        unreadCount={2}
        commentsOpen
        onOpenShare={vi.fn()}
        onToggleComments={vi.fn()}
      />,
    );
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="分享与评论"');
    expect(html).toContain('aria-label="分享设置"');
    expect(html).toContain('aria-label="评论 4"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('>4<');
    expect(html).toContain('bg-success');
    expect(html).toContain('bg-primary-soft');
  });
});
