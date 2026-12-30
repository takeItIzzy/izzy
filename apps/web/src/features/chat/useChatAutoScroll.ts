import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Turn } from '@izzy/shared';
import {
  computeAutoScrollTarget,
  isLayoutShrinkClamp,
  PIN_BOTTOM_THRESHOLD_PX,
  resolveSummaryAnchorItemId,
  resolveUserScrollTransition,
  shouldFollowBottomOnResize,
  shouldShowScrollToBottom,
  SUMMARY_TOP_OFFSET_PX,
  type AutoScrollMode,
} from './chatScrollLogic';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly distanceFromBottom: number;
}

export interface UseChatAutoScrollOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly contentRef?: RefObject<HTMLDivElement | null>;
  readonly resetKey: string;
  readonly lastTurn: Turn | undefined;
  readonly contentSignature: string;
  readonly onScrollMetrics?: (metrics: ScrollMetrics) => void;
}

function measureSummaryAnchorTop(
  container: HTMLElement,
  turnId: string,
  itemId: string,
  preferAgentBody: boolean,
): number | null {
  const escapedTurnId = CSS.escape(turnId);
  const anchorEl =
    (preferAgentBody
      ? container.querySelector<HTMLElement>(`[data-turn-agent-body="${escapedTurnId}"]`)
      : null) ??
    container.querySelector<HTMLElement>(
      `[data-turn-assistant-turn="${escapedTurnId}"][data-turn-assistant-item="${CSS.escape(itemId)}"]`,
    );
  if (!anchorEl) return null;
  return (
    container.scrollTop +
    (anchorEl.getBoundingClientRect().top - container.getBoundingClientRect().top)
  );
}

/**
 * Manages chat auto-scroll: follows bottom during execution, stops at the top of a long final
 * summary (keeping collapsed process disclosures in view on completion), preserves manual scroll
 * position, and drives the floating scroll-to-bottom button.
 */
export function useChatAutoScroll({
  scrollRef,
  contentRef,
  resetKey,
  lastTurn,
  contentSignature,
  onScrollMetrics,
}: UseChatAutoScrollOptions) {
  const scrollModeRef = useRef<AutoScrollMode>('follow-bottom');
  const expectedScrollTopRef = useRef<number | null>(null);
  const lastScrollHeightRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const smoothScrollingRef = useRef(false);
  const smoothTimerRef = useRef<number | null>(null);
  const scrollEndCleanupRef = useRef<(() => void) | null>(null);
  const bypassedAnchorKeyRef = useRef<string | null>(null);
  const prevResetKeyRef = useRef(resetKey);
  const prevLastTurnRef = useRef<{ id: string | null; status: Turn['status'] | null }>({
    id: null,
    status: null,
  });
  const lastTurnRef = useRef<Turn | undefined>(lastTurn);
  const onScrollMetricsRef = useRef(onScrollMetrics);
  const scrollToBottomBtnRef = useRef<HTMLButtonElement>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  useIsomorphicLayoutEffect(() => {
    lastTurnRef.current = lastTurn;
    onScrollMetricsRef.current = onScrollMetrics;
  });

  const clearSmoothScroll = useCallback(() => {
    smoothScrollingRef.current = false;
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
    if (scrollEndCleanupRef.current) {
      scrollEndCleanupRef.current();
      scrollEndCleanupRef.current = null;
    }
  }, []);

  const syncButtonVisibility = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const next = shouldShowScrollToBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
    setShowScrollToBottom((prev) => (prev === next ? prev : next));
  }, [scrollRef]);

  const lastTurnId = lastTurn?.id ?? null;
  const lastTurnStatus = lastTurn?.status ?? null;

  useIsomorphicLayoutEffect(() => {
    const isReset = prevResetKeyRef.current !== resetKey;
    if (isReset) {
      prevResetKeyRef.current = resetKey;
      scrollModeRef.current = 'follow-bottom';
      expectedScrollTopRef.current = null;
      lastScrollHeightRef.current = 0;
      lastScrollTopRef.current = 0;
      bypassedAnchorKeyRef.current = null;
      prevLastTurnRef.current = { id: null, status: null };
      clearSmoothScroll();
    }

    const prevTurn = prevLastTurnRef.current;
    const isNewTurn = Boolean(lastTurnId && prevTurn.id !== null && prevTurn.id !== lastTurnId);
    const justCompleted = Boolean(
      lastTurnId &&
      prevTurn.id === lastTurnId &&
      prevTurn.status === 'running' &&
      lastTurnStatus === 'completed',
    );
    prevLastTurnRef.current = { id: lastTurnId, status: lastTurnStatus };

    if (isNewTurn) {
      scrollModeRef.current = 'follow-bottom';
      bypassedAnchorKeyRef.current = null;
      clearSmoothScroll();
    }

    const el = scrollRef.current;
    if (!el) return;

    if (isReset) {
      el.scrollTop = 0;
    }

    if (smoothScrollingRef.current) {
      lastScrollHeightRef.current = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      syncButtonVisibility();
      return;
    }

    const currentTurn = lastTurnRef.current;
    const anchorItemId = resolveSummaryAnchorItemId(currentTurn);
    const anchorKey = currentTurn && anchorItemId ? `${currentTurn.id}:${anchorItemId}` : null;
    const applySummaryCap = Boolean(
      !isReset &&
      anchorKey &&
      anchorKey !== bypassedAnchorKeyRef.current &&
      (currentTurn?.status === 'running' ||
        justCompleted ||
        scrollModeRef.current === 'summary-top-locked'),
    );

    const summaryAnchorTop =
      applySummaryCap && currentTurn && anchorItemId
        ? measureSummaryAnchorTop(
            el,
            currentTurn.id,
            anchorItemId,
            currentTurn.status === 'completed',
          )
        : null;

    const { nextScrollTop, nextMode } = computeAutoScrollTarget({
      mode: scrollModeRef.current,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      summaryAnchorTop,
      applySummaryCap,
    });

    scrollModeRef.current = nextMode;
    if (nextScrollTop !== null && Math.abs(el.scrollTop - nextScrollTop) >= 1) {
      expectedScrollTopRef.current = nextScrollTop;
      el.scrollTop = nextScrollTop;
    }

    lastScrollHeightRef.current = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;

    syncButtonVisibility();
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    onScrollMetricsRef.current?.({
      scrollTop: el.scrollTop,
      distanceFromBottom,
    });
  }, [
    resetKey,
    contentSignature,
    lastTurnId,
    lastTurnStatus,
    scrollRef,
    clearSmoothScroll,
    syncButtonVisibility,
  ]);

  const handleResize = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (
      shouldFollowBottomOnResize({
        mode: scrollModeRef.current,
        isSmoothScrolling: smoothScrollingRef.current,
      })
    ) {
      const currentTurn = lastTurnRef.current;
      const anchorItemId = resolveSummaryAnchorItemId(currentTurn);
      const anchorKey = currentTurn && anchorItemId ? `${currentTurn.id}:${anchorItemId}` : null;
      const applySummaryCap = Boolean(
        currentTurn?.status === 'running' &&
        anchorKey &&
        anchorKey !== bypassedAnchorKeyRef.current,
      );
      const summaryAnchorTop =
        applySummaryCap && currentTurn && anchorItemId
          ? measureSummaryAnchorTop(el, currentTurn.id, anchorItemId, false)
          : null;

      const { nextScrollTop, nextMode } = computeAutoScrollTarget({
        mode: scrollModeRef.current,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        summaryAnchorTop,
        applySummaryCap,
      });

      scrollModeRef.current = nextMode;
      if (nextScrollTop !== null && Math.abs(el.scrollTop - nextScrollTop) >= 1) {
        expectedScrollTopRef.current = nextScrollTop;
        el.scrollTop = nextScrollTop;
      }
      lastScrollHeightRef.current = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      onScrollMetricsRef.current?.({ scrollTop: el.scrollTop, distanceFromBottom });
    }

    syncButtonVisibility();
  }, [scrollRef, syncButtonVisibility]);

  useEffect(() => {
    const scrollerEl = scrollRef.current;
    if (!scrollerEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      handleResize();
    });
    observer.observe(scrollerEl);
    const innerEl = contentRef?.current;
    if (innerEl) {
      observer.observe(innerEl);
    }
    return () => observer.disconnect();
  }, [scrollRef, contentRef, resetKey, contentSignature, handleResize]);

  useEffect(() => {
    if (showScrollToBottom) return;
    if (
      typeof document !== 'undefined' &&
      scrollToBottomBtnRef.current &&
      document.activeElement === scrollToBottomBtnRef.current
    ) {
      scrollRef.current?.focus({ preventScroll: true });
    }
  }, [showScrollToBottom, scrollRef]);

  useEffect(() => () => clearSmoothScroll(), [clearSmoothScroll]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prevScrollHeight = lastScrollHeightRef.current;
    const prevScrollTop = lastScrollTopRef.current;
    lastScrollHeightRef.current = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;

    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const shouldShow = shouldShowScrollToBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
    setShowScrollToBottom((prev) => (prev === shouldShow ? prev : shouldShow));
    onScrollMetricsRef.current?.({ scrollTop: el.scrollTop, distanceFromBottom });

    if (
      expectedScrollTopRef.current !== null &&
      Math.abs(el.scrollTop - expectedScrollTopRef.current) <= 2
    ) {
      expectedScrollTopRef.current = null;
      return;
    }
    expectedScrollTopRef.current = null;

    if (
      isLayoutShrinkClamp({
        prevScrollHeight,
        prevScrollTop,
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
      })
    ) {
      return;
    }

    if (smoothScrollingRef.current) {
      if (distanceFromBottom <= PIN_BOTTOM_THRESHOLD_PX) {
        clearSmoothScroll();
        scrollModeRef.current = 'follow-bottom';
      }
      return;
    }

    const currentTurn = lastTurnRef.current;
    const anchorItemId = resolveSummaryAnchorItemId(currentTurn);
    const anchorKey = currentTurn && anchorItemId ? `${currentTurn.id}:${anchorItemId}` : null;
    const anchorTop =
      currentTurn && anchorItemId && anchorKey !== bypassedAnchorKeyRef.current
        ? measureSummaryAnchorTop(
            el,
            currentTurn.id,
            anchorItemId,
            currentTurn.status === 'completed',
          )
        : null;
    const summaryCapTop =
      anchorTop !== null ? Math.max(0, Math.round(anchorTop - SUMMARY_TOP_OFFSET_PX)) : null;

    const { nextMode, shouldBypassSummaryCap } = resolveUserScrollTransition({
      currentMode: scrollModeRef.current,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      summaryCapTop,
    });
    scrollModeRef.current = nextMode;
    if (shouldBypassSummaryCap && anchorKey) {
      bypassedAnchorKeyRef.current = anchorKey;
    }
  }, [scrollRef, clearSmoothScroll]);

  const handleUserScrollIntent = useCallback(
    (event?: { readonly target?: EventTarget | null }) => {
      if (smoothScrollingRef.current) {
        clearSmoothScroll();
        scrollModeRef.current = 'manual';
        return;
      }
      if (
        typeof Element !== 'undefined' &&
        event?.target instanceof Element &&
        event.target.closest(
          '[data-slot="collapsible"][data-state="closed"] [aria-expanded="false"]',
        )
      ) {
        scrollModeRef.current = 'manual';
      }
    },
    [clearSmoothScroll],
  );

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    const currentTurn = lastTurnRef.current;
    const anchorItemId = resolveSummaryAnchorItemId(currentTurn);
    if (currentTurn && anchorItemId) {
      bypassedAnchorKeyRef.current = `${currentTurn.id}:${anchorItemId}`;
    }

    scrollModeRef.current = 'follow-bottom';
    clearSmoothScroll();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      expectedScrollTopRef.current = target;
      el.scrollTop = target;
      lastScrollHeightRef.current = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      setShowScrollToBottom(false);
    } else {
      smoothScrollingRef.current = true;
      const finishSmooth = () => {
        clearSmoothScroll();
        syncButtonVisibility();
      };
      const onScrollEnd = () => finishSmooth();
      el.addEventListener('scrollend', onScrollEnd, { once: true });
      scrollEndCleanupRef.current = () => el.removeEventListener('scrollend', onScrollEnd);
      smoothTimerRef.current = window.setTimeout(finishSmooth, 700);
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }

    if (
      typeof document !== 'undefined' &&
      scrollToBottomBtnRef.current &&
      document.activeElement === scrollToBottomBtnRef.current
    ) {
      el.focus({ preventScroll: true });
    }
  }, [scrollRef, clearSmoothScroll, syncButtonVisibility]);

  const setManualMode = useCallback(() => {
    clearSmoothScroll();
    scrollModeRef.current = 'manual';
  }, [clearSmoothScroll]);

  const pinToBottom = useCallback(() => {
    clearSmoothScroll();
    scrollModeRef.current = 'follow-bottom';
  }, [clearSmoothScroll]);

  return {
    showScrollToBottom,
    scrollToBottomBtnRef,
    handleScroll,
    handleUserScrollIntent,
    scrollToBottom,
    setManualMode,
    pinToBottom,
  };
}
