import { useEffect, useRef, useState } from 'react';
import { Bot, Boxes, ListTodo, Workflow } from 'lucide-react';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import { Button } from '@/components/ui/button';
import {
  attachBadgeCanvas,
  detachBadgeCanvas,
  isBadgeContextLost,
  onBadgeContextLost,
  onBadgeContextRestored,
  setBadgeVisible,
  setBotBadgeUnread,
  setBotBadgeWorking,
  triggerBadgeSpin,
  type BadgeKind,
} from '@/features/workspaces/badges/badgeRenderer';
import { cn } from '@/lib/utils';
import type { MobilePrimaryTab } from '../navigation/mobileRouteTypes';

const BADGE_DOME_CLASS: Record<BadgeKind, string> = {
  workspace:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-ws-dome-1)_0%,var(--ds-badge-ws-dome-2)_65%,transparent_100%)]',
  tasks:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-tasks-dome-1)_0%,var(--ds-badge-tasks-dome-2)_65%,transparent_100%)]',
  workflows:
    '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-wf-dome-1)_0%,var(--ds-badge-wf-dome-2)_65%,transparent_100%)]',
  bot: '[background:radial-gradient(ellipse_at_50%_100%,var(--ds-badge-bot-dome-1)_0%,var(--ds-badge-bot-dome-2)_65%,transparent_100%)]',
};

const FALLBACK_ICONS: Record<BadgeKind, typeof Boxes> = {
  workspace: Boxes,
  tasks: ListTodo,
  workflows: Workflow,
  bot: Bot,
};

function TabBadgeCanvas({
  kind,
  active,
  unread = false,
  size = 34,
  showShadow,
}: {
  readonly kind: BadgeKind;
  readonly active: boolean;
  readonly unread?: boolean;
  readonly size?: number;
  readonly showShadow?: boolean;
}) {
  const slotRef = useRef<HTMLSpanElement>(null);
  const renderActive = useRenderActive();
  const [contextLost, setContextLost] = useState(() => isBadgeContextLost(kind));

  useEffect(() => {
    const unsubLost = onBadgeContextLost((lostKind) => {
      if (lostKind === kind) setContextLost(true);
    });
    const unsubRestored = onBadgeContextRestored((restoredKind) => {
      if (restoredKind === kind) setContextLost(false);
    });
    return () => {
      unsubLost();
      unsubRestored();
    };
  }, [kind]);

  useEffect(() => {
    if (contextLost) return;
    const slot = slotRef.current;
    if (!slot) return;
    if (!attachBadgeCanvas(kind, slot, { cssSize: size, showShadow })) {
      setContextLost(true);
      return;
    }
    return () => {
      detachBadgeCanvas(kind, slot);
    };
  }, [kind, size, showShadow, contextLost]);

  useEffect(() => {
    setBadgeVisible(kind, renderActive && !contextLost);
  }, [kind, renderActive, contextLost]);

  if (contextLost) {
    const Icon = FALLBACK_ICONS[kind];
    return (
      <span
        key="fallback"
        style={{ width: size, height: size }}
        className={cn(
          'pointer-events-none flex shrink-0 items-center justify-center motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out',
          unread
            ? 'text-primary-text'
            : active
              ? 'text-primary-text motion-safe:-translate-y-0.5 motion-safe:scale-105'
              : 'text-muted-foreground',
        )}
      >
        <Icon className="size-5" />
      </span>
    );
  }

  return (
    <span
      key="canvas"
      ref={slotRef}
      style={{ width: size, height: size }}
      className={cn(
        'pointer-events-none block shrink-0 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out [&_canvas]:block [&_canvas]:size-full',
        active && 'motion-safe:-translate-y-0.5 motion-safe:scale-105',
      )}
    />
  );
}

export interface MobileBottomTabBarProps {
  readonly activeTab: MobilePrimaryTab;
  readonly hasAttention: boolean;
  readonly butlerActive?: boolean;
  readonly butlerRunning?: boolean;
  readonly butlerUnread?: boolean;
  readonly onSelectTab: (tab: MobilePrimaryTab) => void;
  readonly onOpenButler?: () => void;
}

export function MobileBottomTabBar({
  activeTab,
  hasAttention,
  butlerActive = false,
  butlerRunning = false,
  butlerUnread = false,
  onSelectTab,
  onOpenButler,
}: MobileBottomTabBarProps) {
  useEffect(() => {
    setBotBadgeWorking(butlerRunning);
    return () => {
      setBotBadgeWorking(false);
    };
  }, [butlerRunning]);

  useEffect(() => {
    setBotBadgeUnread(butlerUnread);
    return () => {
      setBotBadgeUnread(false);
    };
  }, [butlerUnread]);
  const tabs: readonly {
    readonly id: MobilePrimaryTab;
    readonly kind: BadgeKind;
    readonly label: string;
  }[] = [
    { id: 'workspaces', kind: 'workspace', label: '工作区' },
    { id: 'tasks', kind: 'tasks', label: '任务' },
    { id: 'workflows', kind: 'workflows', label: '工作流' },
  ];
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab),
  );

  return (
    <div className="pointer-events-none absolute right-3.5 bottom-[max(16px,env(safe-area-inset-bottom,0px))] left-3.5 z-15 flex items-center gap-2.5">
      <nav
        aria-label="主导航"
        className="pointer-events-auto relative grid h-[68px] min-w-0 flex-1 grid-cols-3 items-center overflow-hidden rounded-[26px] [background:var(--ds-mobile-dock-bg)] p-1.5 [box-shadow:var(--ds-mobile-dock-shadow)] backdrop-blur-2xl backdrop-saturate-180"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-1.5">
          <div
            className="h-full w-1/3 rounded-[20px] [box-shadow:var(--ds-mobile-dock-lens-shadow)] motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              transform: `translateX(${activeIndex * 100}%)`,
              background:
                'linear-gradient(180deg, var(--ds-mobile-dock-lens-1) 0%, var(--ds-mobile-dock-lens-2) 100%)',
            }}
          />
        </div>

        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              type="button"
              variant="ghost"
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                triggerBadgeSpin(tab.kind);
                onSelectTab(tab.id);
              }}
              className={cn(
                'relative z-1 flex h-[56px] w-full flex-col items-center justify-center gap-0.5 rounded-[20px] border-0 bg-transparent p-0 shadow-none hover:bg-transparent active:translate-y-0',
                active ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {tab.id === 'workspaces' && hasAttention ? (
                <span
                  aria-label="有待处理事项"
                  className="absolute top-1.5 right-[calc(50%-18px)] z-10 size-2 rounded-full bg-warning ring-2 ring-card"
                />
              ) : null}
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute bottom-3 left-1/2 h-4 w-12 -translate-x-1/2 rounded-full blur-[8px] transition-opacity duration-300',
                  BADGE_DOME_CLASS[tab.kind],
                  active ? 'opacity-95' : 'opacity-0',
                )}
              />
              <TabBadgeCanvas kind={tab.kind} active={active} />
              <span className="relative z-1 text-[10px] leading-none font-medium tracking-wide">
                {tab.label}
              </span>
            </Button>
          );
        })}
      </nav>

      {onOpenButler ? (
        <Button
          type="button"
          variant="ghost"
          aria-label={butlerUnread ? '管家（有新消息）' : '管家'}
          aria-pressed={butlerActive}
          data-mobile-butler-btn=""
          data-bot-unread={butlerUnread ? 'true' : undefined}
          onClick={() => {
            triggerBadgeSpin('bot');
            onOpenButler();
          }}
          className="pointer-events-auto relative flex size-[68px] shrink-0 items-center justify-center overflow-hidden rounded-full border-0 [background:var(--ds-mobile-dock-bg)] p-0 [box-shadow:var(--ds-mobile-dock-shadow)] backdrop-blur-2xl backdrop-saturate-180 hover:bg-transparent active:scale-95 active:translate-y-0"
        >
          <span className="pointer-events-none relative flex items-center justify-center">
            <TabBadgeCanvas
              kind="bot"
              active={butlerActive}
              unread={butlerUnread}
              size={64}
              showShadow={false}
            />
          </span>
        </Button>
      ) : null}
    </div>
  );
}
