import { useEffect, useMemo, useRef, useState } from 'react';
import { AnchoredPopover } from '@/components/patterns/AnchoredPopover';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { PendingWebAnnotationPick } from './annotatorTypes';

export interface WebAnnotationInputPopoverProps {
  readonly pendingPick: PendingWebAnnotationPick | null;
  readonly onSave: (commentText: string) => void;
  readonly onCancel: () => void;
}

export function WebAnnotationInputPopover({
  pendingPick,
  onSave,
  onCancel,
}: WebAnnotationInputPopoverProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState('');
  const [prevPickId, setPrevPickId] = useState<number | null>(null);

  const curPickId = pendingPick?.pickId ?? null;
  if (curPickId !== prevPickId) {
    setPrevPickId(curPickId);
    setDraft('');
  }

  // Re-focus when switching directly to another picked element while popover stays open.
  useEffect(() => {
    if (!pendingPick) return;
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pendingPick]);

  const pointerPoint = useMemo(
    () =>
      pendingPick
        ? {
            x:
              pendingPick.hostRect.x +
              pendingPick.hostRect.width * pendingPick.anchor.pinAnchorRatio.rx,
            y:
              pendingPick.hostRect.y +
              pendingPick.hostRect.height * pendingPick.anchor.pinAnchorRatio.ry,
          }
        : null,
    [pendingPick],
  );

  const canSave = draft.trim().length > 0;

  return (
    <AnchoredPopover
      open={Boolean(pendingPick)}
      anchorRect={pendingPick?.hostRect ?? null}
      pointerPoint={pointerPoint}
      role="dialog"
      ariaLabel="标注"
      className="z-[60] w-[320px] gap-2"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        textareaRef.current?.focus();
      }}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onPointerDownOutside={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onEscapeKeyDown={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      {pendingPick ? (
        <>
          <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground">
              &lt;{pendingPick.anchor.tagName}&gt;
            </span>
            <span className="truncate font-mono">{pendingPick.anchor.selector}</span>
          </div>

          {pendingPick.screenshot ? (
            <div className="overflow-hidden rounded-lg border border-border bg-muted/40">
              <img
                src={pendingPick.screenshot.objectUrl}
                alt={pendingPick.anchor.tagName}
                className="max-h-28 w-full object-contain"
              />
            </div>
          ) : null}

          <Textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                if (!e.repeat && canSave) onSave(draft);
              }
            }}
            placeholder="输入标注内容..."
            className="max-h-[140px] min-h-[68px] resize-none rounded-md border border-border-strong bg-background px-2.5 py-2 text-[13px] leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:border-primary/60 md:text-[13px] dark:bg-background"
          />

          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onCancel}
              className="h-7 rounded-md px-2.5 text-[12px] text-secondary-foreground"
            >
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={!canSave}
              onClick={() => onSave(draft)}
              className="h-7 rounded-md px-3 text-[12px]"
            >
              保存
            </Button>
          </div>
        </>
      ) : null}
    </AnchoredPopover>
  );
}
