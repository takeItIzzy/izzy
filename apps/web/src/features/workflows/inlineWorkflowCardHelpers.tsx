import { useEffect, useRef, useState } from 'react';
import type { WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { AlertCircle, AlertTriangle, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import styles from './InlineWorkflowCard.module.css';
import type { WorkflowNodeVisualTone } from './workflowCardStyles';
import type { SubworkflowBubbledAttention } from './workflowHierarchySelectors';

export const INLINE_WORKFLOW_WINDOW_THRESHOLD = 4;
export const INLINE_WORKFLOW_WINDOW_SIZE = 3;

export interface InlineWorkflowWindow {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly visibleNodes: readonly WorkflowNodeDef[];
  readonly leftOverflow: number;
  readonly rightOverflow: number;
  readonly leftHiddenNodes: readonly WorkflowNodeDef[];
  readonly rightHiddenNodes: readonly WorkflowNodeDef[];
  readonly isWindowed: boolean;
}

export const OVERFLOW_PILL_CLASS_BY_TONE: Record<WorkflowNodeVisualTone, string> = {
  done: 'border-success/35 bg-success/12 text-success',
  error: 'border-destructive/35 bg-destructive/12 text-destructive',
  waiting_input: 'border-warning/40 bg-warning/15 text-warning-text',
  running: 'border-primary/40 bg-primary/15 text-primary-text',
  pending: 'border-foreground/20 bg-background/25 text-muted-foreground',
  template: 'border-foreground/20 bg-background/25 text-muted-foreground',
};

export const SHADOW_CLASS_BY_TONE: Record<WorkflowNodeVisualTone, string> = {
  running: '[box-shadow:var(--ds-wf-node-shadow-running)]',
  waiting_input: '[box-shadow:var(--ds-wf-node-shadow-waiting)]',
  done: '[box-shadow:var(--ds-wf-node-shadow-done)]',
  error: '[box-shadow:var(--ds-wf-node-shadow-error)]',
  pending: '[box-shadow:var(--ds-wf-node-shadow)]',
  template: '[box-shadow:var(--ds-wf-node-shadow)]',
};

export function resolveTone(
  run: WorkflowRun,
  bubbled?: SubworkflowBubbledAttention | null,
): WorkflowNodeVisualTone {
  if (bubbled?.kind === 'error') return 'error';
  if (bubbled) return 'waiting_input';
  if (run.status === 'running') return 'running';
  if (run.status === 'completed') return 'done';
  if (
    run.status === 'paused_limit' ||
    run.status === 'waiting_input' ||
    run.status === 'stopped_without_handoff'
  ) {
    return 'waiting_input';
  }
  if (run.status === 'error') return 'error';
  return 'pending';
}

export function resolveStatusMeta(
  run: WorkflowRun,
  bubbled?: SubworkflowBubbledAttention | null,
): {
  readonly label: string;
  readonly dotClass: string;
  readonly textClass: string;
} {
  if (bubbled?.kind === 'error' || run.status === 'error') {
    return { label: '报错', dotClass: 'bg-destructive', textClass: 'text-destructive' };
  }
  if (bubbled) {
    return { label: bubbled.label, dotClass: 'bg-warning', textClass: 'text-warning-text' };
  }
  if (run.status === 'completed') {
    return { label: '已完成', dotClass: 'bg-success', textClass: 'text-muted-foreground' };
  }
  if (
    run.status === 'paused_limit' ||
    run.status === 'waiting_input' ||
    run.status === 'stopped_without_handoff'
  ) {
    return { label: '待处理', dotClass: 'bg-warning', textClass: 'text-warning-text' };
  }
  if (run.status === 'paused') {
    return {
      label: '已暂停',
      dotClass: 'bg-muted-foreground/60',
      textClass: 'text-muted-foreground',
    };
  }
  return {
    label: '运行中',
    dotClass: 'bg-primary animate-pulse',
    textClass: 'text-muted-foreground',
  };
}

export function resolveStepState(
  run: WorkflowRun | null | undefined,
  node: WorkflowNodeDef,
): {
  readonly status: WorkflowNodeVisualTone;
  readonly round: number;
  readonly statusLabel: string;
  readonly skipped: boolean;
} {
  if (!run) {
    return { status: 'pending', round: 0, statusLabel: '待执行', skipped: false };
  }
  const isAtLimitOrWait =
    run.currentNodeId === node.id &&
    (run.status === 'paused_limit' ||
      run.status === 'waiting_input' ||
      run.status === 'stopped_without_handoff');
  const ns = run.nodeStates[node.id];
  const raw = ns?.status ?? 'pending';
  const skipped = run.status === 'completed' && raw === 'pending';
  const status: WorkflowNodeVisualTone =
    isAtLimitOrWait || raw === 'waiting_subworkflow' ? 'waiting_input' : raw;
  const statusLabel = isAtLimitOrWait
    ? run.status === 'paused_limit'
      ? '达上限'
      : run.status === 'stopped_without_handoff'
        ? '待推进'
        : '待确认'
    : status === 'done'
      ? '已完成'
      : status === 'running'
        ? '运行中'
        : status === 'error'
          ? '报错'
          : raw === 'waiting_subworkflow'
            ? '等待子流'
            : raw === 'waiting_input'
              ? '待确认'
              : skipped
                ? '已跳过'
                : '待执行';
  return { status, round: ns?.round ?? 0, statusLabel, skipped };
}

export type WorkflowProgressDisplay =
  | { readonly kind: 'exit'; readonly label: string }
  | { readonly kind: 'completed_label'; readonly label: '已完成' }
  | { readonly kind: 'hidden' }
  | { readonly kind: 'count'; readonly done: number; readonly total: number };

export type WorkflowProgressLabelDisplay = Exclude<
  WorkflowProgressDisplay,
  { readonly kind: 'hidden' }
>;

export function resolveWorkflowProgressDisplay(opts: {
  readonly run?: WorkflowRun | null;
  readonly doneCount?: number;
  readonly totalCount?: number;
  readonly completedExitLabel?: string | null;
  readonly partialCompletedFallback: 'label';
}): WorkflowProgressLabelDisplay;
export function resolveWorkflowProgressDisplay(opts: {
  readonly run?: WorkflowRun | null;
  readonly doneCount?: number;
  readonly totalCount?: number;
  readonly completedExitLabel?: string | null;
  readonly partialCompletedFallback: 'hide';
}): WorkflowProgressDisplay;
export function resolveWorkflowProgressDisplay(opts: {
  readonly run?: WorkflowRun | null;
  readonly doneCount?: number;
  readonly totalCount?: number;
  readonly completedExitLabel?: string | null;
  readonly partialCompletedFallback: 'hide' | 'label';
}): WorkflowProgressDisplay {
  const { run, completedExitLabel, partialCompletedFallback } = opts;
  const exitLabel =
    completedExitLabel?.trim() ||
    (run?.completedExitId
      ? (run.graph.exits?.find((ex) => ex.id === run.completedExitId)?.label ?? run.completedExitId)
      : null);
  if (exitLabel) return { kind: 'exit', label: exitLabel };
  const total = opts.totalCount ?? run?.graph.nodes.length ?? 0;
  const done =
    opts.doneCount ??
    (run ? run.graph.nodes.filter((n) => run.nodeStates[n.id]?.status === 'done').length : 0);
  if (run?.status === 'completed' && total > 0 && done < total) {
    return partialCompletedFallback === 'label'
      ? { kind: 'completed_label', label: '已完成' }
      : { kind: 'hidden' };
  }
  return { kind: 'count', done, total };
}

export function extractWorkflowGoalSubtitle(
  goal: string | null | undefined,
  runName: string,
): string | null {
  if (!goal) return null;
  const firstLine = goal
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return null;
  const cleaned = firstLine
    .replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/, '')
    .replace(/^(`|\*\*|__)(.*)\1$/, '$2')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
  if (!cleaned || cleaned === runName.trim()) return null;
  return cleaned;
}

export function getStepTitleClass(status: WorkflowNodeVisualTone): string {
  if (status === 'running' || status === 'waiting_input' || status === 'error') {
    return 'font-semibold text-foreground';
  }
  if (status === 'done') return 'font-medium text-foreground/90';
  return 'font-normal text-foreground/60';
}

export function getStepStatusTextClass(status: WorkflowNodeVisualTone): string {
  if (status === 'running') return 'font-medium text-primary-text';
  if (status === 'done') return 'text-secondary-foreground/85';
  if (status === 'waiting_input') return 'font-medium text-warning-text';
  if (status === 'error') return 'font-medium text-destructive';
  return 'text-muted-foreground/80';
}

export function resolveInlineWorkflowWindow(
  run: WorkflowRun | null | undefined,
  fallbackNodes?: readonly WorkflowNodeDef[],
): InlineWorkflowWindow {
  const nodes = run ? run.graph.nodes : (fallbackNodes ?? []);
  if (nodes.length <= INLINE_WORKFLOW_WINDOW_THRESHOLD) {
    return {
      startIndex: 0,
      endIndex: nodes.length,
      visibleNodes: nodes,
      leftOverflow: 0,
      rightOverflow: 0,
      leftHiddenNodes: [],
      rightHiddenNodes: [],
      isWindowed: false,
    };
  }

  if (!run) {
    const endIndex = INLINE_WORKFLOW_WINDOW_SIZE;
    const rightHiddenNodes = nodes.slice(endIndex);
    return {
      startIndex: 0,
      endIndex,
      visibleNodes: nodes.slice(0, endIndex),
      leftOverflow: 0,
      rightOverflow: rightHiddenNodes.length,
      leftHiddenNodes: [],
      rightHiddenNodes,
      isWindowed: true,
    };
  }

  const maxStart = nodes.length - INLINE_WORKFLOW_WINDOW_SIZE;
  let startIndex: number;

  if (run.status === 'completed') {
    const lastDoneIdx = nodes.findLastIndex((n) => run.nodeStates[n.id]?.status === 'done');
    startIndex = lastDoneIdx >= 0 ? Math.max(0, Math.min(lastDoneIdx - 1, maxStart)) : maxStart;
  } else {
    let anchorIndex = -1;
    if (run.currentNodeId) {
      anchorIndex = nodes.findIndex((n) => n.id === run.currentNodeId);
    }
    if (anchorIndex === -1) {
      anchorIndex = nodes.findIndex((n) => run.nodeStates[n.id]?.status === 'error');
    }
    if (anchorIndex === -1) {
      anchorIndex = nodes.findIndex((n) => {
        const st = run.nodeStates[n.id]?.status;
        return st === 'running' || st === 'waiting_input' || st === 'waiting_subworkflow';
      });
    }
    if (anchorIndex === -1) {
      if (nodes.every((n) => run.nodeStates[n.id]?.status === 'done')) {
        anchorIndex = nodes.length - 1;
      } else {
        const lastDoneIdx = nodes.findLastIndex((n) => run.nodeStates[n.id]?.status === 'done');
        anchorIndex = lastDoneIdx >= 0 ? Math.min(lastDoneIdx + 1, nodes.length - 1) : 0;
      }
    }
    startIndex = Math.max(0, Math.min(anchorIndex - 1, maxStart));
  }

  const endIndex = startIndex + INLINE_WORKFLOW_WINDOW_SIZE;
  const leftHiddenNodes = nodes.slice(0, startIndex);
  const rightHiddenNodes = nodes.slice(endIndex);

  return {
    startIndex,
    endIndex,
    visibleNodes: nodes.slice(startIndex, endIndex),
    leftOverflow: leftHiddenNodes.length,
    rightOverflow: rightHiddenNodes.length,
    leftHiddenNodes,
    rightHiddenNodes,
    isWindowed: true,
  };
}

export function resolveOverflowBadgeTone(
  run: WorkflowRun | null | undefined,
  hiddenNodes: readonly WorkflowNodeDef[],
): WorkflowNodeVisualTone {
  if (!run || hiddenNodes.length === 0) return 'pending';
  const statuses = hiddenNodes.map((node) => resolveStepState(run, node).status);
  if (statuses.includes('error')) return 'error';
  if (statuses.includes('waiting_input')) return 'waiting_input';
  if (statuses.includes('running')) return 'running';
  if (statuses.every((s) => s === 'done')) return 'done';
  return 'pending';
}

export function InlineWorkflowStepGlyph({ status }: { readonly status: WorkflowNodeVisualTone }) {
  const prevStatusRef = useRef<WorkflowNodeVisualTone>(status);
  const [transitioned, setTransitioned] = useState(false);

  useEffect(() => {
    if (prevStatusRef.current !== status) {
      prevStatusRef.current = status;
      setTransitioned(true);
    }
  }, [status]);

  return (
    <span
      className={styles.stepGlyph}
      data-tone={status}
      data-transitioned={transitioned ? 'true' : 'false'}
      aria-hidden="true"
    >
      <span className={styles.stepGlyphLayer} data-layer="pending">
        <span className="size-1 rounded-full bg-foreground/30" />
      </span>
      <span className={styles.stepGlyphLayer} data-layer="running">
        <span className={cn('size-1.5 rounded-full bg-primary', styles.runningDot)} />
      </span>
      <span className={styles.stepGlyphLayer} data-layer="done">
        <Check className="size-2.5 stroke-[2.5]" aria-hidden="true" />
      </span>
      <span className={styles.stepGlyphLayer} data-layer="waiting_input">
        <AlertTriangle className="size-2.5" aria-hidden="true" />
      </span>
      <span className={styles.stepGlyphLayer} data-layer="error">
        <AlertCircle className="size-2.5" aria-hidden="true" />
      </span>
    </span>
  );
}

export function renderStepGlyph(status: WorkflowNodeVisualTone) {
  return <InlineWorkflowStepGlyph status={status} />;
}

export function shouldOpenWorkflowRunAfterLaunch(
  workspaceId: string,
  runId: string,
  activeWorkflowRunIdByWorkspace: Readonly<Record<string, string | null>>,
): boolean {
  return activeWorkflowRunIdByWorkspace[workspaceId] === runId;
}

export async function startDraftAndOpenIfNeeded(opts: {
  readonly runId: string;
  readonly workspaceId: string;
  readonly startDraftWorkflowRun: (runId: string) => Promise<void>;
  readonly getActiveRunByWorkspace: () => Readonly<Record<string, string | null>>;
  readonly onOpenRun?: (workspaceId: string, runId: string) => void;
}): Promise<void> {
  await opts.startDraftWorkflowRun(opts.runId);
  if (
    opts.onOpenRun &&
    shouldOpenWorkflowRunAfterLaunch(opts.workspaceId, opts.runId, opts.getActiveRunByWorkspace())
  ) {
    opts.onOpenRun(opts.workspaceId, opts.runId);
  }
}
