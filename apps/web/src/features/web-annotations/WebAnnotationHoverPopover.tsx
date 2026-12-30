import { Trash2 } from 'lucide-react';
import { AnchoredPopover } from '@/components/patterns/AnchoredPopover';
import { Button } from '@/components/ui/button';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';
import type { HoveredWebAnnotationPin } from './annotatorTypes';

export interface WebAnnotationHoverPopoverProps {
  readonly hoveredPin: HoveredWebAnnotationPin | null;
  readonly group: DraftWebAnnotationGroup | null;
  readonly onDeleteComment: (groupId: string, commentId: string) => void;
  readonly onPointerEnter: () => void;
  readonly onPointerLeave: () => void;
}

export function WebAnnotationHoverPopover({
  hoveredPin,
  group,
  onDeleteComment,
  onPointerEnter,
  onPointerLeave,
}: WebAnnotationHoverPopoverProps) {
  const isOpen = Boolean(hoveredPin && group);

  return (
    <AnchoredPopover
      open={isOpen}
      anchorRect={hoveredPin?.hostRect ?? null}
      role="tooltip"
      className="z-[58] w-[300px] gap-2"
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onPointerDownOutside={(e) => e.preventDefault()}
      onInteractOutside={(e) => e.preventDefault()}
      onEscapeKeyDown={(e) => e.preventDefault()}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {group ? (
        <>
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span className="truncate font-mono">
              &lt;{group.anchor.tagName}&gt; {group.anchor.selector}
            </span>
            <span className="shrink-0 rounded-full bg-primary-soft px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary-text tabular-nums">
              {group.comments.length}
            </span>
          </div>

          {group.screenshot ? (
            <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
              <img
                src={group.screenshot.objectUrl}
                alt={group.anchor.tagName}
                className="max-h-24 w-full object-contain"
              />
            </div>
          ) : null}

          <div className="flex max-h-[200px] flex-col divide-y divide-border overflow-y-auto">
            {group.comments.map((comment, idx) => (
              <div key={comment.id} className="flex items-start justify-between gap-2 py-1.5">
                <div className="flex min-w-0 flex-1 gap-1.5 text-[12.5px] leading-snug text-foreground">
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                    #{idx + 1}
                  </span>
                  <p className="min-w-0 break-words whitespace-pre-wrap">{comment.text}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="删除"
                  aria-label="删除"
                  onClick={() => onDeleteComment(group.id, comment.id)}
                  className="size-6 shrink-0 rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </AnchoredPopover>
  );
}
