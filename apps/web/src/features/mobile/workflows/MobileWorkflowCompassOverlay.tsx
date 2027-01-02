import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowRun } from '@izzy/shared';
import { ArrowRight, ChevronDown, GitBranch, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CompassBranchTree, StatusNodeDot } from '@/features/workflows/compass/CompassBranchTree';
import { resolveCompassCta } from '@/features/workflows/compass/WorkflowCompass';
import { resolveWorkflowProgressDisplay } from '@/features/workflows/inlineWorkflowCardHelpers';
import {
  resolveDeepAttention,
  selectRunAncestryPath,
} from '@/features/workflows/workflowHierarchySelectors';
import { escapeAttrValue } from '@/features/workflows/workflowTabGrouping';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface MobileWorkflowCompassOverlayProps {
  readonly mode: 'graph' | 'chat';
  readonly rootRunId: string;
  readonly viewedRunId: string;
  readonly focusedNodeId: string | null;
  readonly focusedSessionId: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly inline?: boolean;
  readonly workflowRunsById?: Readonly<Record<string, WorkflowRun>>;
  readonly onJumpToRun: (runId: string) => void;
  readonly onSelectNodeInGraph?: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onSelectNodeSession: (sessionId: string) => void;
  readonly onAdvanceRun?: (runId: string, explicitEdgeId?: string) => void;
  readonly onFocusAttentionNode?: (runId: string, nodeId: string, sessionId: string | null) => void;
}

/**
 * Compact mobile Workflow Compass trigger capsule + anchored frosted popover.
 * Reuses `CompassBranchTree` and matte 1.5px vertical depth hairline with NO 回图 button.
 */
export function MobileWorkflowCompassOverlay({
  mode,
  rootRunId,
  viewedRunId,
  focusedNodeId,
  focusedSessionId,
  open,
  onOpenChange,
  inline = false,
  workflowRunsById: workflowRunsByIdProp,
  onJumpToRun,
  onSelectNodeInGraph,
  onSelectNodeSession,
  onAdvanceRun,
  onFocusAttentionNode,
}: MobileWorkflowCompassOverlayProps) {
  const storeRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowRunsById = workflowRunsByIdProp ?? storeRunsById;

  const [manualExpand, setManualExpand] = useState<Record<string, boolean>>({});
  const [prevViewedKey, setPrevViewedKey] = useState(viewedRunId);
  if (viewedRunId !== prevViewedKey) {
    setPrevViewedKey(viewedRunId);
    setManualExpand({});
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpenChange, open]);

  const rootRun = workflowRunsById[rootRunId];
  const viewedRun = workflowRunsById[viewedRunId] ?? rootRun;
  const ancestrySet = useMemo(
    () => new Set(selectRunAncestryPath(workflowRunsById, viewedRunId)),
    [viewedRunId, workflowRunsById],
  );

  const deepAttention = useMemo(
    () => (rootRun ? resolveDeepAttention(rootRun, workflowRunsById) : null),
    [rootRun, workflowRunsById],
  );

  const focusedNodeMeta = useMemo(() => {
    if (!viewedRun) return null;
    const matchedNode = focusedNodeId
      ? viewedRun.graph.nodes.find((n) => n.id === focusedNodeId)
      : focusedSessionId
        ? viewedRun.graph.nodes.find((n) =>
            viewedRun.nodeStates[n.id]?.sessionIds.includes(focusedSessionId),
          )
        : undefined;
    if (!matchedNode) return null;
    const ns = viewedRun.nodeStates[matchedNode.id];
    if (!ns) return null;
    return { run: viewedRun, node: matchedNode, ns };
  }, [focusedNodeId, focusedSessionId, viewedRun]);

  const ctaState = useMemo(() => (viewedRun ? resolveCompassCta(viewedRun) : null), [viewedRun]);

  useLayoutEffect(() => {
    if (!open) return;
    const tree = treeRef.current;
    const lens = lensRef.current;
    if (!tree || !lens) return;
    const activeBranch = tree.querySelector<HTMLElement>(
      `[data-compass-run="${escapeAttrValue(viewedRunId)}"]`,
    );
    if (!activeBranch) {
      lens.style.opacity = '0';
      return;
    }
    const treeRect = tree.getBoundingClientRect();
    const branchRect = activeBranch.getBoundingClientRect();
    const nextLeft = Math.max(8, branchRect.left - treeRect.left - 0.75);
    const nextTop = branchRect.top - treeRect.top + tree.scrollTop + 10;
    const nextH = Math.max(12, branchRect.height - 20);
    lens.style.left = `${nextLeft.toFixed(1)}px`;
    lens.style.top = `${nextTop.toFixed(1)}px`;
    lens.style.height = `${nextH.toFixed(1)}px`;
    lens.style.opacity = '1';
  }, [manualExpand, open, viewedRunId]);

  if (!rootRun || !viewedRun) return null;

  const progress = resolveWorkflowProgressDisplay({
    run: viewedRun,
    partialCompletedFallback: 'label',
  });
  const shortRunName = viewedRun.name.replace(/与验证$|子流$/, '');

  const handleCtaClick = () => {
    if (!ctaState) return;
    if (ctaState.kind === 'advance') {
      onAdvanceRun?.(viewedRun.id, ctaState.edgeId);
    } else if (onFocusAttentionNode) {
      onFocusAttentionNode(viewedRun.id, ctaState.nodeId, ctaState.sessionId);
    } else if (mode === 'graph' && onSelectNodeInGraph && ctaState.sessionId) {
      onSelectNodeInGraph(viewedRun.id, ctaState.nodeId, ctaState.sessionId);
    } else if (
      ctaState.sessionId &&
      !(mode === 'chat' && ctaState.sessionId === focusedSessionId)
    ) {
      onSelectNodeSession(ctaState.sessionId);
    } else {
      onJumpToRun(viewedRun.id);
    }
    onOpenChange(false);
  };

  const wrapperClass = inline
    ? 'pointer-events-auto relative shrink-0'
    : 'pointer-events-auto absolute top-2.5 right-3 z-30 flex flex-col items-end';

  return (
    <div ref={rootRef} className={wrapperClass}>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-mobile-compass-capsule=""
        aria-expanded={open}
        aria-label="展开工作流罗盘"
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
        className={cn(
          'h-9 gap-1.5 overflow-hidden rounded-full border-0 px-3 text-[11.5px] font-medium whitespace-nowrap text-foreground',
          mode === 'chat' ? 'max-w-[238px]' : 'shrink-0',
          motionStyles.hudPill,
        )}
      >
        <GitBranch className="size-3.5 shrink-0 text-workflow-text" />
        {mode === 'graph' ? (
          <>
            <span className="font-mono text-[11px] font-semibold tabular-nums">
              {progress.kind === 'count' ? `${progress.done}/${progress.total}` : progress.label}
            </span>
            {deepAttention ? (
              <span
                aria-label="深层待处理"
                className={cn(
                  'size-[6px] shrink-0 rounded-full',
                  deepAttention.kind === 'error' ? 'bg-destructive' : 'bg-warning',
                )}
              />
            ) : null}
          </>
        ) : (
          <>
            <span className="truncate text-muted-foreground">{shortRunName}</span>
            {focusedNodeMeta ? (
              <>
                <span className="text-muted-foreground/50">·</span>
                <StatusNodeDot status={focusedNodeMeta.ns.status} />
                <span className="truncate font-semibold">{focusedNodeMeta.node.title}</span>
              </>
            ) : null}
            {deepAttention ? (
              <span
                aria-label="深层待处理"
                className={cn(
                  'size-[6px] shrink-0 rounded-full',
                  deepAttention.kind === 'error' ? 'bg-destructive' : 'bg-warning',
                )}
              />
            ) : null}
          </>
        )}
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
        />
      </Button>

      {open ? (
        <div
          data-mobile-compass-popover=""
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'absolute top-[calc(100%+8px)] right-0 z-40 flex w-[244px] flex-col overflow-hidden rounded-[22px]',
            motionStyles.compassGlass,
            motionStyles.compassMorph,
          )}
        >
          <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-3.5 pb-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-compass-root-run={rootRun.id}
              onClick={() => {
                onJumpToRun(rootRun.id);
                onOpenChange(false);
              }}
              className="h-6 min-w-0 justify-start gap-1.5 rounded-lg px-0 text-[12px] font-medium tracking-[-0.01em] text-foreground/88 hover:bg-transparent hover:text-foreground"
            >
              <Workflow className="size-3.5 shrink-0 text-workflow-text/85" />
              <span className="truncate">{rootRun.name}</span>
            </Button>

            <span
              className={cn(
                'shrink-0',
                progress.kind === 'exit'
                  ? 'max-w-[92px] truncate rounded-full bg-workflow-soft/80 px-1.5 text-[9.5px] font-medium text-workflow-text'
                  : 'font-mono text-[10px] font-medium text-muted-foreground/60 tabular-nums',
              )}
            >
              {progress.kind === 'count' ? `${progress.done}/${progress.total}` : progress.label}
            </span>
          </div>

          <div
            ref={treeRef}
            className="relative z-10 flex max-h-[340px] flex-col overflow-y-auto px-3.5 pt-0.5 pb-3 [scrollbar-width:thin]"
          >
            <div
              ref={lensRef}
              data-compass-lens=""
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute z-0 w-[1.5px] rounded-full opacity-0',
                motionStyles.compassViewfinderRail,
              )}
            />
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
                onToggleExpand={(childRunId, next) =>
                  setManualExpand((prev) => ({ ...prev, [childRunId]: next }))
                }
                onJumpToRun={(runId) => {
                  onJumpToRun(runId);
                  onOpenChange(false);
                }}
                onSelectNode={(runId, nodeId, sid) => {
                  if (mode === 'chat') {
                    onSelectNodeSession(sid);
                  } else if (onSelectNodeInGraph) {
                    onSelectNodeInGraph(runId, nodeId, sid);
                  } else {
                    onSelectNodeSession(sid);
                  }
                  onOpenChange(false);
                }}
                onSelectNodeSession={(sid) => {
                  onSelectNodeSession(sid);
                  onOpenChange(false);
                }}
              />
            </div>
          </div>

          {ctaState ? (
            <div className="relative z-10 border-t border-border/30 px-3 pt-1.5 pb-2.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-compass-advance=""
                data-compass-cta={ctaState.kind}
                onClick={handleCtaClick}
                className="h-8 w-full justify-between rounded-[12px] px-2.5 text-[11.5px] font-medium text-warning-text/90 hover:bg-warning-soft/55 hover:text-warning-text"
              >
                <span>{ctaState.label}</span>
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
