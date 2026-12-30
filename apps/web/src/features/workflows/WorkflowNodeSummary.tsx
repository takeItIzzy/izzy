import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const SUMMARY_COLLAPSED_LINES = 5;
export const SUMMARY_LINE_HEIGHT_RATIO = 1.6;
export const SUMMARY_DEFAULT_FONT_SIZE_PX = 12;
export const SUMMARY_OVERFLOW_TOLERANCE_PX = 6;

const COLLAPSED_MASK = 'linear-gradient(to bottom, black calc(100% - 22px), transparent 100%)';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function isSummaryOverflowing(
  scrollHeight: number,
  fontSizePx = SUMMARY_DEFAULT_FONT_SIZE_PX,
): boolean {
  const effectiveFontSize =
    Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : SUMMARY_DEFAULT_FONT_SIZE_PX;
  const maxPx = effectiveFontSize * SUMMARY_LINE_HEIGHT_RATIO * SUMMARY_COLLAPSED_LINES;
  return scrollHeight > maxPx + SUMMARY_OVERFLOW_TOLERANCE_PX;
}

export interface WorkflowNodeSummaryProps {
  readonly summary: string;
  readonly theme: 'light' | 'dark';
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
}

export function WorkflowNodeSummary({
  summary,
  theme,
  onOpenUrl,
  onOpenExternalUrl,
}: WorkflowNodeSummaryProps) {
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState<boolean | null>(null);
  const summaryId = useId();
  const contentRef = useRef<HTMLDivElement>(null);

  useIsomorphicLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const measure = () => {
      const fontSize =
        Number.parseFloat(window.getComputedStyle(el).fontSize) || SUMMARY_DEFAULT_FONT_SIZE_PX;
      const next = isSummaryOverflowing(el.scrollHeight, fontSize);
      setIsOverflowing((prev) => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [summary]);

  const shouldClamp = !expanded && (isOverflowing ?? true);
  const showFade = !expanded && isOverflowing === true;

  return (
    <div
      className="flex min-w-0 flex-col"
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest('a')) {
          e.stopPropagation();
        }
      }}
    >
      <div
        id={summaryId}
        ref={contentRef}
        data-workflow-summary-body="true"
        data-collapsed={shouldClamp ? 'true' : 'false'}
        style={
          showFade ? { maskImage: COLLAPSED_MASK, WebkitMaskImage: COLLAPSED_MASK } : undefined
        }
        className={cn(
          'min-w-0 text-[12px] leading-[1.6]',
          shouldClamp && 'max-h-[8em] overflow-hidden',
        )}
      >
        <MarkdownProse
          content={summary}
          theme={theme}
          lightweight
          compact
          breaks
          onOpenUrl={onOpenUrl}
          onOpenExternalUrl={onOpenExternalUrl}
        />
      </div>
      {isOverflowing === true ? (
        <div className="flex justify-start pt-0.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={expanded}
            aria-controls={summaryId}
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((prev) => !prev);
            }}
            className="-ml-1.5 h-6 gap-0.5 rounded-md px-1.5 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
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
