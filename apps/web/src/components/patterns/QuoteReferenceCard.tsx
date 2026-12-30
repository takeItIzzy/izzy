import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface QuoteReferenceCardProps {
  readonly quote: string;
  readonly comment?: string;
  readonly tone?: 'annotation' | 'quote';
  readonly collapsible?: boolean;
  readonly onJump?: () => void;
  readonly onRemove?: () => void;
  readonly className?: string;
}

/**
 * Reusable left-accented excerpt card shared across message bubbles, annotation cards, and side-chat composer quotes.
 */
export function QuoteReferenceCard({
  quote,
  comment,
  tone = 'quote',
  collapsible = false,
  onJump,
  onRemove,
  className,
}: QuoteReferenceCardProps) {
  const [expanded, setExpanded] = useState(false);
  const canCollapse = collapsible && (quote.length > 120 || quote.includes('\n'));
  const hasComment = Boolean(comment?.trim());

  return (
    <div
      className={cn(
        'flex flex-col gap-1 rounded-lg border border-border bg-secondary px-3 py-2 text-[12px] leading-relaxed',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div
          className={cn(
            'min-w-0 flex-1 border-l-2 pl-2.5 text-secondary-foreground',
            tone === 'annotation' ? 'border-warning/80' : 'border-primary/70',
          )}
        >
          <p
            className={cn(
              'break-words whitespace-pre-wrap',
              canCollapse && !expanded && 'line-clamp-2',
            )}
          >
            {quote}
          </p>
        </div>

        {(canCollapse || onJump || onRemove) && (
          <div className="flex shrink-0 items-center gap-0.5">
            {canCollapse ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={expanded ? '收起引用' : '展开引用'}
                title={expanded ? '收起' : '展开'}
                onClick={() => setExpanded((v) => !v)}
                className="size-5 rounded-md text-muted-foreground hover:text-foreground"
              >
                {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </Button>
            ) : null}
            {onJump ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onJump}
                className="h-5 gap-0.5 rounded-md px-1.5 text-[11px] font-normal text-primary-text hover:bg-primary-soft/50"
              >
                <span>跳转</span>
                <ArrowUpRight className="size-3" />
              </Button>
            ) : null}
            {onRemove ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="移除引用"
                title="移除"
                onClick={onRemove}
                className="size-5 rounded-md text-muted-foreground hover:text-destructive"
              >
                <X className="size-3" />
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {hasComment ? (
        <p className="pl-3 text-[12.5px] leading-snug break-words whitespace-pre-wrap text-foreground">
          {comment}
        </p>
      ) : null}
    </div>
  );
}
