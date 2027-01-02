import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import { escapeAttrValue } from '@/features/workflows/workflowTabGrouping';
import type { WorkflowNodePeekTarget } from '@/store/workflowStoreTypes';

const PULL_FLOAT_COMMIT_PX = 68;
const PULL_FLOAT_MAX_PX = 112;
const PEEK_CLOSE_DURATION_MS = 205;

export interface UseMobileWorkflowStageMotionOptions {
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly flowRef: React.RefObject<HTMLDivElement | null>;
  readonly parentGhostRef: React.RefObject<HTMLDivElement | null>;
  readonly displayedRunId: string;
  readonly parentNodeId: string | null;
  readonly depth: number;
  readonly activePeek: WorkflowNodePeekTarget | null;
  readonly onClosePeek: () => void;
  readonly onFloatUp: (scrollToNodeId?: string) => void;
}

/**
 * Manages mobile workflow stage pull-down float-up interpolation, smooth node/sibling scrolling,
 * `Escape` peek dismissal, and the 205ms peek slide-out exit lifecycle.
 */
export function useMobileWorkflowStageMotion({
  scrollRef,
  flowRef,
  parentGhostRef,
  displayedRunId,
  parentNodeId,
  depth,
  activePeek,
  onClosePeek,
  onFloatUp,
}: UseMobileWorkflowStageMotionOptions) {
  const pendingScrollTargetRef = useRef<string | null>(null);
  const pullRef = useRef<{ active: boolean; startY: number; dy: number }>({
    active: false,
    startY: 0,
    dy: 0,
  });

  const [closingPeek, setClosingPeek] = useState<WorkflowNodePeekTarget | null>(null);
  const [prevActivePeek, setPrevActivePeek] = useState<WorkflowNodePeekTarget | null>(activePeek);
  if (activePeek !== prevActivePeek) {
    setPrevActivePeek(activePeek);
    setClosingPeek(
      !activePeek && prevActivePeek?.runId === displayedRunId && !prefersReducedMotion()
        ? prevActivePeek
        : null,
    );
  }

  useEffect(() => {
    if (!closingPeek) return;
    const timer = window.setTimeout(() => setClosingPeek(null), PEEK_CLOSE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [closingPeek]);

  const renderedPeek = activePeek ?? closingPeek;
  const peekClosing = activePeek === null && closingPeek !== null;
  const hasPeekOnRun = Boolean(activePeek && activePeek.runId === displayedRunId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activePeek) onClosePeek();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activePeek, onClosePeek]);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;
    const targetId = pendingScrollTargetRef.current;
    if (!targetId) {
      scrollEl.scrollTop = 0;
      return;
    }
    pendingScrollTargetRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      const nodeEl = scrollEl.querySelector<HTMLElement>(
        `[data-mobile-node-card="${escapeAttrValue(targetId)}"]`,
      );
      if (!nodeEl) return;
      const sRect = scrollEl.getBoundingClientRect();
      const nRect = nodeEl.getBoundingClientRect();
      const visibleCenterY = sRect.top + 56 + (sRect.height - 56) * 0.5;
      const nodeCenterY = nRect.top + nRect.height * 0.5;
      scrollEl.scrollTo?.({
        top: Math.max(0, scrollEl.scrollTop + (nodeCenterY - visibleCenterY)),
        behavior: 'smooth',
      });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [displayedRunId, scrollRef]);

  useEffect(() => {
    if (!hasPeekOnRun || !activePeek || peekClosing) return;
    const scrollEl = scrollRef.current;
    const nodeEl = scrollEl?.querySelector<HTMLElement>(
      `[data-mobile-node-card="${escapeAttrValue(activePeek.nodeId)}"]`,
    );
    if (!scrollEl || !nodeEl) return;
    const sRect = scrollEl.getBoundingClientRect();
    const nRect = nodeEl.getBoundingClientRect();
    const delta = nRect.top - (sRect.top + 56);
    if (Math.abs(delta) > 4) {
      scrollEl.scrollTo?.({ top: Math.max(0, scrollEl.scrollTop + delta), behavior: 'smooth' });
    }
  }, [activePeek, hasPeekOnRun, peekClosing, scrollRef]);

  const resetPullVisuals = () => {
    const flowEl = flowRef.current;
    const ghostEl = parentGhostRef.current;
    if (flowEl) {
      flowEl.style.transition = '';
      flowEl.style.transform = '';
      flowEl.style.opacity = '';
    }
    if (ghostEl) {
      ghostEl.style.transition = '';
      ghostEl.style.opacity = '';
      ghostEl.style.filter = '';
      ghostEl.style.transform = '';
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (depth === 0 || hasPeekOnRun || (scrollRef.current?.scrollTop ?? 1) > 1) return;
    const touch = e.touches[0];
    if (touch) pullRef.current = { active: true, startY: touch.clientY, dy: 0 };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!pullRef.current.active || depth === 0 || (scrollRef.current?.scrollTop ?? 1) > 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dy = Math.max(0, Math.min(PULL_FLOAT_MAX_PX, touch.clientY - pullRef.current.startY));
    pullRef.current.dy = dy;
    if (dy <= 4) return;
    const p = Math.min(1, dy / 92);
    if (flowRef.current) {
      flowRef.current.style.transition = 'none';
      flowRef.current.style.transform = `translate3d(0, ${(dy * 0.42).toFixed(1)}px, 0) scale(${(1 - p * 0.06).toFixed(3)})`;
      flowRef.current.style.opacity = (1 - p * 0.65).toFixed(3);
    }
    if (parentGhostRef.current) {
      parentGhostRef.current.style.transition = 'none';
      parentGhostRef.current.style.opacity = (0.28 + p * 0.57).toFixed(3);
      parentGhostRef.current.style.filter = `blur(${(3.5 * (1 - p)).toFixed(2)}px)`;
      parentGhostRef.current.style.transform = `scale(${(1.04 - p * 0.04).toFixed(3)})`;
    }
  };

  const handleTouchEnd = () => {
    if (!pullRef.current.active) return;
    const dy = pullRef.current.dy;
    pullRef.current = { active: false, startY: 0, dy: 0 };
    resetPullVisuals();
    if (dy >= PULL_FLOAT_COMMIT_PX) {
      if (parentNodeId) pendingScrollTargetRef.current = parentNodeId;
      onFloatUp(parentNodeId ?? undefined);
    }
  };

  return {
    pendingScrollTargetRef,
    renderedPeek,
    peekClosing,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
  };
}
