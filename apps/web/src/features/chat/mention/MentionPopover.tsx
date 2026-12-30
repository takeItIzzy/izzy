import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { MentionCandidateItem } from './mentionTypes';

export interface MentionPopoverProps {
  readonly anchorRef: React.RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly listboxId: string;
  readonly headerLabel: string;
  readonly query: string;
  readonly items: readonly MentionCandidateItem[];
  readonly activeIndex: number;
  readonly selectedIds: ReadonlySet<string>;
  readonly onHoverIndex: (index: number) => void;
  readonly onSelect: (item: MentionCandidateItem) => void;
  readonly onDismiss: () => void;
}

function renderHighlighted(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-[3px] bg-primary-soft px-0.5 text-primary-text">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function MentionPopover({
  anchorRef,
  open,
  listboxId,
  headerLabel,
  query,
  items,
  activeIndex,
  selectedIds,
  onHoverIndex,
  onSelect,
  onDismiss,
}: MentionPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  useLayoutEffect(() => {
    if (!open) return;
    const popover = popoverRef.current;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;
    const supportsAnchor =
      typeof CSS !== 'undefined' && CSS.supports('position-area', 'block-start span-inline-end');
    if (supportsAnchor) return;

    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(460, window.innerWidth - 48);
      popover.style.width = `${width}px`;
      popover.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
      if (rect.top > 280) {
        popover.style.top = 'auto';
        popover.style.bottom = `${window.innerHeight - rect.top + 8}px`;
        popover.style.transformOrigin = 'bottom left';
      } else {
        popover.style.bottom = 'auto';
        popover.style.top = `${rect.bottom + 8}px`;
        popover.style.transformOrigin = 'top left';
      }
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const active = items[activeIndex];
    if (!active) return;
    optionRefs.current.get(active.id)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, items]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('.composer-mention-anchor')) return;
      onDismiss();
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, anchorRef, onDismiss]);

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      data-mention-popover
      className="mention-popover-anchored fixed z-50 flex max-h-[360px] w-[min(460px,calc(100vw-48px))] flex-col overflow-hidden rounded-[14px] border border-border-strong bg-popover text-popover-foreground shadow-popover motion-safe:[animation:ds-mention-in_140ms_ease-out_both]"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 pt-2 pb-1.5 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-1.5 font-medium text-secondary-foreground">
          <span>{headerLabel}</span>
          {query.trim() ? (
            <span className="rounded-[5px] bg-primary-soft px-1.5 py-0.5 font-mono text-[10.5px] text-primary-text">
              @{query.trim()}
            </span>
          ) : null}
        </div>
        <span>{items.length} 条</span>
      </div>

      <div
        id={listboxId}
        role="listbox"
        aria-label="可引用对象"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5"
      >
        {items.length === 0 ? (
          <div className="px-3.5 py-5 text-center text-[12px] text-muted-foreground">
            无匹配引用项
          </div>
        ) : (
          items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const alreadyReferenced = selectedIds.has(item.id);
            const showGroup = Boolean(
              item.groupLabel && (idx === 0 || items[idx - 1]?.groupLabel !== item.groupLabel),
            );
            return (
              <div key={`${item.kind}:${item.id}`} className="flex flex-col">
                {showGroup ? (
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-semibold text-muted-foreground">
                    {item.groupLabel}
                  </div>
                ) : null}
                <Button
                  ref={(el) => {
                    optionRefs.current.set(item.id, el);
                  }}
                  type="button"
                  variant="ghost"
                  role="option"
                  id={`${listboxId}-opt-${item.id}`}
                  aria-selected={isSelected}
                  data-mention-option={item.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => {
                    if (idx !== activeIndex) onHoverIndex(idx);
                  }}
                  onClick={() => onSelect(item)}
                  className={cn(
                    'h-auto w-full items-start justify-start gap-2.5 rounded-[9px] px-2.5 py-2 text-left font-normal whitespace-normal transition-colors active:not-aria-[haspopup]:translate-y-0',
                    isSelected ? 'bg-accent text-foreground' : 'hover:bg-accent/60',
                    item.muted && 'opacity-60',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn('mt-[5px] size-[7px] shrink-0 rounded-full', item.statusDotClass)}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[12.5px] font-medium text-foreground">
                        {renderHighlighted(item.title, query)}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.badgeLabel ? (
                          <span
                            className={cn(
                              'inline-flex h-[17px] items-center rounded-full px-1.5 text-[10.5px] font-medium',
                              item.badgeClassName,
                            )}
                          >
                            {item.badgeLabel}
                          </span>
                        ) : null}
                        {alreadyReferenced ? (
                          <span className="text-[10.5px] font-medium text-primary-text">
                            已引用
                          </span>
                        ) : item.metaLabel ? (
                          <span className="max-w-[96px] truncate text-[10.5px] text-muted-foreground">
                            {item.metaLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {item.description ? (
                      <span className="truncate text-[11.5px] text-muted-foreground">
                        {renderHighlighted(item.description, query)}
                      </span>
                    ) : null}
                  </div>
                </Button>
              </div>
            );
          })
        )}
      </div>

      <div
        data-mention-footer
        className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-1.5 text-[10.5px] text-muted-foreground"
      >
        <span className="inline-flex items-center gap-0.5">
          <kbd className="inline-flex h-4 min-w-[17px] items-center justify-center rounded-[4px] border border-border-strong bg-card px-1 font-mono text-[9.5px] text-secondary-foreground">
            ↑
          </kbd>
          <kbd className="inline-flex h-4 min-w-[17px] items-center justify-center rounded-[4px] border border-border-strong bg-card px-1 font-mono text-[9.5px] text-secondary-foreground">
            ↓
          </kbd>
          <span className="ml-0.5">切换</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="inline-flex h-4 items-center justify-center rounded-[4px] border border-border-strong bg-card px-1 font-mono text-[9.5px] text-secondary-foreground">
            Enter
          </kbd>
          <span>选择</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <kbd className="inline-flex h-4 items-center justify-center rounded-[4px] border border-border-strong bg-card px-1 font-mono text-[9.5px] text-secondary-foreground">
            Esc
          </kbd>
          <span>收起</span>
        </span>
      </div>
    </div>
  );
}
