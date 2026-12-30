import type { MessageOrigin } from '@izzy/shared';
import { ArrowUpRight, Bot, MessageSquare, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface MessageOriginCapsuleProps {
  readonly origin: MessageOrigin;
  readonly onClick?: () => void;
  readonly className?: string;
}

export function MessageOriginCapsule({ origin, onClick, className }: MessageOriginCapsuleProps) {
  const icon =
    origin.kind === 'workflow_handoff' || origin.kind === 'subworkflow_wakeup' ? (
      <Workflow className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
    ) : origin.kind === 'butler_dispatch' ? (
      <Bot className="size-3 shrink-0 text-primary-text" aria-hidden="true" />
    ) : (
      <MessageSquare className="size-3 shrink-0 text-primary-text" aria-hidden="true" />
    );

  if (!onClick) {
    return (
      <span
        data-origin-capsule={origin.kind}
        className={cn(
          'inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-card/85 px-2.5 text-[11px] font-medium text-secondary-foreground shadow-xs',
          className,
        )}
      >
        {icon}
        <span className="max-w-[220px] truncate">{origin.label}</span>
      </span>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      data-origin-capsule={origin.kind}
      onClick={onClick}
      className={cn(
        'h-6 max-w-full gap-1.5 rounded-full border border-border/80 bg-card/85 px-2.5 text-[11px] font-medium text-secondary-foreground shadow-xs hover:border-border-strong hover:bg-card hover:text-foreground',
        className,
      )}
    >
      {icon}
      <span className="max-w-[220px] truncate">{origin.label}</span>
      <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Button>
  );
}
