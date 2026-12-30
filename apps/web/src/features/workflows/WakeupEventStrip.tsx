import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

export interface WakeupEventStripProps {
  readonly turnId: string;
  readonly label?: string;
  readonly detailText: string;
  readonly onOpenChild?: () => void;
}

export function WakeupEventStrip({
  turnId,
  label,
  detailText,
  onOpenChild,
}: WakeupEventStripProps) {
  const [open, setOpen] = useState(false);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="my-1">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-wakeup-strip={turnId}
            className="h-6 shrink-0 gap-1.5 rounded-full border border-border/70 bg-secondary/45 px-2.5 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:bg-secondary/75 hover:text-foreground"
          >
            <Layers className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
            <span className="max-w-[260px] truncate">{label || '子工作流已完成 · 自动唤醒'}</span>
            {open ? (
              <ChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3 shrink-0 opacity-75" aria-hidden="true" />
            )}
          </Button>
        </CollapsibleTrigger>
        <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
      </div>

      <CollapsibleContent>
        <div className="mx-auto mt-2 flex max-w-[560px] flex-col gap-2 rounded-xl border border-border/70 bg-secondary/45 px-3.5 py-2.5 text-[12px] leading-relaxed text-secondary-foreground">
          <div className="whitespace-pre-wrap">{detailText}</div>
          {onOpenChild ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-wakeup-open-child
                onClick={onOpenChild}
                className="h-6 gap-1 rounded-full px-2 text-[11px] font-medium text-primary-text hover:bg-accent"
              >
                <span>打开子流程图</span>
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
