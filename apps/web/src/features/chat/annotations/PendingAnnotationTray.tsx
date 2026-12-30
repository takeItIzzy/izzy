import { useState } from 'react';
import type { Annotation } from '@izzy/shared';
import { ChevronDown, ChevronRight, Crosshair, Highlighter, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

interface PendingAnnotationTrayProps {
  readonly annotations: readonly Annotation[];
  readonly onLocate: (annotation: Annotation) => void;
  readonly onEdit: (annotation: Annotation) => void;
  readonly onDelete: (annotationId: string) => void;
  readonly onClearAll: () => void;
}

export function PendingAnnotationTray({
  annotations,
  onLocate,
  onEdit,
  onDelete,
  onClearAll,
}: PendingAnnotationTrayProps) {
  const [open, setOpen] = useState(true);

  if (annotations.length === 0) return null;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="mb-2 overflow-hidden rounded-xl border border-border bg-card shadow-card"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-auto gap-1.5 rounded-md border-0 px-1 py-0.5 text-[12px] font-medium text-foreground hover:bg-transparent active:translate-y-0"
          >
            <Highlighter className="size-3.5 shrink-0 text-warning" />
            <span>待提交批注 · {annotations.length} 条</span>
            {open ? (
              <ChevronDown className="size-3.5 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3.5 text-muted-foreground" />
            )}
          </Button>
        </CollapsibleTrigger>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onClearAll}
          className="h-6 rounded-md px-2 text-[11.5px] font-normal text-muted-foreground hover:text-destructive"
        >
          清空
        </Button>
      </div>

      <CollapsibleContent>
        <div className="flex max-h-[180px] flex-col divide-y divide-border overflow-y-auto border-t border-border">
          {annotations.map((ann) => (
            <div
              key={ann.id}
              className="group/ann flex items-start justify-between gap-2 px-3 py-2 text-[12px]"
            >
              <div className="min-w-0 flex-1 border-l-2 border-warning/80 pl-2">
                <p className="truncate text-secondary-foreground">{ann.anchor.quote}</p>
                {ann.comment.trim() ? (
                  <p className="mt-0.5 line-clamp-2 break-words text-foreground">{ann.comment}</p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity group-hover/ann:opacity-100">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="定位"
                  aria-label="定位批注"
                  onClick={() => onLocate(ann)}
                  className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                >
                  <Crosshair className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="编辑"
                  aria-label="编辑批注"
                  onClick={() => onEdit(ann)}
                  className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                >
                  <Pencil className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="删除"
                  aria-label="删除批注"
                  onClick={() => onDelete(ann.id)}
                  className="size-6 rounded-md text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
