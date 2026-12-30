import { useEffect, useRef } from 'react';
import type { WorkflowRun } from '@izzy/shared';
import { ChevronRight, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface MobileWorkflowBreadcrumbBarProps {
  readonly runPath: readonly string[];
  readonly runsById: Readonly<Record<string, WorkflowRun>>;
  readonly onSelectRun: (runId: string) => void;
}

export function MobileWorkflowBreadcrumbBar({
  runPath,
  runsById,
  onSelectRun,
}: MobileWorkflowBreadcrumbBarProps) {
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
  }, [runPath.length]);

  if (runPath.length <= 1) return null;

  return (
    <div
      ref={railRef}
      data-mobile-breadcrumb-bar="true"
      className="flex h-9 shrink-0 touch-pan-x items-center overflow-x-auto border-b border-border/55 bg-background/40 px-2.5 backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {runPath.map((id, idx) => {
        const crumbRun = runsById[id];
        if (!crumbRun) return null;
        const isCurrent = idx === runPath.length - 1;
        return (
          <div key={id} className="flex shrink-0 items-center">
            {idx > 0 ? (
              <ChevronRight
                aria-hidden="true"
                className="size-3 shrink-0 text-muted-foreground/55"
              />
            ) : null}
            {isCurrent ? (
              <span
                data-mobile-breadcrumb-item={id}
                data-current="true"
                className="inline-flex h-7 shrink-0 items-center gap-1 px-1.5 text-[12px] font-semibold text-foreground"
              >
                <Layers className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
                <span>{crumbRun.name}</span>
                {idx > 0 && crumbRun.roundInParent ? (
                  <span className="font-mono text-[10px] font-medium text-secondary-foreground/75">
                    R{crumbRun.roundInParent}
                  </span>
                ) : null}
              </span>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-mobile-breadcrumb-item={id}
                onClick={() => onSelectRun(id)}
                className="h-7 shrink-0 gap-1 rounded-lg px-2 text-[12px] font-normal text-muted-foreground hover:bg-accent hover:text-foreground active:translate-y-0"
              >
                <span>{crumbRun.name}</span>
                {idx > 0 && crumbRun.roundInParent ? (
                  <span className="font-mono text-[10px] opacity-75">
                    R{crumbRun.roundInParent}
                  </span>
                ) : null}
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
