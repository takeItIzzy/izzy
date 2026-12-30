import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lostState = vi.hoisted(() => ({ lost: false }));

vi.mock('@/features/workspaces/badges/badgeRenderer', () => ({
  attachBadgeCanvas: () => !lostState.lost,
  detachBadgeCanvas: () => {},
  isBadgeContextLost: () => lostState.lost,
  onBadgeContextLost: () => () => {},
  onBadgeContextRestored: () => () => {},
  setBadgeVisible: () => {},
  setBotBadgeUnread: () => {},
  setBotBadgeWorking: () => {},
  triggerBadgeSpin: () => {},
}));

import { MobileBottomTabBar } from '../MobileBottomTabBar';

describe('MobileBottomTabBar', () => {
  afterEach(() => {
    lostState.lost = false;
  });

  it('renders badge slot spans without fallback svg icons when WebGL is healthy', () => {
    lostState.lost = false;
    const html = renderToStaticMarkup(
      <MobileBottomTabBar
        activeTab="workspaces"
        hasAttention={false}
        onSelectTab={() => {}}
        onOpenButler={() => {}}
      />,
    );

    expect(html).not.toContain('<svg');
    expect(html).toContain('工作区');
    expect(html).toContain('任务');
    expect(html).toContain('工作流');
    expect(html).toContain('data-mobile-butler-btn=""');
  });

  it('renders clean fallback icons without canvas elements when WebGL context is lost', () => {
    lostState.lost = true;
    const html = renderToStaticMarkup(
      <MobileBottomTabBar
        activeTab="workspaces"
        hasAttention={false}
        onSelectTab={() => {}}
        onOpenButler={() => {}}
      />,
    );

    expect(html).not.toContain('<canvas');
    expect(html.match(/<svg/g)?.length).toBe(4);
  });
});
