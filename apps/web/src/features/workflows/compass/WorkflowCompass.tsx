import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowRun } from '@izzy/shared';
import { ArrowRight, ChevronDown, GitBranch, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  animateAxisFlip,
  animateSizeFlip,
  FLIP_EASE,
  measureRelativeRects,
  prefersReducedMotion,
} from '@/features/workflows/workflowFlipMotion';
import { resolveWorkflowProgressDisplay } from '@/features/workflows/inlineWorkflowCardHelpers';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import { resolveNodeAttention } from '@/features/workflows/workflowNodeAttention';
import { escapeAttrValue } from '@/features/workflows/workflowTabGrouping';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { CompassBranchTree, StatusNodeDot } from './CompassBranchTree';

export interface WorkflowCompassProps {
  readonly mode: 'graph' | 'chat';
  readonly containerWidth: number;
  readonly workspaceId: string;
  readonly rootRunId: string;
  readonly viewedRunId: string;
  readonly focusedNodeId: string | null;
  readonly focusedSessionId: string | null;
  readonly hasPeekOpen?: boolean;
  readonly onSelectNodeInGraph?: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onSelectNodeSession: (sessionId: string) => void;
  readonly onJumpToRun: (runId: string) => void;
  readonly workflowRunsById?: Readonly<Record<string, WorkflowRun>>;
  readonly onAdvanceRun?: (runId: string, explicitEdgeId?: string) => void;
  readonly onFocusAttentionNode?: (runId: string, nodeId: string, sessionId: string | null) => void;
}

const WIDE_CHAT_THRESHOLD_PX = 1160;
const NARROW_PEEK_THRESHOLD_PX = 920;

type CompassCtaState =
  | { readonly kind: 'advance'; readonly label: string; readonly edgeId?: string }
  | {
      readonly kind: 'focus';
      readonly label: string;
      readonly nodeId: string;
      readonly sessionId: string | null;
    };

export function resolveCompassCta(run: WorkflowRun): CompassCtaState | null {
  const node = run.currentNodeId
    ? run.graph.nodes.find((n) => n.id === run.currentNodeId)
    : undefined;
  const ns = node ? run.nodeStates[node.id] : undefined;
  const sid = ns?.sessionIds[ns.sessionIds.length - 1] ?? null;
  if (run.status === 'waiting_input') {
    return run.pendingQuestionPrompt && node
      ? { kind: 'focus', label: '处理待输入', nodeId: node.id, sessionId: sid }
      : { kind: 'advance', label: '推进到下一步' };
  }
  if (run.status === 'stopped_without_handoff') {
    if (!node) return { kind: 'advance', label: '手动推进下一步' };
    const outEdges = resolveNodeAttention(run, node, ns)?.outEdges ?? [];
    return outEdges.length <= 1
      ? { kind: 'advance', label: '手动推进下一步', edgeId: outEdges[0]?.id }
      : { kind: 'focus', label: '手动推进下一步', nodeId: node.id, sessionId: sid };
  }
  if (run.status === 'paused_limit' && node) {
    return { kind: 'focus', label: '处理循环上限', nodeId: node.id, sessionId: sid };
  }
  return null;
}

/**
 * Shared ambient Workflow Compass for desktop graph & node-chat views:
 * - Sheer mist glass shell with zero tree lines or redundant "回图" button.
 * - Single matte 1.5px vertical depth rail glides in 2D along the viewed run.
 * - Preserves persistent DOM identity, height FLIP, row Y-FLIP, and card<->capsule morphing.
 */
export function WorkflowCompass({
  mode,
  containerWidth,
  workspaceId,
  rootRunId,
  viewedRunId,
  focusedNodeId,
  focusedSessionId,
  hasPeekOpen,
  onSelectNodeInGraph,
  onSelectNodeSession,
  onJumpToRun,
  workflowRunsById: workflowRunsByIdProp,
  onAdvanceRun,
  onFocusAttentionNode,
}: WorkflowCompassProps) {
  const storeRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const advanceWorkflowRun = useWorkbenchStore((s) => s.advanceWorkflowRun);
  const workflowRunsById = workflowRunsByIdProp ?? storeRunsById;

  const shouldCompactToCapsule =
    (mode === 'chat' && containerWidth < WIDE_CHAT_THRESHOLD_PX) ||
    (mode === 'graph' && Boolean(hasPeekOpen) && containerWidth < NARROW_PEEK_THRESHOLD_PX);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [manualExpand, setManualExpand] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const capsuleRef = useRef<HTMLButtonElement>(null);
  const sizeAnimRef = useRef<Animation | null>(null);
  const lensAnimRef = useRef<Animation | null>(null);
  const prevSizeRef = useRef<{ w: number; h: number } | null>(null);
  const prevLensRectRef = useRef<{ left: number; top: number; height: number } | null>(null);
  const rowTopsRef = useRef<Map<string, number>>(new Map());
  const prevCompactRef = useRef<boolean | null>(null);

  if (!shouldCompactToCapsule && popoverOpen) {
    setPopoverOpen(false);
  }

  const [prevViewedKey, setPrevViewedKey] = useState(viewedRunId);
  if (viewedRunId !== prevViewedKey) {
    setPrevViewedKey(viewedRunId);
    setManualExpand({});
  }

  useEffect(() => {
    if (!popoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [popoverOpen]);

  const rootRun = workflowRunsById[rootRunId];
  const viewedRun = workflowRunsById[viewedRunId] ?? rootRun;
  const ancestrySet = useMemo(
    () => new Set(selectRunAncestryPath(workflowRunsById, viewedRunId)),
    [viewedRunId, workflowRunsById],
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
    const ns = matchedNode ? viewedRun.nodeStates[matchedNode.id] : undefined;
    return matchedNode && ns ? { run: viewedRun, node: matchedNode, ns } : null;
  }, [focusedNodeId, focusedSessionId, viewedRun]);

  const ctaState = useMemo(() => (viewedRun ? resolveCompassCta(viewedRun) : null), [viewedRun]);

  useEffect(
    () => () => {
      sizeAnimRef.current?.cancel();
      lensAnimRef.current?.cancel();
    },
    [],
  );

  useLayoutEffect(() => {
    const prevCompact = prevCompactRef.current;
    prevCompactRef.current = shouldCompactToCapsule;
    const reduced = prefersReducedMotion();

    if (prevCompact !== null && prevCompact !== shouldCompactToCapsule) {
      rowTopsRef.current = new Map();
      prevLensRectRef.current = null;
      const targetShell = shouldCompactToCapsule ? capsuleRef.current : cardRef.current;
      if (targetShell) {
        animateSizeFlip(targetShell, sizeAnimRef, prevSizeRef, 'both', {
          duration: 280,
          prevRadius: prevCompact ? '999px' : '22px',
          nextRadius: shouldCompactToCapsule ? '999px' : '22px',
        });
      }
      return;
    }

    if (shouldCompactToCapsule) {
      const cap = capsuleRef.current;
      if (cap) {
        const r = cap.getBoundingClientRect();
        prevSizeRef.current = { w: r.width, h: r.height };
      }
      return;
    }

    const card = cardRef.current;
    if (!card) return;
    const prevLiveH =
      sizeAnimRef.current?.playState === 'running'
        ? card.getBoundingClientRect().height
        : (prevSizeRef.current?.h ?? null);
    if (sizeAnimRef.current?.playState === 'running') {
      sizeAnimRef.current.cancel();
      sizeAnimRef.current = null;
    }

    // 1. Glide the single matte 1.5px depth hairline in 2D to hug the active depth
    const tree = treeRef.current;
    const lens = lensRef.current;
    if (tree && lens) {
      const activeBranch = tree.querySelector<HTMLElement>(
        `[data-compass-run="${escapeAttrValue(viewedRunId)}"]`,
      );
      if (activeBranch) {
        let fromLens = prevLensRectRef.current;
        if (lensAnimRef.current?.playState === 'running') {
          const liveL = lens.getBoundingClientRect();
          const liveT = tree.getBoundingClientRect();
          fromLens = {
            left: liveL.left - liveT.left,
            top: liveL.top - liveT.top + tree.scrollTop,
            height: liveL.height,
          };
          lensAnimRef.current.cancel();
          lensAnimRef.current = null;
        }
        const treeRect = tree.getBoundingClientRect();
        const branchRect = activeBranch.getBoundingClientRect();
        const nextLeft = Math.max(8, branchRect.left - treeRect.left - 0.75);
        const nextTop = branchRect.top - treeRect.top + tree.scrollTop + 10;
        const nextH = Math.max(12, branchRect.height - 20);
        Object.assign(lens.style, {
          left: `${nextLeft.toFixed(1)}px`,
          top: `${nextTop.toFixed(1)}px`,
          height: `${nextH.toFixed(1)}px`,
          opacity: '1',
        });
        const moved =
          fromLens &&
          (Math.abs(nextLeft - fromLens.left) > 0.5 ||
            Math.abs(nextTop - fromLens.top) > 0.5 ||
            Math.abs(nextH - fromLens.height) > 0.5);
        if (fromLens && moved && !reduced && typeof lens.animate === 'function') {
          lensAnimRef.current = lens.animate(
            [
              {
                left: `${fromLens.left.toFixed(1)}px`,
                top: `${fromLens.top.toFixed(1)}px`,
                height: `${fromLens.height.toFixed(1)}px`,
              },
              {
                left: `${nextLeft.toFixed(1)}px`,
                top: `${nextTop.toFixed(1)}px`,
                height: `${nextH.toFixed(1)}px`,
              },
            ],
            { duration: 320, easing: FLIP_EASE },
          );
        }
        prevLensRectRef.current = { left: nextLeft, top: nextTop, height: nextH };
      } else {
        lens.style.opacity = '0';
        prevLensRectRef.current = null;
      }
    }

    // 2. Shared row Y-FLIP (strict opacity: 1) & soft reveal for newly expanded child rows
    const measuredRows = measureRelativeRects(card, '[data-compass-row]', 'data-compass-row');
    const prevTops = rowTopsRef.current;
    const nextTops = new Map<string, number>();

    for (const rowEl of card.querySelectorAll<HTMLElement>('[data-compass-row]')) {
      const key = rowEl.getAttribute('data-compass-row');
      if (!key) continue;
      const curTop = measuredRows.get(key)?.top ?? 0;
      nextTops.set(key, curTop);
      const prevTop = prevTops.get(key);
      if (prevTop !== undefined) {
        animateAxisFlip(rowEl, 'y', prevTop - curTop, { duration: 300 });
      } else if (prevTops.size > 0 && !reduced && typeof rowEl.animate === 'function') {
        rowEl.animate(
          [
            { opacity: 0, transform: 'translateY(-6px)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 240, easing: FLIP_EASE },
        );
      }
    }

    rowTopsRef.current = nextTops;
    const natural = card.getBoundingClientRect();
    prevSizeRef.current = prevLiveH !== null ? { w: natural.width, h: prevLiveH } : null;
    animateSizeFlip(card, sizeAnimRef, prevSizeRef, 'height', { duration: 300 });
  }, [
    ctaState?.kind,
    focusedNodeId,
    focusedSessionId,
    manualExpand,
    mode,
    shouldCompactToCapsule,
    viewedRunId,
  ]);

  if (!rootRun || !viewedRun) return null;

  const progress = resolveWorkflowProgressDisplay({
    run: viewedRun,
    partialCompletedFallback: 'label',
  });
  const shortRunName = viewedRun.name.replace(/与验证$|子流$/, '');

  const handleCtaClick = () => {
    if (!ctaState) return;
    if (ctaState.kind === 'advance') {
      if (onAdvanceRun) onAdvanceRun(viewedRun.id, ctaState.edgeId);
      else void advanceWorkflowRun(viewedRun.id, ctaState.edgeId);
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
    setPopoverOpen(false);
  };

  const cardBody = (
    <div
      ref={shouldCompactToCapsule ? undefined : cardRef}
      data-workflow-compass-card=""
      data-compass-workspace={workspaceId}
      className={cn(
        'relative flex w-[228px] flex-col overflow-hidden rounded-[22px]',
        motionStyles.compassGlass,
        shouldCompactToCapsule && popoverOpen && motionStyles.compassMorph,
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
            setPopoverOpen(false);
          }}
          className="h-6 min-w-0 justify-start gap-1.5 rounded-lg px-0 text-[11.5px] font-medium tracking-[-0.01em] text-foreground/85 hover:bg-transparent hover:text-foreground"
        >
          <Workflow className="size-3.5 shrink-0 text-workflow-text/85" />
          <span className="truncate">{rootRun.name}</span>
        </Button>

        <span
          className={cn(
            'shrink-0',
            progress.kind === 'exit'
              ? 'max-w-[92px] truncate rounded-full bg-workflow-soft/80 px-1.5 text-[9.5px] font-medium text-workflow-text'
              : 'font-mono text-[10px] font-medium text-muted-foreground/55 tabular-nums',
          )}
        >
          {progress.kind === 'count' ? `${progress.done}/${progress.total}` : progress.label}
        </span>
      </div>

      <div
        ref={shouldCompactToCapsule ? undefined : treeRef}
        className="relative z-10 flex max-h-[404px] flex-col overflow-y-auto px-3.5 pt-0.5 pb-3 [scrollbar-width:thin]"
      >
        {!shouldCompactToCapsule ? (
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
            onToggleExpand={(childRunId, next) =>
              setManualExpand((prev) => ({ ...prev, [childRunId]: next }))
            }
            onJumpToRun={(runId) => {
              onJumpToRun(runId);
              setPopoverOpen(false);
            }}
            onSelectNode={(runId, nodeId, sid) => {
              if (mode === 'chat') {
                onSelectNodeSession(sid);
              } else if (onSelectNodeInGraph) {
                onSelectNodeInGraph(runId, nodeId, sid);
              } else {
                onSelectNodeSession(sid);
              }
              setPopoverOpen(false);
            }}
            onSelectNodeSession={(sid) => {
              onSelectNodeSession(sid);
              setPopoverOpen(false);
            }}
          />
        </div>
      </div>

      {ctaState ? (
        <div
          data-compass-row="__advance__"
          className="relative z-10 border-t border-border/30 px-3 pt-1.5 pb-2.5"
        >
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
  );

  if (shouldCompactToCapsule) {
    return (
      <div
        ref={rootRef}
        data-compass-workspace={workspaceId}
        className="pointer-events-auto absolute top-3.5 right-4 z-30 flex flex-col items-end gap-2"
      >
        <Button
          ref={capsuleRef}
          type="button"
          variant="ghost"
          size="xs"
          data-workflow-compass-capsule=""
          aria-expanded={popoverOpen}
          onClick={() => setPopoverOpen((v) => !v)}
          className={cn(
            'h-8 max-w-[260px] gap-1.5 overflow-hidden rounded-full border-0 px-3 text-[11.5px] font-medium whitespace-nowrap text-foreground',
            motionStyles.compassGlass,
          )}
        >
          <GitBranch className="size-3.5 shrink-0 text-workflow-text" />
          <span className="truncate text-muted-foreground">{shortRunName}</span>
          {focusedNodeMeta ? (
            <>
              <span className="text-muted-foreground/55">·</span>
              <StatusNodeDot status={focusedNodeMeta.ns.status} />
              <span className="truncate font-semibold">{focusedNodeMeta.node.title}</span>
            </>
          ) : null}
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
              popoverOpen && 'rotate-180',
            )}
          />
        </Button>

        {popoverOpen ? cardBody : null}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="pointer-events-auto absolute top-3.5 right-4 z-30">
      {cardBody}
    </div>
  );
}
