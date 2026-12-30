import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DailySessionActivityPoint, WorkDirectory } from '@izzy/shared';
import { ArrowUpRight, SquarePen, Workflow } from 'lucide-react';
import {
  SessionStatusCard,
  type SessionStatusCardStatus,
} from '@/components/patterns/SessionStatusCard';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import type { AttentionWorkspaceItem, WorkspaceAttentionLevel } from './attentionSelector';
import { MobileSessionTrendCard } from './MobileSessionTrendCard';

function getHeroCardStatus(level: WorkspaceAttentionLevel): SessionStatusCardStatus {
  if (level === 'waiting') return 'waiting';
  if (level === 'error') return 'error';
  if (level === 'running') return 'running';
  if (level === 'unread') return 'done';
  return 'neutral';
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function MobileHeroAuraCarousel({
  directoriesById,
  items,
  onOpenItem,
  onOpenWorkflowRun,
  stacked = false,
}: {
  readonly directoriesById: Readonly<Record<string, WorkDirectory>>;
  readonly items: readonly AttentionWorkspaceItem[];
  readonly onOpenItem: (item: AttentionWorkspaceItem) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly stacked?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const safeActiveIdx = Math.max(0, Math.min(activeIdx, Math.max(0, items.length - 1)));
  const activeIdxRef = useRef(safeActiveIdx);
  const itemsKey = items.map((it) => it.workspace.id).join('\0');

  useIsomorphicLayoutEffect(() => {
    activeIdxRef.current = safeActiveIdx;
  }, [safeActiveIdx]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || stacked || !itemsKey.includes('\0')) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const ent of entries) {
          if (ent.intersectionRatio >= 0.65) {
            const idx = Number((ent.target as HTMLElement).dataset.heroIdx ?? '0');
            if (!Number.isNaN(idx)) setActiveIdx(idx);
          }
        }
      },
      { root: track, threshold: [0.65] },
    );
    for (const slide of track.querySelectorAll('[data-hero-idx]')) observer.observe(slide);
    return () => observer.disconnect();
  }, [itemsKey, stacked]);

  useIsomorphicLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || stacked || !itemsKey.includes('\0') || typeof ResizeObserver === 'undefined') {
      return;
    }

    const syncScrollToActiveSlide = () => {
      if (track.clientWidth <= 0) return;
      const slide = track.querySelector<HTMLElement>(`[data-hero-idx="${activeIdxRef.current}"]`);
      if (!slide) return;
      const scrollPadLeft =
        typeof window !== 'undefined'
          ? parseFloat(window.getComputedStyle(track).scrollPaddingLeft) || 0
          : 0;
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      const targetLeft = Math.min(
        maxScroll,
        Math.max(
          0,
          track.scrollLeft +
            (slide.getBoundingClientRect().left - track.getBoundingClientRect().left) -
            scrollPadLeft,
        ),
      );
      if (Math.abs(track.scrollLeft - targetLeft) > 1) {
        track.scrollLeft = targetLeft;
      }
    };

    let lastWidth = track.clientWidth;
    const observer = new ResizeObserver(() => {
      if (track.clientWidth === lastWidth) return;
      lastWidth = track.clientWidth;
      syncScrollToActiveSlide();
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [itemsKey, stacked]);

  const renderCard = (item: AttentionWorkspaceItem) => {
    const { workspace, info } = item;
    const dirName =
      (workspace.directoryId ? directoriesById[workspace.directoryId]?.name : undefined) ??
      (workspace.kind === 'scratch' ? '临时项目' : '');

    return (
      <SessionStatusCard
        key={workspace.id}
        auraId={`hero-${workspace.id}`}
        status={getHeroCardStatus(info.level)}
        statusLabel={info.label}
        directoryLabel={dirName || undefined}
        title={workspace.title}
        preview={item.preview || workspace.title}
        footerMeta={`${item.sessionCount} 会话`}
        trailingAction={
          item.targetWorkflowRunId && onOpenWorkflowRun ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-mobile-open-workflow={item.targetWorkflowRunId}
              aria-label="查看工作流执行状态"
              onClick={(e) => {
                e.stopPropagation();
                onOpenWorkflowRun(workspace.id, item.targetWorkflowRunId!);
              }}
              className="-my-1 -mr-1 size-8 shrink-0 rounded-full bg-workflow-soft text-workflow-text hover:bg-workflow-soft/80 hover:text-workflow-text"
            >
              <Workflow className="size-3.5" aria-hidden="true" />
            </Button>
          ) : undefined
        }
        onClick={() => onOpenItem(item)}
        className="h-full w-full min-w-0"
      />
    );
  };

  if (stacked) {
    return <div className="flex flex-col gap-2.5 px-1">{items.map(renderCard)}</div>;
  }

  return (
    <div className="-mx-2.5 flex flex-col gap-2">
      <div
        ref={trackRef}
        data-mobile-hero-carousel="true"
        className="-mt-2 -mb-6 flex gap-2.5 overflow-x-auto overscroll-x-contain px-3.5 pt-2 pb-7 [scroll-padding-inline:14px] [scroll-snap-type:x_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item, idx) => (
          <div
            key={item.workspace.id}
            data-hero-idx={idx}
            className={cn(
              'min-w-0 shrink-0 [scroll-snap-align:start]',
              items.length > 1 ? 'w-[85%]' : 'w-full',
            )}
          >
            {renderCard(item)}
          </div>
        ))}
      </div>
      {items.length > 1 ? (
        <div
          aria-hidden="true"
          data-mobile-hero-dots="true"
          className="relative z-10 flex items-center justify-center gap-1.5"
        >
          {items.map((it, idx) => (
            <span
              key={it.workspace.id}
              data-hero-dot-active={idx === safeActiveIdx ? 'true' : 'false'}
              className={cn(
                'h-1 rounded-full transition-all duration-200',
                idx === safeActiveIdx ? 'w-4 bg-primary' : 'w-1.5 bg-border-strong',
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function MobileHomeBentoRow({
  dailyActivity,
  onQuickChat,
}: {
  readonly dailyActivity: readonly DailySessionActivityPoint[];
  readonly onQuickChat: () => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2.5 px-1">
      <MobileLiquidGlassCard
        tone="primary"
        interactive
        onClick={onQuickChat}
        className="p-3"
        ariaLabel="快速新建临时对话"
      >
        <div className="flex h-full flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between">
            <span className="flex size-7 items-center justify-center rounded-xl [background:var(--ds-mobile-cta-icon-bg)] [color:var(--ds-mobile-cta-fg)]">
              <SquarePen className="size-3.5" />
            </span>
            <ArrowUpRight className="size-3.5 [color:var(--ds-mobile-cta-fg-muted)]" />
          </div>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[13px] font-semibold tracking-tight [color:var(--ds-mobile-cta-fg)]">
              快速对话
            </span>
            <span className="truncate text-[11px] [color:var(--ds-mobile-cta-fg-muted)]">
              临时项目
            </span>
          </div>
        </div>
      </MobileLiquidGlassCard>

      <MobileSessionTrendCard days={dailyActivity} />
    </div>
  );
}
