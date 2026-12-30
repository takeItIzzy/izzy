import type { WorkflowExitDef } from '@izzy/shared';
import { LogOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PORT_BORDER_CLASS } from './workflowCardStyles';
import type { ExitPosition } from './workflowGraphLayout';
import type { WorkflowPortTone } from './WorkflowNodeCard';

export interface WorkflowExitCapsuleProps {
  readonly exit: WorkflowExitDef;
  readonly pos: ExitPosition;
  readonly width: number;
  readonly height: number;
  readonly selected: boolean;
  readonly completedHere: boolean;
  readonly portTone: WorkflowPortTone;
  readonly onSelect?: () => void;
}

export function WorkflowExitCapsule({
  exit,
  pos,
  width,
  height,
  selected,
  completedHere,
  portTone,
  onSelect,
}: WorkflowExitCapsuleProps) {
  return (
    <div
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${width}px`,
        height: `${height}px`,
      }}
      className="absolute z-10"
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-1/2 -left-[2.5px] z-20 size-[5px] -translate-y-1/2 rounded-full border bg-card',
          completedHere ? 'border-success' : PORT_BORDER_CLASS[portTone],
        )}
      />
      <div
        role={onSelect ? 'button' : undefined}
        tabIndex={onSelect ? 0 : undefined}
        data-workflow-exit={exit.id}
        data-exit-completed={completedHere ? 'true' : undefined}
        onClick={(e) => {
          if (!onSelect) return;
          e.stopPropagation();
          onSelect();
        }}
        onKeyDown={(e) => {
          if (!onSelect || e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={cn(
          'flex h-full w-full items-center justify-center gap-1.5 rounded-full border px-3 shadow-card select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:duration-150',
          onSelect && 'cursor-pointer',
          completedHere
            ? 'border-success/45 bg-success-soft text-success'
            : selected
              ? 'border-workflow/65 bg-card text-foreground ring-2 ring-workflow/25'
              : 'border-border-strong/80 bg-card/95 text-foreground hover:-translate-y-0.5 hover:border-workflow/50',
        )}
      >
        <LogOut
          className={cn('size-3.5 shrink-0', completedHere ? 'text-success' : 'text-workflow-text')}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate text-[12px] font-medium">{exit.label}</span>
      </div>
    </div>
  );
}
