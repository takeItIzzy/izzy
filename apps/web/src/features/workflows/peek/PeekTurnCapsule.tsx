import type { ArtifactMeta, Session, Task, TurnItem, WorkflowRun } from '@izzy/shared';
import {
  AlertCircle,
  Brain,
  ChevronRight,
  CornerDownRight,
  Layers,
  ListChecks,
  ListTodo,
  MessageSquare,
  Zap,
} from 'lucide-react';
import { formatUserInputCapsuleSummary } from '@izzy/shared';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Button } from '@/components/ui/button';
import {
  extractWorkflowGoalSubtitle,
  resolveWorkflowProgressDisplay,
} from '@/features/workflows/inlineWorkflowCardHelpers';
import { cn } from '@/lib/utils';

export const PEEK_CAPSULE_BASE_CLASS =
  'inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-border/75 bg-secondary/75 px-2.5 text-[11px] text-secondary-foreground';

export interface PeekTurnCapsuleProps {
  readonly item: TurnItem;
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly tasksById: Readonly<Record<string, Task>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (runId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
}

export function PeekTurnCapsule({
  item,
  artifactsById,
  tasksById,
  workflowRunsById,
  sessionsById,
  onOpenArtifact,
  onDrillIntoRun,
  onOpenSession,
}: PeekTurnCapsuleProps) {
  if (item.type === 'tool_call') {
    const label = item.tool.summary || item.tool.name;
    const isError = item.tool.status === 'error';
    return (
      <span
        data-peek-capsule="tool_call"
        className={cn(
          PEEK_CAPSULE_BASE_CLASS,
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
        className={cn(PEEK_CAPSULE_BASE_CLASS, 'text-muted-foreground')}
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
        className={cn(PEEK_CAPSULE_BASE_CLASS, 'border-border/80 bg-card/85')}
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
        className={cn(
          PEEK_CAPSULE_BASE_CLASS,
          'border-primary/25 bg-primary-soft/55 text-foreground',
        )}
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
          PEEK_CAPSULE_BASE_CLASS,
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
        className={cn(
          PEEK_CAPSULE_BASE_CLASS,
          'border-primary/25 bg-primary-soft/65 text-foreground',
        )}
      >
        <CornerDownRight className="size-3 shrink-0 text-primary-text" />
        <span className="max-w-[260px] truncate">{text}</span>
      </span>
    );
  }

  return null;
}
