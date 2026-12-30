import { Trash2 } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';

export interface MobileWebAnnotationPinSheetProps {
  readonly group: DraftWebAnnotationGroup | null;
  readonly onDeleteComment: (groupId: string, commentId: string) => void;
  readonly onClose: () => void;
}

export function MobileWebAnnotationPinSheet({
  group,
  onDeleteComment,
  onClose,
}: MobileWebAnnotationPinSheetProps) {
  return (
    <MobileBottomSheet
      open={Boolean(group)}
      title={group ? `<${group.anchor.tagName}>` : '标注'}
      onClose={onClose}
    >
      {group ? (
        <div className="flex flex-col gap-2.5">
          <div className="truncate font-mono text-[11.5px] text-muted-foreground">
            {group.anchor.selector}
          </div>
          {group.screenshot ? (
            <div className="overflow-hidden rounded-xl border border-border bg-muted/40">
              <img
                src={group.screenshot.objectUrl}
                alt={group.anchor.tagName}
                className="max-h-36 w-full object-contain"
              />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            {group.comments.map((comment, idx) => (
              <div
                key={comment.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-border/75 bg-card p-3"
              >
                <div className="flex min-w-0 flex-1 gap-1.5 text-[13px] leading-snug text-foreground">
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
                  className="size-7 shrink-0 rounded-lg text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </MobileBottomSheet>
  );
}
