import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { PendingWebAnnotationPick } from '@/features/web-annotations/annotatorTypes';
import { cn } from '@/lib/utils';

export interface MobileWebAnnotationBarProps {
  readonly pendingPick: PendingWebAnnotationPick | null;
  readonly onStepLayer: (delta: 1 | -1) => void;
  readonly onSelectLayer: (index: number) => void;
  readonly onSave: (commentText: string) => void;
  readonly onCancel: () => void;
}

export function MobileWebAnnotationBar({
  pendingPick,
  onStepLayer,
  onSelectLayer,
  onSave,
  onCancel,
}: MobileWebAnnotationBarProps) {
  const [draft, setDraft] = useState('');
  const [prevAnchorKey, setPrevAnchorKey] = useState<string | null>(null);

  // Reset comment draft only when a fresh pick starts, keeping typed text when stepping layers.
  const currentKey = pendingPick
    ? `${pendingPick.source.sourceKey}:${pendingPick.pickStack?.total ?? 0}`
    : null;
  if (!pendingPick && prevAnchorKey !== null) {
    setPrevAnchorKey(null);
    setDraft('');
  } else if (pendingPick && prevAnchorKey === null) {
    setPrevAnchorKey(currentKey);
    setDraft('');
  }

  if (!pendingPick) return null;

  const stack = pendingPick.pickStack;
  const hasMultipleLayers = Boolean(stack && stack.total > 1);
  const canDrillIn = Boolean(stack && stack.index > 0);
  const canStepOut = Boolean(stack && stack.index < stack.total - 1);
  const canSave = draft.trim().length > 0;

  return (
    <div
      role="dialog"
      aria-label="标注"
      className="flex shrink-0 flex-col gap-2 border-t border-border bg-popover px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom,0px))] text-foreground shadow-popover"
    >
      {hasMultipleLayers && stack ? (
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="surface"
            size="icon-xs"
            disabled={!canDrillIn}
            title="下钻到内层元素"
            aria-label="下钻到内层元素"
            onClick={() => onStepLayer(-1)}
            className="size-7 shrink-0 rounded-lg"
          >
            <ChevronDown className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="surface"
            size="icon-xs"
            disabled={!canStepOut}
            title="上浮到外层元素"
            aria-label="上浮到外层元素"
            onClick={() => onStepLayer(1)}
            className="size-7 shrink-0 rounded-lg"
          >
            <ChevronUp className="size-3.5" />
          </Button>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            {stack.index + 1}/{stack.total}
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {stack.items.map((item) => {
              const active = item.index === stack.index;
              return (
                <Button
                  key={item.index}
                  type="button"
                  variant={active ? 'soft' : 'surface'}
                  size="xs"
                  aria-pressed={active}
                  onClick={() => onSelectLayer(item.index)}
                  className={cn(
                    'h-7 shrink-0 rounded-lg px-2 font-mono text-[11px] font-medium',
                    active && 'border border-primary/40 text-primary-text',
                  )}
                >
                  {item.label}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        {pendingPick.screenshot ? (
          <img
            src={pendingPick.screenshot.objectUrl}
            alt={pendingPick.anchor.tagName}
            className="h-9 w-12 shrink-0 rounded-md border border-border bg-muted/40 object-cover"
          />
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground">
            &lt;{pendingPick.anchor.tagName}&gt;
          </span>
          <span className="truncate font-mono">{pendingPick.anchor.selector}</span>
        </div>
      </div>

      <Textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="输入标注内容..."
        rows={2}
        className="max-h-[112px] min-h-[56px] resize-none rounded-xl border border-border-strong bg-background px-3 py-2 text-[16px] leading-snug text-foreground shadow-none placeholder:text-muted-foreground focus-visible:border-primary/60 dark:bg-background"
      />

      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          className="h-9 rounded-xl px-3 text-[13px] text-secondary-foreground"
        >
          取消
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={!canSave}
          onClick={() => onSave(draft)}
          className="h-9 rounded-xl px-4 text-[13px] font-semibold"
        >
          保存
        </Button>
      </div>
    </div>
  );
}
