import { useMemo, useState } from 'react';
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
import { AlertCircle, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CollapsibleUserText } from '@/features/chat/CollapsibleUserText';
import { normalizeTurnUserMessages } from '@/features/chat/messageTurnUtils';
import {
  deriveToolTraceDisplay,
  ProcessDisclosure,
  ToolTrace,
  TraceItemsList,
} from '@/features/chat/ToolTrace';
import { partitionTurnSegments, type TurnSegment } from '@/features/chat/turnSegments';
import { WakeupEventStrip } from '@/features/workflows/WakeupEventStrip';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { PeekTurnCapsule } from './PeekTurnCapsule';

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

type VisibleBlock =
  | {
      readonly kind: 'trace';
      readonly key: string;
      readonly items: Extract<TurnSegment, { kind: 'trace' }>['items'];
      readonly isLatestSegment: boolean;
    }
  | {
      readonly kind: 'text';
      readonly key: string;
      readonly item: Extract<TurnItem, { type: 'assistant_text' }>;
    }
  | {
      readonly kind: 'pills';
      readonly key: string;
      readonly items: readonly TurnItem[];
    };

function buildVisibleBlocks(visibleSegments: readonly TurnSegment[]): VisibleBlock[] {
  const blocks: VisibleBlock[] = [];
  let pills: TurnItem[] = [];
  const flushPills = () => {
    if (pills.length === 0) return;
    blocks.push({ kind: 'pills', key: `pills-${pills[0]!.id}`, items: pills });
    pills = [];
  };

  visibleSegments.forEach((seg, segIdx) => {
    if (seg.kind === 'trace') {
      flushPills();
      blocks.push({
        kind: 'trace',
        key: seg.key,
        items: seg.items,
        isLatestSegment: segIdx === visibleSegments.length - 1,
      });
    } else if (seg.item.type === 'assistant_text') {
      flushPills();
      blocks.push({ kind: 'text', key: seg.key, item: seg.item });
    } else {
      pills.push(seg.item);
    }
  });
  flushPills();
  return blocks;
}

function PeekTurnRow({
  turn,
  theme,
  artifactsById,
  tasksById,
  workflowRunsById,
  sessionsById,
  onOpenArtifact,
  onDrillIntoRun,
  onOpenSession,
  onOpenOrigin,
}: {
  readonly turn: Turn;
  readonly theme: 'light' | 'dark';
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly tasksById: Readonly<Record<string, Task>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (runId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onOpenOrigin: (origin: MessageOrigin) => void;
}) {
  const [processExpanded, setProcessExpanded] = useState(false);
  const [prevTurnStatus, setPrevTurnStatus] = useState(turn.status);

  if (turn.status !== prevTurnStatus) {
    setPrevTurnStatus(turn.status);
    if (prevTurnStatus === 'running' && turn.status === 'completed') {
      setProcessExpanded(false);
    }
  }

  const isRunning = turn.status === 'running';
  const userMessages = normalizeTurnUserMessages(turn);
  const {
    collapsedProcessSegments,
    visibleSegments,
    processStepCount,
    processHasError,
    hasLazyCollapsedTrace,
    lazyCollapsedOnlyTrace,
  } = useMemo(
    () => partitionTurnSegments(turn.items, turn.status, turn.collapsedTrace),
    [turn.items, turn.status, turn.collapsedTrace],
  );
  const onlyCollapsedTrace =
    collapsedProcessSegments.length === 1 && collapsedProcessSegments[0]?.kind === 'trace'
      ? collapsedProcessSegments[0]
      : null;
  const visibleBlocks = useMemo(() => buildVisibleBlocks(visibleSegments), [visibleSegments]);
  const hasActiveTrace = visibleBlocks.some(
    (block) =>
      block.kind === 'trace' &&
      deriveToolTraceDisplay(block.items, isRunning, block.isLatestSegment).isTraceRunning,
  );
  const hasAssistantText = turn.items.some((item) => item.type === 'assistant_text');

  const handleToggleProcess = (nextOpen: boolean) => {
    setProcessExpanded(nextOpen);
    if (nextOpen && turn.collapsedTrace) {
      void useWorkbenchStore
        .getState()
        .hydrateTurnItems(turn.sessionId, turn.id)
        .then((ok) => {
          if (!ok) setProcessExpanded(false);
        });
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {userMessages.map((msg, idx) => {
        const trimmed = msg.text.trim();
        const origin = resolveEffectiveMessageOrigin(
          {
            origin: msg.origin ?? (idx === 0 ? turn.origin : undefined),
            originSessionId: msg.originSessionId ?? (idx === 0 ? turn.originSessionId : undefined),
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
                workflowRunsById[origin.childRunId] ? () => onOpenOrigin(origin) : undefined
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
              onOriginClick={canOpen ? () => onOpenOrigin(origin) : undefined}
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
                    ? () => onOpenOrigin(origin)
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

      <div data-turn-agent-body={turn.id} className="flex min-w-0 flex-col gap-2">
        {hasLazyCollapsedTrace ? (
          <ProcessDisclosure
            open={processExpanded}
            onOpenChange={handleToggleProcess}
            headline={
              lazyCollapsedOnlyTrace
                ? `${processStepCount} 步执行`
                : processStepCount > 0
                  ? `执行过程 · ${processStepCount} 步`
                  : '执行过程'
            }
            hasError={processHasError}
          >
            <div className="flex items-center py-1">
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            </div>
          </ProcessDisclosure>
        ) : onlyCollapsedTrace ? (
          <ToolTrace
            key={onlyCollapsedTrace.key}
            items={onlyCollapsedTrace.items}
            isTurnRunning={false}
            isLatestSegment={false}
            collapseOnComplete={turn.status === 'completed'}
            open={processExpanded}
            onOpenChange={setProcessExpanded}
          />
        ) : collapsedProcessSegments.length > 0 ? (
          <ProcessDisclosure
            open={processExpanded}
            onOpenChange={setProcessExpanded}
            headline={processStepCount > 0 ? `执行过程 · ${processStepCount} 步` : '执行过程'}
            hasError={processHasError}
          >
            {collapsedProcessSegments.map((seg) =>
              seg.kind === 'trace' ? (
                <TraceItemsList key={seg.key} items={seg.items} />
              ) : seg.item.type === 'assistant_text' ? (
                <div key={seg.key} className="min-w-0 text-[12px] text-secondary-foreground">
                  <MarkdownProse content={seg.item.text} theme={theme} />
                </div>
              ) : seg.item.type === 'user_input' ? (
                <PeekTurnCapsule
                  key={seg.key}
                  item={seg.item}
                  artifactsById={artifactsById}
                  tasksById={tasksById}
                  workflowRunsById={workflowRunsById}
                  sessionsById={sessionsById}
                  onOpenArtifact={onOpenArtifact}
                  onDrillIntoRun={onDrillIntoRun}
                  onOpenSession={onOpenSession}
                />
              ) : null,
            )}
          </ProcessDisclosure>
        ) : null}

        {visibleBlocks.map((block) =>
          block.kind === 'trace' ? (
            <ToolTrace
              key={block.key}
              items={block.items}
              isTurnRunning={isRunning}
              isLatestSegment={block.isLatestSegment}
            />
          ) : block.kind === 'pills' ? (
            <div key={block.key} className="flex min-w-0 flex-wrap items-center gap-1.5">
              {block.items.map((item) => (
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
              key={block.key}
              data-turn-assistant-turn={turn.id}
              data-turn-assistant-item={block.item.id}
              className="max-w-full min-w-0 overflow-x-hidden select-text text-[12.5px] leading-[1.6] text-foreground"
            >
              <MarkdownProse content={block.item.text} theme={theme} />
            </div>
          ),
        )}

        {isRunning && !hasActiveTrace && !hasAssistantText ? (
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-secondary/70 px-2.5 py-1 text-[11px] text-muted-foreground">
            <AuraOrbLoader size="xs" className="shrink-0" />
            <span>执行中...</span>
          </div>
        ) : null}
      </div>
    </div>
  );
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
 * Reuses main chat's `partitionTurnSegments`, `ProcessDisclosure`, and `ToolTrace` so execution
 * details stay collapsed by default while `assistant_text` and reference capsules stay scannable.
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
      {turns.map((turn) => (
        <PeekTurnRow
          key={turn.id}
          turn={turn}
          theme={theme}
          artifactsById={artifactsById}
          tasksById={tasksById}
          workflowRunsById={workflowRunsById}
          sessionsById={sessionsById}
          onOpenArtifact={onOpenArtifact}
          onDrillIntoRun={onDrillIntoRun}
          onOpenSession={onOpenSession}
          onOpenOrigin={openOrigin}
        />
      ))}
    </div>
  );
}
