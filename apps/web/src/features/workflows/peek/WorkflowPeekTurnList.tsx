import { useState } from 'react';
import {
  resolveEffectiveMessageOrigin,
  type ArtifactMeta,
  type MessageOrigin,
  type Session,
  type Task,
  type Turn,
  type TurnItem,
  type WorkflowRun,
} from '@izzy/shared';
import { AlertCircle, ChevronDown, ChevronRight, Loader2, Zap } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CollapsibleUserText } from '@/features/chat/CollapsibleUserText';
import { normalizeTurnUserMessages } from '@/features/chat/messageTurnUtils';
import { WakeupEventStrip } from '@/features/workflows/WakeupEventStrip';
import { cn } from '@/lib/utils';
import { PEEK_CAPSULE_BASE_CLASS, PeekTurnCapsule } from './PeekTurnCapsule';

export interface WorkflowPeekTurnListProps {
  readonly turns: readonly Turn[];
  readonly theme: 'light' | 'dark';
  readonly isLoading?: boolean;
  readonly loadError?: string | null;
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly tasksById: Readonly<Record<string, Task>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (runId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onRetryLoad?: () => void;
  readonly className?: string;
}

type TurnSegment =
  | { readonly kind: 'pills'; readonly key: string; readonly items: readonly TurnItem[] }
  | {
      readonly kind: 'text';
      readonly key: string;
      readonly item: Extract<TurnItem, { type: 'assistant_text' }>;
    };

function groupTurnItems(items: readonly TurnItem[]): TurnSegment[] {
  const segments: TurnSegment[] = [];
  let pills: TurnItem[] = [];
  const flushPills = () => {
    if (pills.length === 0) return;
    segments.push({ kind: 'pills', key: `pills-${pills[0]!.id}`, items: pills });
    pills = [];
  };

  for (const item of items) {
    if (item.type === 'assistant_text') {
      flushPills();
      segments.push({ kind: 'text', key: item.id, item });
    } else {
      pills.push(item);
    }
  }
  flushPills();
  return segments;
}

function PeekHandoffBlock({
  origin,
  text,
  onOriginClick,
}: {
  readonly origin: Extract<MessageOrigin, { kind: 'workflow_handoff' }>;
  readonly text: string;
  readonly onOriginClick?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-peek-handoff=""
      className="w-full min-w-0 rounded-xl border border-border/65 bg-secondary/45 px-2.5 py-2"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0 flex-1 overflow-hidden">
          <MessageOriginCapsule origin={origin} onClick={onOriginClick} />
        </div>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={open ? '收起交接详情' : '展开交接详情'}
            className="size-6 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
          >
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </Button>
        </CollapsibleTrigger>
      </div>
      {!open && text ? (
        <p className="mt-1.5 line-clamp-2 min-w-0 text-[11.5px] leading-snug break-words [overflow-wrap:anywhere] text-muted-foreground">
          {text}
        </p>
      ) : null}
      <CollapsibleContent>
        {text ? (
          <div className="mt-1.5 min-w-0 select-text text-[11.5px] leading-relaxed break-words [overflow-wrap:anywhere] whitespace-pre-wrap text-secondary-foreground">
            {text}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Shared compact turn feed for desktop right-locked peek card and mobile half-sheet.
 * Keeps `assistant_text` as MarkdownProse and folds all other items/traces into lightweight capsules.
 */
export function WorkflowPeekTurnList({
  turns,
  theme,
  isLoading = false,
  loadError = null,
  artifactsById,
  tasksById,
  workflowRunsById,
  sessionsById,
  onOpenArtifact,
  onDrillIntoRun,
  onOpenSession,
  onRetryLoad,
  className,
}: WorkflowPeekTurnListProps) {
  if (turns.length === 0) {
    if (isLoading) {
      return (
        <div
          data-peek-loading=""
          className="flex flex-1 items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground"
        >
          <Loader2 className="size-3.5 animate-spin" />
          <span>正在加载执行消息...</span>
        </div>
      );
    }

    if (loadError) {
      return (
        <div
          data-peek-error=""
          className="flex flex-1 flex-col items-center justify-center gap-2 py-6 text-center"
        >
          <div className="flex items-center gap-1.5 text-[12px] text-destructive">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="line-clamp-2 break-words">{loadError}</span>
          </div>
          {onRetryLoad ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onRetryLoad}
              className="h-6.5 rounded-full px-3 text-[11px]"
            >
              重试
            </Button>
          ) : null}
        </div>
      );
    }

    return (
      <div className="flex flex-1 items-center justify-center py-8 text-center text-[12px] text-muted-foreground">
        暂无执行消息
      </div>
    );
  }

  const openOrigin = (origin: MessageOrigin) => {
    if (origin.kind === 'session_message') {
      onOpenSession?.(origin.sourceSessionId);
    } else if (origin.kind === 'workflow_handoff') {
      if (origin.sourceSessionId && sessionsById[origin.sourceSessionId]) {
        onOpenSession?.(origin.sourceSessionId);
      } else if (workflowRunsById[origin.sourceRunId]) {
        onDrillIntoRun?.(origin.sourceRunId);
      }
    } else if (origin.kind === 'subworkflow_wakeup' && workflowRunsById[origin.childRunId]) {
      onDrillIntoRun?.(origin.childRunId);
    }
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-3 overflow-x-hidden', className)}>
      {turns.map((turn) => {
        const userMessages = normalizeTurnUserMessages(turn);
        const segments = groupTurnItems(turn.items);
        const trace = turn.collapsedTrace;
        const hasRunningItem = turn.items.some(
          (item) => item.type === 'tool_call' && item.tool.status === 'running',
        );
        const hasAssistantText = turn.items.some((item) => item.type === 'assistant_text');

        return (
          <div key={turn.id} className="flex min-w-0 flex-col gap-2">
            {userMessages.map((msg, idx) => {
              const trimmed = msg.text.trim();
              const origin = resolveEffectiveMessageOrigin(
                {
                  origin: msg.origin ?? (idx === 0 ? turn.origin : undefined),
                  originSessionId:
                    msg.originSessionId ?? (idx === 0 ? turn.originSessionId : undefined),
                },
                (id) => sessionsById[id]?.title,
              );
              if (!origin && !trimmed) return null;

              if (origin?.kind === 'subworkflow_wakeup') {
                return (
                  <WakeupEventStrip
                    key={`${turn.id}-w-${idx}`}
                    turnId={`${turn.id}-${idx}`}
                    label={origin.label}
                    detailText={trimmed}
                    onOpenChild={
                      workflowRunsById[origin.childRunId] ? () => openOrigin(origin) : undefined
                    }
                  />
                );
              }

              if (origin?.kind === 'workflow_handoff') {
                const canOpen = Boolean(
                  (origin.sourceSessionId && sessionsById[origin.sourceSessionId]) ||
                  workflowRunsById[origin.sourceRunId],
                );
                return (
                  <PeekHandoffBlock
                    key={`${turn.id}-h-${idx}`}
                    origin={origin}
                    text={trimmed}
                    onOriginClick={canOpen ? () => openOrigin(origin) : undefined}
                  />
                );
              }

              return (
                <div key={`${turn.id}-u-${idx}`} className="flex min-w-0 flex-col items-end gap-1">
                  {origin ? (
                    <MessageOriginCapsule
                      origin={origin}
                      onClick={
                        origin.kind === 'session_message' && onOpenSession
                          ? () => openOrigin(origin)
                          : undefined
                      }
                    />
                  ) : null}
                  {trimmed ? (
                    <div
                      data-peek-user-bubble=""
                      className="max-w-[92%] min-w-0 overflow-hidden rounded-2xl rounded-br-sm bg-primary-soft/85 px-3 py-1.5 text-[12px] leading-snug text-foreground"
                    >
                      <CollapsibleUserText text={trimmed} maxHeightPx={84} />
                    </div>
                  ) : null}
                </div>
              );
            })}

            {trace ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  data-peek-capsule="collapsed_trace"
                  className={cn(
                    PEEK_CAPSULE_BASE_CLASS,
                    trace.hasError
                      ? 'border-destructive/35 bg-destructive-soft/75 text-destructive'
                      : 'text-muted-foreground',
                  )}
                >
                  {trace.hasError ? (
                    <AlertCircle className="size-3 shrink-0" />
                  ) : (
                    <Zap className="size-3 shrink-0 text-primary-text" />
                  )}
                  <span className="truncate">
                    {trace.onlyTrace
                      ? `${trace.stepCount} 步执行`
                      : trace.stepCount > 0
                        ? `执行过程 · ${trace.stepCount} 步`
                        : '执行过程'}
                  </span>
                </span>
              </div>
            ) : null}

            {segments.map((seg) =>
              seg.kind === 'pills' ? (
                <div key={seg.key} className="flex flex-wrap items-center gap-1.5">
                  {seg.items.map((item) => (
                    <PeekTurnCapsule
                      key={item.id}
                      item={item}
                      artifactsById={artifactsById}
                      tasksById={tasksById}
                      workflowRunsById={workflowRunsById}
                      sessionsById={sessionsById}
                      onOpenArtifact={onOpenArtifact}
                      onDrillIntoRun={onDrillIntoRun}
                      onOpenSession={onOpenSession}
                    />
                  ))}
                </div>
              ) : (
                <div
                  key={seg.key}
                  className="max-w-full min-w-0 overflow-x-hidden select-text text-[12.5px] leading-[1.6] text-foreground"
                >
                  <MarkdownProse content={seg.item.text} theme={theme} />
                </div>
              ),
            )}

            {turn.status === 'running' && !hasRunningItem && !hasAssistantText ? (
              <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-secondary/70 px-2.5 py-1 text-[11px] text-muted-foreground">
                <AuraOrbLoader size="xs" className="shrink-0" />
                <span>执行中...</span>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
