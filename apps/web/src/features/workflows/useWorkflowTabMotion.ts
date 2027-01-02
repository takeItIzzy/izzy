import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animateAxisFlip, measureRelativeRects } from './workflowFlipMotion';
import type { ResolvedWorkflowTabGroup, TabFissionSignal } from './workflowTabGrouping';
import { runSynchronizedLiquidTab } from './workflowTabMetaball';

export function computeTabScrollEdges(metrics: {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
}): { readonly left: boolean; readonly right: boolean } {
  const maxScroll = metrics.scrollWidth - metrics.clientWidth;
  if (maxScroll <= 1) return { left: false, right: false };
  return { left: metrics.scrollLeft > 1, right: metrics.scrollLeft < maxScroll - 1 };
}

export function getTabScrollMaskImage(
  edges: { readonly left: boolean; readonly right: boolean },
  leftPadPx = 20,
  rightPadPx = 20,
): string | undefined {
  if (edges.left && edges.right) {
    return `linear-gradient(to right, transparent, black ${leftPadPx}px, black calc(100% - ${rightPadPx}px), transparent)`;
  }
  if (edges.left) return `linear-gradient(to right, transparent, black ${leftPadPx}px)`;
  if (edges.right) {
    return `linear-gradient(to right, black calc(100% - ${rightPadPx}px), transparent)`;
  }
  return undefined;
}

export function useTabScrollEdges(depsKey: string) {
  const scrollRailRef = useRef<HTMLDivElement>(null);
  const tabsGroupRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  const updateScrollEdges = useCallback(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const next = computeTabScrollEdges({
      scrollLeft: railEl.scrollLeft,
      clientWidth: railEl.clientWidth,
      scrollWidth: railEl.scrollWidth,
    });
    setScrollEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateScrollEdges();
      });
    };
    schedule();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(schedule);
    if (scrollRailRef.current) observer.observe(scrollRailRef.current);
    if (tabsGroupRef.current) observer.observe(tabsGroupRef.current);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [depsKey, updateScrollEdges]);

  return { scrollRailRef, tabsGroupRef, scrollEdges, updateScrollEdges };
}

export interface CollapseGhostState {
  readonly rootRunId: string;
  readonly title: string;
  readonly nonce: number;
}

const lastConsumedFissionNonceByWorkspace = new Map<string, number>();

export interface UseWorkflowTabMotionOptions {
  readonly workspaceId: string | null;
  readonly workflowGroups: readonly ResolvedWorkflowTabGroup[];
  readonly tabFissionSignal: TabFissionSignal | null | undefined;
  readonly flipDependencyKey: string;
  readonly flipDurationMs?: number;
  readonly ghostSlideDistancePx?: number;
}

export function useWorkflowTabMotion({
  workspaceId,
  workflowGroups,
  tabFissionSignal,
  flipDependencyKey,
  flipDurationMs = 300,
  ghostSlideDistancePx = 32,
}: UseWorkflowTabMotionOptions) {
  const barRef = useRef<HTMLDivElement>(null);
  const tabCanvasRef = useRef<HTMLCanvasElement>(null);
  const rootTabRefs = useRef<Record<string, HTMLElement | null>>({});
  const childGroupRefs = useRef<Record<string, HTMLElement | null>>({});
  const childTabRefs = useRef<Record<string, HTMLElement | null>>({});
  const ghostRef = useRef<HTMLDivElement>(null);
  const workflowGroupsRef = useRef(workflowGroups);
  const anchorLeftsRef = useRef<Map<string, number>>(new Map());
  const [collapseGhost, setCollapseGhost] = useState<CollapseGhostState | null>(null);

  useLayoutEffect(() => {
    workflowGroupsRef.current = workflowGroups;
  });

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const measured = measureRelativeRects(bar, '[data-tab-anchor]', 'data-tab-anchor');
    const prev = anchorLeftsRef.current;
    const next = new Map<string, number>();

    for (const el of bar.querySelectorAll<HTMLElement>('[data-tab-anchor]')) {
      const key = el.getAttribute('data-tab-anchor');
      if (!key) continue;
      const curLeft = measured.get(key)?.left ?? 0;
      next.set(key, curLeft);
      const prevLeft = prev.get(key);
      if (prevLeft !== undefined && Math.abs(prevLeft - curLeft) > 1) {
        animateAxisFlip(el, 'x', prevLeft - curLeft, { duration: flipDurationMs });
      }
    }

    anchorLeftsRef.current = next;
  }, [flipDependencyKey, flipDurationMs]);

  useEffect(() => {
    if (!tabFissionSignal || !workspaceId || tabFissionSignal.workspaceId !== workspaceId) {
      return;
    }
    if ((lastConsumedFissionNonceByWorkspace.get(workspaceId) ?? 0) >= tabFissionSignal.nonce) {
      return;
    }

    let cancelMotion = () => {};
    let ghostAnim: Animation | null = null;
    let innerRaf = 0;

    const raf = window.requestAnimationFrame(() => {
      const barEl = barRef.current;
      if (!barEl) return;
      if ((lastConsumedFissionNonceByWorkspace.get(workspaceId) ?? 0) >= tabFissionSignal.nonce) {
        return;
      }
      lastConsumedFissionNonceByWorkspace.set(workspaceId, tabFissionSignal.nonce);
      const hostRect = barEl.getBoundingClientRect();
      const toLocal = (r: DOMRect) => ({
        left: r.left - hostRect.left,
        top: r.top - hostRect.top,
        width: r.width,
        height: r.height,
      });

      const runExpand = () => {
        const exp = tabFissionSignal.expand;
        if (!exp) return;
        let sourceEl: HTMLElement | null = null;
        let childEl: HTMLElement | null = null;

        if (exp.kind === 'split' && exp.targetSessionId) {
          const group = workflowGroupsRef.current.find((g) => g.rootRun.id === exp.rootRunId);
          const orderedIds = group ? group.orderedChildSessions.map((s) => s.id) : [];
          const targetIdx = orderedIds.indexOf(exp.targetSessionId);
          const prevId = targetIdx > 0 ? orderedIds[targetIdx - 1] : undefined;
          sourceEl =
            (prevId ? childTabRefs.current[prevId] : null) ??
            rootTabRefs.current[exp.rootRunId] ??
            null;
          childEl = childTabRefs.current[exp.targetSessionId] ?? null;
        } else {
          sourceEl = rootTabRefs.current[exp.rootRunId] ?? null;
          childEl = childGroupRefs.current[exp.rootRunId] ?? null;
        }

        if (!sourceEl || !childEl) return;
        cancelMotion = runSynchronizedLiquidTab({
          direction: 'fission',
          canvas: tabCanvasRef.current,
          childEl,
          sourceRect: toLocal(sourceEl.getBoundingClientRect()),
          targetRect: toLocal(childEl.getBoundingClientRect()),
          toneColorVar: '--ds-workflow',
          durationMs: 360,
        });
      };

      const col = tabFissionSignal.collapse;
      if (col) {
        const colRootEl = rootTabRefs.current[col.rootRunId];
        if (colRootEl) {
          setCollapseGhost({
            rootRunId: col.rootRunId,
            title: col.label,
            nonce: tabFissionSignal.nonce,
          });
          innerRaf = window.requestAnimationFrame(() => {
            const gEl = ghostRef.current;
            const curRootRect = colRootEl.getBoundingClientRect();
            if (!tabFissionSignal.expand && gEl) {
              cancelMotion = runSynchronizedLiquidTab({
                direction: 'absorb',
                canvas: tabCanvasRef.current,
                childEl: gEl,
                sourceRect: toLocal(curRootRect),
                targetRect: toLocal(gEl.getBoundingClientRect()),
                toneColorVar: '--ds-workflow',
                durationMs: 240,
                onDone: () => setCollapseGhost(null),
              });
            } else if (gEl) {
              ghostAnim =
                typeof gEl.animate === 'function'
                  ? gEl.animate(
                      [
                        { transform: 'translate3d(0, 0, 0) scaleX(1)', opacity: 0.92 },
                        {
                          transform: `translate3d(-${ghostSlideDistancePx}px, 0, 0) scaleX(0.55)`,
                          opacity: 0,
                        },
                      ],
                      {
                        duration: 220,
                        easing: 'cubic-bezier(0.32, 0, 0.67, 0)',
                        fill: 'forwards',
                      },
                    )
                  : null;
              if (ghostAnim) {
                ghostAnim.onfinish = () => setCollapseGhost(null);
              } else {
                setCollapseGhost(null);
              }
              runExpand();
            } else {
              setCollapseGhost(null);
              runExpand();
            }
          });
          return;
        }
      }

      runExpand();
    });

    return () => {
      window.cancelAnimationFrame(raf);
      window.cancelAnimationFrame(innerRaf);
      ghostAnim?.cancel();
      cancelMotion();
      setCollapseGhost(null);
    };
  }, [ghostSlideDistancePx, tabFissionSignal, workspaceId]);

  const setRootTabRef = useCallback((runId: string, el: HTMLElement | null) => {
    rootTabRefs.current[runId] = el;
  }, []);

  const setChildGroupRef = useCallback((runId: string, el: HTMLElement | null) => {
    childGroupRefs.current[runId] = el;
  }, []);

  const setChildTabRef = useCallback((sessionId: string, el: HTMLElement | null) => {
    childTabRefs.current[sessionId] = el;
  }, []);

  return {
    barRef,
    tabCanvasRef,
    ghostRef,
    rootTabRefs,
    childTabRefs,
    collapseGhost,
    setRootTabRef,
    setChildGroupRef,
    setChildTabRef,
  };
}
