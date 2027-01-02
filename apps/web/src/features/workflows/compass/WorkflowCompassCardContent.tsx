import type { RefObject } from 'react';
import type { WorkflowRun } from '@izzy/shared';
import { ArrowRight, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WorkflowProgressDisplay } from '@/features/workflows/inlineWorkflowCardHelpers';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';
import { CompassBranchTree } from './CompassBranchTree';

export interface CompassCtaDescriptor {
  readonly kind: 'advance' | 'focus';
  readonly label: string;
}

export interface WorkflowCompassCardContentProps {
  readonly cardRef?: RefObject<HTMLDivElement | null>;
  readonly treeRef?: RefObject<HTMLDivElement | null>;
  readonly lensRef?: RefObject<HTMLDivElement | null>;
  readonly showLens?: boolean;
  readonly cardDataAttrs?: Record<string, string | undefined>;
  readonly widthClass: string;
  readonly maxTreeHeightClass: string;
  readonly titleTextClass: string;
  readonly ctaRowDataAttr?: string;
  readonly className?: string;
  readonly onCardClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
  readonly rootRun: WorkflowRun;
  readonly viewedRunId: string;
  readonly rootRunId: string;
  readonly mode: 'graph' | 'chat';
  readonly focusedNodeId: string | null;
  readonly focusedSessionId: string | null;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly ancestrySet: ReadonlySet<string>;
  readonly manualExpand: Readonly<Record<string, boolean>>;
  readonly progress: WorkflowProgressDisplay;
  readonly ctaState: CompassCtaDescriptor | null;
  readonly onToggleExpand: (childRunId: string, next: boolean) => void;
  readonly onJumpToRun: (runId: string) => void;
  readonly onSelectNode: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onSelectNodeSession: (sessionId: string) => void;
  readonly onCtaClick: () => void;
}

/**
 * Shared Workflow Compass card body used by both desktop `WorkflowCompass` and
 * mobile `MobileWorkflowCompassOverlay` to guarantee identical flex shrinkage budgets,
 * exit badge alignment, tree rendering, and footer CTA structure.
 */
export function WorkflowCompassCardContent({
  cardRef,
  treeRef,
  lensRef,
  showLens = false,
  cardDataAttrs,
  widthClass,
  maxTreeHeightClass,
  titleTextClass,
  ctaRowDataAttr,
  className,
  onCardClick,
  rootRun,
  viewedRunId,
  rootRunId,
  mode,
  focusedNodeId,
  focusedSessionId,
  workflowRunsById,
  ancestrySet,
  manualExpand,
  progress,
  ctaState,
  onToggleExpand,
  onJumpToRun,
  onSelectNode,
  onSelectNodeSession,
  onCtaClick,
}: WorkflowCompassCardContentProps) {
  return (
    <div
      ref={cardRef}
      {...cardDataAttrs}
      onClick={onCardClick}
      className={cn(
        'relative flex flex-col overflow-hidden rounded-[22px]',
        widthClass,
        motionStyles.compassGlass,
        className,
      )}
    >
      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-3.5 pb-1.5">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-compass-root-run={rootRun.id}
          onClick={() => onJumpToRun(rootRun.id)}
          className={cn(
            'h-6 min-w-0 flex-1 justify-start gap-1.5 rounded-lg px-0 font-medium tracking-[-0.01em] hover:bg-transparent hover:text-foreground',
            titleTextClass,
          )}
        >
          <Workflow className="size-3.5 shrink-0 text-workflow-text/85" />
          <span className="truncate">{rootRun.name}</span>
        </Button>

        {progress.kind === 'exit' ? (
          <span className="inline-flex h-[18px] max-w-[96px] shrink-0 items-center rounded-full bg-workflow-soft/80 px-2 text-[9.5px] font-medium text-workflow-text">
            <span className="truncate">{progress.label}</span>
          </span>
        ) : progress.kind === 'hidden' ? null : (
          <span className="shrink-0 font-mono text-[10px] font-medium text-muted-foreground/55 tabular-nums">
            {progress.kind === 'count' ? `${progress.done}/${progress.total}` : progress.label}
          </span>
        )}
      </div>

      <div
        ref={treeRef}
        className={cn(
          'relative z-10 flex flex-col overflow-y-auto px-3.5 pt-0.5 pb-3 [scrollbar-width:thin]',
          maxTreeHeightClass,
        )}
      >
        {showLens ? (
          <div
            ref={lensRef}
            data-compass-lens=""
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute z-0 w-[1.5px] rounded-full opacity-0',
              motionStyles.compassViewfinderRail,
            )}
          />
        ) : null}
        <div className="relative z-10 pl-1.5">
          <CompassBranchTree
            run={rootRun}
            workflowRunsById={workflowRunsById}
            mode={mode}
            rootRunId={rootRunId}
            viewedRunId={viewedRunId}
            focusedNodeId={focusedNodeId}
            focusedSessionId={focusedSessionId}
            ancestrySet={ancestrySet}
            manualExpand={manualExpand}
            onToggleExpand={onToggleExpand}
            onJumpToRun={onJumpToRun}
            onSelectNode={onSelectNode}
            onSelectNodeSession={onSelectNodeSession}
          />
        </div>
      </div>

      {ctaState ? (
        <div
          data-compass-row={ctaRowDataAttr}
          className="relative z-10 border-t border-border/30 px-3 pt-1.5 pb-2.5"
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-compass-advance=""
            data-compass-cta={ctaState.kind}
            onClick={onCtaClick}
            className="h-8 w-full justify-between rounded-[12px] px-2.5 text-[11.5px] font-medium text-warning-text/90 hover:bg-warning-soft/55 hover:text-warning-text"
          >
            <span className="min-w-0 truncate">{ctaState.label}</span>
            <ArrowRight className="size-3.5 shrink-0" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
