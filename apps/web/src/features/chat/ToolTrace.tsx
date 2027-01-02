import { useState, type ReactNode } from 'react';
import type { TurnItem } from '@izzy/shared';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Cpu, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

type TraceItem = Extract<TurnItem, { type: 'reasoning' | 'tool_call' }>;

export function deriveToolTraceDisplay(
  items: readonly TraceItem[],
  isTurnRunning: boolean,
  isLatestSegment: boolean,
): {
  readonly isTraceRunning: boolean;
  readonly activeStep: Extract<TurnItem, { type: 'tool_call' }> | undefined;
  readonly hasError: boolean;
  readonly stepCount: number;
  readonly headline: string;
} {
  const toolCalls = items.filter(
    (i): i is Extract<TurnItem, { type: 'tool_call' }> => i.type === 'tool_call',
  );
  const activeStep = toolCalls.findLast((i) => i.tool.status === 'running');
  const hasError = toolCalls.some((i) => i.tool.status === 'error');
  const stepCount = toolCalls.length || items.length;
  const lastItem = items[items.length - 1];
  const isReasoningActive =
    isTurnRunning &&
    isLatestSegment &&
    lastItem?.type === 'reasoning' &&
    lastItem.durationMs === undefined;
  const isTraceRunning = isTurnRunning && (Boolean(activeStep) || isReasoningActive);

  const headline = isTraceRunning
    ? activeStep
      ? activeStep.tool.summary
      : '思考中...'
    : `${stepCount} 步执行`;

  return { isTraceRunning, activeStep, hasError, stepCount, headline };
}

export interface ProcessDisclosureProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly headline: string;
  readonly isRunning?: boolean;
  readonly hasError?: boolean;
  readonly children: ReactNode;
}

/**
 * Frameless backgroundless disclosure whose expanded body shows a vertical rail aligned under the leading chevron.
 */
export function ProcessDisclosure({
  open,
  onOpenChange,
  headline,
  isRunning = false,
  hasError = false,
  children,
}: ProcessDisclosureProps) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="my-0.5 min-w-0">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          data-process-disclosure=""
          className="h-auto w-fit max-w-full justify-start gap-2 rounded-none border-0 bg-transparent px-0 py-1 text-left text-[12px] font-medium text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground active:translate-y-0 dark:hover:bg-transparent"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
          <span className="truncate font-medium">{headline}</span>
          {isRunning ? (
            <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
          ) : hasError ? (
            <AlertCircle className="size-3.5 shrink-0 text-warning" />
          ) : null}
        </Button>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <div className="mt-1 grid grid-cols-[14px_minmax(0,1fr)] gap-x-2">
          <div aria-hidden="true" className="flex justify-center pt-0.5 pb-1">
            <div className="h-full w-px bg-border-strong" />
          </div>
          <div className="flex min-w-0 flex-col gap-2 pt-0.5">{children}</div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function TraceItemsList({ items }: { readonly items: readonly TraceItem[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 text-[12px]">
      {items.map((item) => {
        if (item.type === 'reasoning') {
          const trimmedText = item.text.trim();
          return (
            <div key={item.id} className="flex items-start gap-2 text-secondary-foreground">
              <Cpu className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Reasoning</span>
                  {item.durationMs !== undefined ? (
                    <span className="font-mono">{item.durationMs}ms</span>
                  ) : null}
                </div>
                {trimmedText ? (
                  <p className="mt-0.5 min-w-0 leading-relaxed break-words [overflow-wrap:anywhere] whitespace-pre-wrap text-secondary-foreground">
                    {trimmedText}
                  </p>
                ) : null}
              </div>
            </div>
          );
        }

        const { tool } = item;
        return (
          <div key={item.id} className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {tool.status === 'running' ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                ) : tool.status === 'error' ? (
                  <AlertCircle className="size-3 shrink-0 text-warning" />
                ) : (
                  <CheckCircle2 className="size-3 shrink-0 text-success" />
                )}
                <span className="font-mono text-[11.5px] font-semibold text-foreground">
                  {tool.name}
                </span>
                <span className="truncate text-[11.5px] text-secondary-foreground">
                  {tool.summary}
                </span>
              </div>
              {tool.durationMs !== undefined ? (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {tool.durationMs}ms
                </span>
              ) : null}
            </div>
            {tool.argsPreview || tool.outputPreview ? (
              <div className="flex min-w-0 flex-col gap-0.5 pl-4 font-mono text-[11px] text-muted-foreground">
                {tool.argsPreview ? <div className="truncate">$ {tool.argsPreview}</div> : null}
                {tool.outputPreview ? (
                  <div className="truncate text-secondary-foreground">→ {tool.outputPreview}</div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function ToolTrace({
  items,
  isTurnRunning,
  isLatestSegment,
  collapseOnComplete = false,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
}: {
  items: TraceItem[];
  isTurnRunning: boolean;
  isLatestSegment: boolean;
  collapseOnComplete?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const [prevCollapseKey, setPrevCollapseKey] = useState(collapseOnComplete);

  const isControlled = controlledOpen !== undefined;
  const expanded = isControlled ? controlledOpen : internalExpanded;
  const setExpanded = controlledOnOpenChange ?? setInternalExpanded;

  if (collapseOnComplete !== prevCollapseKey) {
    setPrevCollapseKey(collapseOnComplete);
    if (collapseOnComplete && !isControlled) {
      setInternalExpanded(false);
    }
  }

  if (items.length === 0) return null;

  const { isTraceRunning, hasError, headline } = deriveToolTraceDisplay(
    items,
    isTurnRunning,
    isLatestSegment,
  );

  return (
    <ProcessDisclosure
      open={expanded}
      onOpenChange={setExpanded}
      headline={headline}
      isRunning={isTraceRunning}
      hasError={hasError}
    >
      <TraceItemsList items={items} />
    </ProcessDisclosure>
  );
}
