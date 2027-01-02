import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CircleArrowRight,
  HelpCircle,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { WorkflowRun } from '@/store/workflowStoreTypes';
import type { WorkflowNodeAttention } from './workflowNodeAttention';

export interface WorkflowInspectorAttentionSectionProps {
  readonly run: WorkflowRun;
  readonly attention: WorkflowNodeAttention;
  readonly lastSessionId?: string;
  readonly hasRuntimeDetails: boolean;
  readonly onRetry: (runId: string) => void;
  readonly onResolveLimit: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onAdvance: (runId: string, edgeId?: string) => void;
}

export function WorkflowInspectorAttentionSection({
  run,
  attention,
  lastSessionId,
  hasRuntimeDetails,
  onRetry,
  onResolveLimit,
  onOpenSession,
  onAdvance,
}: WorkflowInspectorAttentionSectionProps) {
  const sectionClass = cn(
    'flex flex-col gap-2 px-4 py-3',
    hasRuntimeDetails && 'border-b border-border',
  );

  if (attention.kind === 'error') {
    return (
      <section data-inspector-error className={sectionClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            {attention.headerLabel}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-inspector-retry
            onClick={() => onRetry(run.id)}
            className="-mr-1.5 h-6 gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-destructive hover:bg-destructive-soft hover:text-destructive"
          >
            <RotateCcw className="size-3" />
            <span>重试</span>
          </Button>
        </div>
        <div className="flex items-start gap-2 rounded-lg bg-destructive-soft px-2.5 py-2 text-destructive">
          <AlertCircle className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 font-mono text-[11.5px] leading-relaxed break-words">
            {attention.message}
          </p>
        </div>
      </section>
    );
  }

  if (attention.kind === 'paused_limit') {
    return (
      <section data-inspector-limit className={sectionClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            {attention.headerLabel}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-inspector-limit-terminate
            onClick={() => onResolveLimit(run.id, 'terminate')}
            className="-mr-1.5 h-6 rounded-md px-1.5 text-[11.5px] font-medium text-destructive hover:bg-destructive-soft hover:text-destructive"
          >
            终止
          </Button>
        </div>
        <div className="flex items-start gap-2 rounded-lg bg-warning-soft px-2.5 py-2 text-warning-text">
          <AlertTriangle className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 text-[12px] leading-relaxed break-words">{attention.message}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(attention.branchOptions ?? []).map(({ edge, targetTitle, isExit }) => {
            const label = isExit ? `走「${targetTitle}」` : `进入「${targetTitle}」`;
            return (
              <Button
                key={edge.id}
                type="button"
                size="xs"
                data-limit-branch-btn={edge.id}
                title={label}
                onClick={() => onResolveLimit(run.id, 'branch', edge.id)}
                className="h-7 max-w-full min-w-0 flex-1 rounded-lg px-2.5 text-[11.5px] font-medium"
              >
                <span className="truncate">{label}</span>
              </Button>
            );
          })}
          <Button
            type="button"
            variant="secondary"
            size="xs"
            data-limit-add-round-btn
            onClick={() => onResolveLimit(run.id, 'add_round')}
            className="h-7 flex-1 rounded-lg px-2.5 text-[11.5px] font-medium"
          >
            再加 1 轮 Review
          </Button>
        </div>
      </section>
    );
  }

  if (attention.kind === 'waiting_input') {
    return (
      <section data-inspector-waiting-input className={sectionClass}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-muted-foreground">
            {attention.headerLabel}
          </span>
          {lastSessionId ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-inspector-answer-btn
              onClick={() => onOpenSession(lastSessionId)}
              className="-mr-1.5 h-6 gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-primary-text hover:bg-accent hover:text-primary-text"
            >
              <span>去回答</span>
              <ArrowUpRight className="size-3" />
            </Button>
          ) : null}
        </div>
        <div className="flex items-start gap-2 rounded-lg bg-warning-soft px-2.5 py-2 text-warning-text">
          <HelpCircle className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 text-[12px] leading-relaxed break-words">{attention.message}</p>
        </div>
      </section>
    );
  }

  const outEdges = attention.outEdges ?? [];
  return (
    <section data-inspector-no-handoff className={sectionClass}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-muted-foreground">
          {attention.headerLabel}
        </span>
      </div>
      <div className="flex items-start gap-2 rounded-lg bg-warning-soft px-2.5 py-2 text-warning-text">
        <CircleArrowRight className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
        <p className="min-w-0 text-[12px] leading-relaxed break-words">{attention.message}</p>
      </div>
      {outEdges.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {outEdges.map((edge, idx) => {
            const edgeLabel = edge.label || '流转';
            const fullLabel = `推进：${edgeLabel}`;
            return (
              <Button
                key={edge.id}
                type="button"
                variant={idx === 0 ? 'default' : 'secondary'}
                size="xs"
                data-inspector-advance-edge={edge.id}
                title={fullLabel}
                onClick={() => onAdvance(run.id, edge.id)}
                className="h-7 max-w-full min-w-0 shrink rounded-lg px-2.5 text-[11.5px] font-medium"
              >
                <span className="truncate">{fullLabel}</span>
              </Button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="default"
            size="xs"
            data-inspector-advance-complete
            onClick={() => onAdvance(run.id)}
            className="h-7 rounded-lg px-2.5 text-[11.5px] font-medium"
          >
            继续推进
          </Button>
        </div>
      )}
    </section>
  );
}
