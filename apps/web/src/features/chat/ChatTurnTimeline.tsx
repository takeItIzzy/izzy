import { memo, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import styles from './ChatTurnTimeline.module.css';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const TICK_EDGE_PADDING_PX = 28;
const RAIL_REACH_TOP_PX = 24;
const ESTIMATED_TICK_HEIGHT_PX = 10;

export interface ChatTurnTimelineItem {
  readonly id: string;
  readonly seq: number;
  readonly preview: string;
}

export interface ChatTurnTimelineProps {
  readonly items: readonly ChatTurnTimelineItem[];
  readonly activeTurnId: string | null;
  readonly onSelectTurn: (turnId: string) => void;
  readonly hasMore?: boolean;
  readonly onReachTop?: () => void;
}

export function formatTurnTimelinePreview(
  userText: string,
  attachmentNames: readonly string[],
): string {
  const normalized = userText.trim().replace(/\s+/g, ' ');
  if (normalized) return normalized;
  return attachmentNames[0] ?? '空消息';
}

export function computeTimelineTargetScrollTop(input: {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly itemTop: number;
  readonly itemHeight: number;
  readonly edgePaddingPx?: number;
}): number | null {
  const maxScrollTop = input.scrollHeight - input.clientHeight;
  if (maxScrollTop <= 1) return null;

  const padding = Math.min(
    input.edgePaddingPx ?? TICK_EDGE_PADDING_PX,
    Math.max(0, (input.clientHeight - input.itemHeight) / 2),
  );
  const minVisible = input.scrollTop + padding;
  const maxVisible = input.scrollTop + input.clientHeight - padding;
  const itemBottom = input.itemTop + input.itemHeight;

  let target: number | null = null;
  if (input.itemTop < minVisible) {
    target = input.itemTop - padding;
  } else if (itemBottom > maxVisible) {
    target = itemBottom + padding - input.clientHeight;
  }
  if (target === null) return null;

  const clamped = Math.max(0, Math.min(maxScrollTop, target));
  return Math.abs(clamped - input.scrollTop) > 0.5 ? clamped : null;
}

/**
 * Left-edge vertical tick timeline for quickly inspecting user prompts and jumping across turns.
 */
export const ChatTurnTimeline = memo(function ChatTurnTimeline({
  items,
  activeTurnId,
  onSelectTurn,
  hasMore = false,
  onReachTop,
}: ChatTurnTimelineProps) {
  const tooltipId = useId();
  const navRef = useRef<HTMLElement>(null);
  const railGroupRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const hoveringRef = useRef(false);
  const previewVisibleRef = useRef(false);
  const prevFirstItemIdRef = useRef<string | null>(items[0]?.id ?? null);
  const [previewState, setPreviewState] = useState<{ index: number; top: number } | null>(null);

  const showPreview = useCallback((index: number) => {
    const navEl = navRef.current;
    const groupEl = railGroupRef.current;
    const btnEl = buttonRefs.current.get(index);
    if (!navEl || !groupEl || !btnEl) return;

    const navRect = navEl.getBoundingClientRect();
    const groupRect = groupEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();

    const btnCenterInNav = btnRect.top + btnRect.height / 2 - navRect.top;
    const maxCenter = Math.max(24, navRect.height - 24);
    const clampedInNav = Math.min(Math.max(btnCenterInNav, 24), maxCenter);
    const topInGroup = clampedInNav - (groupRect.top - navRect.top);

    previewVisibleRef.current = true;
    setPreviewState({ index, top: topInGroup });
  }, []);

  const clearPreview = useCallback(() => {
    if (!previewVisibleRef.current) return;
    previewVisibleRef.current = false;
    setPreviewState(null);
  }, []);

  const scrollTickIntoBand = useCallback((index: number) => {
    const scroller = scrollerRef.current;
    const btn = buttonRefs.current.get(index);
    if (!scroller || !btn) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const targetTop = computeTimelineTargetScrollTop({
      scrollTop: scroller.scrollTop,
      clientHeight: scroller.clientHeight,
      scrollHeight: scroller.scrollHeight,
      itemTop: btnRect.top - scrollerRect.top + scroller.scrollTop,
      itemHeight: btnRect.height,
    });
    if (targetTop !== null) {
      scroller.scrollTop = targetTop;
    }
  }, []);

  const focusTick = useCallback(
    (targetIndex: number) => {
      const btn = buttonRefs.current.get(targetIndex);
      if (!btn) return;
      scrollTickIntoBand(targetIndex);
      btn.focus({ preventScroll: true });
      showPreview(targetIndex);
    },
    [scrollTickIntoBand, showPreview],
  );

  const handleRailScroll = useCallback(() => {
    clearPreview();
    const scroller = scrollerRef.current;
    if (!scroller || !hasMore || !onReachTop) return;
    if (scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop <= RAIL_REACH_TOP_PX) {
      onReachTop();
    }
  }, [clearPreview, hasMore, onReachTop]);

  useIsomorphicLayoutEffect(() => {
    const prevFirstId = prevFirstItemIdRef.current;
    const nextFirstId = items[0]?.id ?? null;
    prevFirstItemIdRef.current = nextFirstId;

    const scroller = scrollerRef.current;
    if (
      !scroller ||
      !hoveringRef.current ||
      !prevFirstId ||
      !nextFirstId ||
      prevFirstId === nextFirstId
    ) {
      return;
    }

    const prevFirstNewIndex = items.findIndex((item) => item.id === prevFirstId);
    if (prevFirstNewIndex <= 0) return;

    const firstBtn = buttonRefs.current.get(0);
    const shiftedBtn = buttonRefs.current.get(prevFirstNewIndex);
    const delta =
      firstBtn && shiftedBtn
        ? shiftedBtn.offsetTop - firstBtn.offsetTop
        : prevFirstNewIndex * ESTIMATED_TICK_HEIGHT_PX;
    if (delta > 0) {
      scroller.scrollTop += delta;
    }
  }, [items]);

  useEffect(() => {
    if (hoveringRef.current || !activeTurnId) return;
    const activeIndex = items.findIndex((item) => item.id === activeTurnId);
    if (activeIndex < 0) return;
    scrollTickIntoBand(activeIndex);
  }, [activeTurnId, items, scrollTickIntoBand]);

  if (items.length === 0) {
    return null;
  }

  const activePreview =
    previewState && items[previewState.index]
      ? { index: previewState.index, top: previewState.top, item: items[previewState.index]! }
      : null;

  return (
    <nav
      ref={navRef}
      aria-label="对话时间线"
      className="pointer-events-none absolute inset-y-4 left-2.5 z-20 flex flex-col justify-center"
    >
      <div
        ref={railGroupRef}
        onMouseEnter={() => {
          hoveringRef.current = true;
        }}
        onMouseLeave={() => {
          hoveringRef.current = false;
          clearPreview();
        }}
        className="pointer-events-auto relative flex min-h-0 max-h-full flex-col"
      >
        <div
          ref={scrollerRef}
          data-timeline-scroller="true"
          onScroll={handleRailScroll}
          className={cn(
            styles.scroller,
            'relative flex min-h-0 flex-col overflow-y-auto overscroll-y-contain py-1 [scrollbar-width:none]',
          )}
        >
          {items.map((item, index) => {
            const isActive = item.id === activeTurnId;
            const distance = activePreview ? Math.abs(index - activePreview.index) : null;
            const isPreviewed = distance === 0;

            return (
              <Button
                key={item.id}
                ref={(el) => {
                  if (el) {
                    buttonRefs.current.set(index, el);
                  } else {
                    buttonRefs.current.delete(index);
                  }
                }}
                type="button"
                variant="ghost"
                size="xs"
                aria-label={`跳转到第 ${item.seq} 轮：${item.preview}`}
                aria-current={isActive ? 'true' : undefined}
                aria-describedby={isPreviewed ? tooltipId : undefined}
                onMouseEnter={() => showPreview(index)}
                onFocus={() => showPreview(index)}
                onBlur={(e) => {
                  if (!railGroupRef.current?.contains(e.relatedTarget as Node | null)) {
                    clearPreview();
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    clearPreview();
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    focusTick(Math.min(items.length - 1, index + 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    focusTick(Math.max(0, index - 1));
                  } else if (e.key === 'Home') {
                    e.preventDefault();
                    focusTick(0);
                  } else if (e.key === 'End') {
                    e.preventDefault();
                    focusTick(items.length - 1);
                  }
                }}
                onClick={() => onSelectTurn(item.id)}
                className="flex h-2.5 w-6 shrink-0 items-center justify-start rounded-none border-0 px-0 py-0 hover:bg-transparent focus-visible:ring-1 focus-visible:ring-ring active:translate-y-0"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'block rounded-full transition-all duration-150',
                    distance === 0
                      ? 'h-[2.5px] w-4.5 bg-foreground'
                      : distance === 1
                        ? 'h-[2px] w-3 bg-foreground/65'
                        : isActive
                          ? 'h-[2px] w-3 bg-foreground/75'
                          : 'h-[1.5px] w-2 bg-muted-foreground/30',
                  )}
                />
              </Button>
            );
          })}
        </div>

        {activePreview ? (
          <div
            className="pointer-events-auto absolute left-full z-30 -translate-y-1/2 pl-2.5"
            style={{ top: `${activePreview.top}px` }}
          >
            <div
              id={tooltipId}
              role="tooltip"
              className="w-max max-w-[260px] rounded-xl border border-border-strong bg-popover px-3 py-2 text-[12px] leading-snug text-popover-foreground shadow-popover"
            >
              <p className="line-clamp-2 break-words">{activePreview.item.preview}</p>
            </div>
          </div>
        ) : null}
      </div>
    </nav>
  );
});
