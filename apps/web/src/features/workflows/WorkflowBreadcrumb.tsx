import { ChevronRight, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface WorkflowBreadcrumbItem {
  readonly id: string;
  readonly label: string;
  readonly round?: number;
  readonly isSub?: boolean;
}

export interface WorkflowBreadcrumbProps {
  readonly items: readonly WorkflowBreadcrumbItem[];
  readonly onNavigate: (index: number) => void;
  readonly compact?: boolean;
}

export function WorkflowBreadcrumb({
  items,
  onNavigate,
  compact = false,
}: WorkflowBreadcrumbProps) {
  if (items.length === 0) return null;

  return (
    <nav
      aria-label="工作流层级"
      className={cn('desktop-no-drag min-w-0 overflow-hidden', compact ? 'shrink' : 'flex-1')}
    >
      <ol
        className={cn('flex min-w-0 items-center overflow-hidden', compact ? 'gap-0.5' : 'gap-1')}
      >
        {items.map((item, idx) => {
          const isCurrent = idx === items.length - 1;
          return (
            <li key={`${item.id}:${idx}`} className="flex min-w-0 shrink items-center gap-1">
              {idx > 0 ? (
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground/70"
                />
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-breadcrumb-item={item.id}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => onNavigate(idx)}
                className={cn(
                  'min-w-0 gap-1.5',
                  compact ? 'h-[26px] rounded-full px-2' : 'h-7 rounded-lg px-1.5',
                  isCurrent
                    ? 'max-w-none shrink-0 font-semibold text-foreground hover:bg-accent/60'
                    : compact
                      ? 'max-w-[172px] shrink font-normal text-muted-foreground hover:bg-accent hover:text-foreground'
                      : 'max-w-[160px] shrink font-normal text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {item.isSub ? (
                  <Layers className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
                ) : null}
                <span className={cn('truncate', compact ? 'text-[12px]' : 'text-[13px]')}>
                  {item.label}
                </span>
                {item.round && item.round > 0 ? (
                  <span className="shrink-0 font-mono text-[10px] font-medium text-muted-foreground">
                    R{item.round}
                  </span>
                ) : null}
              </Button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
