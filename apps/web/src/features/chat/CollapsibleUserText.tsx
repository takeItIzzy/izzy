import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { InlineMentionText } from './mention/InlineMentionText';
import {
  USER_MESSAGE_COLLAPSE_MAX_HEIGHT,
  USER_MESSAGE_OVERFLOW_TOLERANCE,
} from './messageTurnUtils';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface CollapsibleUserTextProps {
  readonly text: string;
  readonly maxHeightPx?: number;
  readonly fadeHeightClass?: string;
  readonly className?: string;
  readonly textClassName?: string;
}

/**
 * Height-clamped user text block with safe wrapping (`[overflow-wrap:anywhere]`)
 * and expand/collapse toggle shared across main chat bubbles and workflow peek cards.
 */
export function CollapsibleUserText({
  text,
  maxHeightPx = USER_MESSAGE_COLLAPSE_MAX_HEIGHT,
  fadeHeightClass = 'calc(100% - 2.5rem)',
  className,
  textClassName,
}: CollapsibleUserTextProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState<boolean | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const measure = () => {
      const next = el.scrollHeight > maxHeightPx + USER_MESSAGE_OVERFLOW_TOLERANCE;
      setIsOverflowing((prev) => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [maxHeightPx, text]);

  const shouldClamp = !expanded && (isOverflowing ?? true);
  const showFade = !expanded && isOverflowing === true;

  return (
    <div className={cn('min-w-0', className)}>
      <div
        ref={contentRef}
        data-user-text-body="true"
        data-collapsed={shouldClamp ? 'true' : 'false'}
        data-user-text-fade={showFade ? 'true' : undefined}
        style={{
          ...(shouldClamp ? { maxHeight: `${maxHeightPx}px` } : undefined),
          ...(showFade
            ? {
                maskImage: `linear-gradient(to bottom, var(--foreground) ${fadeHeightClass}, transparent)`,
              }
            : undefined),
        }}
        className={cn(shouldClamp && 'overflow-hidden')}
      >
        <p
          className={cn(
            'min-w-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap',
            textClassName,
          )}
        >
          <InlineMentionText text={text} />
        </p>
      </div>
      {isOverflowing ? (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="h-6 gap-1 rounded-lg px-2 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            <span>{expanded ? '收起' : '展开'}</span>
            {expanded ? (
              <ChevronUp className="size-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3" aria-hidden="true" />
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
