import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const lostState = vi.hoisted(() => ({ lostKinds: new Set<string>() }));

vi.mock('@/features/workspaces/badges/badgeRenderer', () => ({
  attachBadgeCanvas: (kind: string) => !lostState.lostKinds.has(kind),
  detachBadgeCanvas: () => {},
  isBadgeContextLost: (kind: string) => lostState.lostKinds.has(kind),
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
    lostState.lostKinds.clear();
  });

  it('renders badge slot spans without fallback svg icons when all badges are healthy', () => {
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
    expect(html).not.toContain('translate-y-[2px]');
    expect(html).toContain('width:64px;height:64px');
  });

  it('falls back only the three WebGL badges while keeping bot slot on WebGL context loss', () => {
    lostState.lostKinds.add('workspace');
    lostState.lostKinds.add('tasks');
    lostState.lostKinds.add('workflows');
    const html = renderToStaticMarkup(
      <MobileBottomTabBar
        activeTab="workspaces"
        hasAttention={false}
        onSelectTab={() => {}}
        onOpenButler={() => {}}
      />,
    );

    expect(html.match(/<svg/g)?.length).toBe(3);
    const butlerMarkup = html.slice(html.indexOf('data-mobile-butler-btn=""'));
    expect(butlerMarkup).toContain('width:64px;height:64px');
    expect(butlerMarkup).not.toContain('<svg');
  });

  it('renders four clean fallback icons without canvas elements when all contexts are unavailable', () => {
    lostState.lostKinds.add('workspace');
    lostState.lostKinds.add('tasks');
    lostState.lostKinds.add('workflows');
    lostState.lostKinds.add('bot');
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
