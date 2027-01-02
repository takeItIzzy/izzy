import {
  formatUserInputCapsuleSummary,
  type ArtifactMeta,
  type Session,
  type Task,
  type Turn,
  type TurnItem,
  type WorkflowRun,
} from '@izzy/shared';
import {
  AlertCircle,
  Brain,
  ChevronRight,
  CornerDownRight,
  Layers,
  ListChecks,
  ListTodo,
  Loader2,
  MessageSquare,
  Zap,
} from 'lucide-react';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { Button } from '@/components/ui/button';
import {
  extractWorkflowGoalSubtitle,
  resolveWorkflowProgressDisplay,
} from '@/features/workflows/inlineWorkflowCardHelpers';
import { cn } from '@/lib/utils';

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

const CAPSULE_BASE_CLASS =
  'inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-border/75 bg-secondary/75 px-2.5 text-[11px] text-secondary-foreground';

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

function PeekTurnCapsule({
  item,
  artifactsById,
  tasksById,
  workflowRunsById,
  sessionsById,
  onOpenArtifact,
  onDrillIntoRun,
  onOpenSession,
}: {
  readonly item: TurnItem;
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly tasksById: Readonly<Record<string, Task>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (runId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
}) {
  if (item.type === 'tool_call') {
    const label = item.tool.summary || item.tool.name;
    const isError = item.tool.status === 'error';
    return (
      <span
        data-peek-capsule="tool_call"
        className={cn(
          CAPSULE_BASE_CLASS,
          isError && 'border-destructive/35 bg-destructive-soft/75 text-destructive',
        )}
      >
        {item.tool.status === 'running' ? (
          <AuraOrbLoader size="xs" className="shrink-0" />
        ) : isError ? (
          <AlertCircle className="size-3 shrink-0" />
        ) : (
          <Zap className="size-3 shrink-0 text-primary-text" />
        )}
        <span className="truncate">{label}</span>
      </span>
    );
  }

  if (item.type === 'reasoning') {
    const text = item.text.trim() || '思考过程';
    return (
      <span
        data-peek-capsule="reasoning"
        className={cn(CAPSULE_BASE_CLASS, 'text-muted-foreground')}
      >
        <Brain className="size-3 shrink-0" />
        <span className="max-w-[260px] truncate">{text}</span>
      </span>
    );
  }

  if (item.type === 'artifact_ref') {
    const art = artifactsById[item.artifactId];
    if (!art) return null;
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-peek-capsule="artifact"
        onClick={() => onOpenArtifact?.(art.id)}
        className="h-6 max-w-full gap-1.5 rounded-full border border-border/80 bg-card/85 px-2.5 text-[11px] font-medium text-foreground hover:bg-card"
      >
        <ArtifactTypeIcon kind={art.kind} />
        <span className="truncate">{art.title}</span>
      </Button>
    );
  }

  if (item.type === 'task_ref') {
    const task = tasksById[item.taskId];
    if (!task) return null;
    return (
      <span
        data-peek-capsule="task"
        className={cn(CAPSULE_BASE_CLASS, 'border-border/80 bg-card/85')}
      >
        <ListTodo className="size-3 shrink-0 text-warning" />
        <span className="truncate">{task.title}</span>
      </span>
    );
  }

  if (item.type === 'workflow_run_ref') {
    const child = workflowRunsById[item.runId];
    if (!child) return null;
    const progress = resolveWorkflowProgressDisplay({
      run: child,
      partialCompletedFallback: 'label',
    });
    const goalSubtitle = extractWorkflowGoalSubtitle(child.goal, child.name);
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-peek-capsule="subworkflow"
        title={goalSubtitle ? `${child.name} — ${goalSubtitle}` : child.name}
        onClick={() => onDrillIntoRun?.(child.id)}
        className="h-6 max-w-full gap-1.5 rounded-full border border-workflow/25 bg-workflow-soft/75 px-2.5 text-[11px] font-medium text-workflow-text hover:bg-workflow-soft"
      >
        <Layers className="size-3 shrink-0" />
        <span className="truncate">{child.name}</span>
        <span className="font-mono text-[10px] opacity-80 tabular-nums">
          {progress.kind === 'count' ? `${progress.done}/${progress.total}` : progress.label}
        </span>
        <ChevronRight className="size-3 shrink-0" />
      </Button>
    );
  }

  if (item.type === 'session_ref') {
    const ses = sessionsById[item.sessionId];
    if (!ses) return null;
    return (
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-peek-capsule="session"
        onClick={() => onOpenSession?.(ses.id)}
        className="h-6 max-w-full gap-1.5 rounded-full border border-border/80 bg-card/85 px-2.5 text-[11px] font-medium text-secondary-foreground hover:bg-card hover:text-foreground"
      >
        <MessageSquare className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate">{ses.title}</span>
        <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
      </Button>
    );
  }

  if (item.type === 'user_input') {
    return (
      <span
        data-peek-capsule="user_input"
        className={cn(CAPSULE_BASE_CLASS, 'border-primary/25 bg-primary-soft/55 text-foreground')}
      >
        <ListChecks className="size-3 shrink-0 text-primary-text" />
        <span className="max-w-[280px] truncate">{formatUserInputCapsuleSummary(item)}</span>
      </span>
    );
  }

  if (item.type === 'error') {
    return (
      <span
        data-peek-capsule="error"
        className={cn(
          CAPSULE_BASE_CLASS,
          'border-destructive/35 bg-destructive-soft/80 text-destructive',
        )}
      >
        <AlertCircle className="size-3 shrink-0" />
        <span className="max-w-[280px] truncate">{item.message}</span>
      </span>
    );
  }

  if (item.type === 'user_steer') {
    const text = item.text.trim() || '补充指令';
    return (
      <span
        data-peek-capsule="user_steer"
        className={cn(CAPSULE_BASE_CLASS, 'border-primary/25 bg-primary-soft/65 text-foreground')}
      >
        <CornerDownRight className="size-3 shrink-0 text-primary-text" />
        <span className="max-w-[260px] truncate">{text}</span>
      </span>
    );
  }

  return null;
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

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {turns.map((turn) => {
        const userTexts =
          turn.userMessages && turn.userMessages.length > 0
            ? turn.userMessages.map((msg) => msg.text.trim()).filter(Boolean)
            : turn.userText.trim()
              ? [turn.userText.trim()]
              : [];
        const segments = groupTurnItems(turn.items);
        const trace = turn.collapsedTrace;
        const hasRunningItem = turn.items.some(
          (item) => item.type === 'tool_call' && item.tool.status === 'running',
        );
        const hasAssistantText = turn.items.some((item) => item.type === 'assistant_text');

        return (
          <div key={turn.id} className="flex flex-col gap-2">
            {userTexts.map((text, idx) => (
              <div
                key={`${turn.id}-u-${idx}`}
                className="self-end rounded-2xl rounded-br-sm bg-primary-soft/85 px-3 py-1.5 text-[12px] leading-snug break-words text-foreground"
              >
                {text}
              </div>
            ))}

            {trace ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  data-peek-capsule="collapsed_trace"
                  className={cn(
                    CAPSULE_BASE_CLASS,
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
                  className="min-w-0 select-text text-[12.5px] leading-[1.6] text-foreground"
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
