import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { PIN_BOTTOM_THRESHOLD_PX } from './chatScrollLogic';
import {
  computePostPrependDriftAdjustment,
  createTouchScrollSettleGate,
  type TouchScrollSettleGate,
} from './prependScrollSettle';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const DEFAULT_PRELOAD_MARGIN_PX = 320;

interface PrependSnapshot {
  readonly scrollHeight: number;
  readonly scrollTop: number;
  readonly firstTurnId: string | null;
  readonly anchorTop: number | null;
  readonly preservePosition: boolean;
}

export function shouldPreservePrependPosition(input: {
  readonly scrollHeight: number;
  readonly scrollTop: number;
  readonly clientHeight: number;
}): boolean {
  return input.scrollHeight - input.scrollTop - input.clientHeight > PIN_BOTTOM_THRESHOLD_PX;
}

export function computePrependScrollAdjustment(input: {
  readonly prevAnchorTop: number | null;
  readonly nextAnchorTop: number | null;
  readonly currentScrollTop: number;
  readonly prevScrollHeight: number;
  readonly nextScrollHeight: number;
  readonly prevScrollTop: number;
}): number | null {
  if (input.prevAnchorTop !== null && input.nextAnchorTop !== null) {
    const delta = input.nextAnchorTop - input.prevAnchorTop;
    return Math.abs(delta) > 0.5 ? Math.max(0, input.currentScrollTop + delta) : null;
  }
  const delta = input.nextScrollHeight - input.prevScrollHeight;
  return delta > 0 ? input.prevScrollTop + delta : null;
}

function escapeAnchorId(id: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(id)
    : id.replace(/"/g, '\\"');
}

function measureAnchorTop(
  scrollEl: HTMLElement,
  anchorId: string | null,
  anchorAttr: string,
): number | null {
  if (!anchorId) return null;
  const anchorEl = scrollEl.querySelector<HTMLElement>(
    `[${anchorAttr}="${escapeAnchorId(anchorId)}"]`,
  );
  if (!anchorEl) return null;
  return anchorEl.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top;
}

export interface UsePrependScrollAnchorOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly sentinelRef?: RefObject<HTMLDivElement | null>;
  readonly resetKey: string;
  readonly firstTurnId: string | null;
  readonly anchorAttr?: string;
  readonly hasMore: boolean;
  readonly onLoadMore: (() => Promise<boolean | void> | void) | undefined;
  readonly onBeforeLoadMore?: () => void;
  readonly isAutoLoadPausedRef?: RefObject<boolean>;
  readonly preloadMarginPx?: number;
}

export function usePrependScrollAnchor({
  scrollRef,
  sentinelRef,
  resetKey,
  firstTurnId,
  anchorAttr = 'data-turn-id',
  hasMore,
  onLoadMore,
  onBeforeLoadMore,
  isAutoLoadPausedRef,
  preloadMarginPx = DEFAULT_PRELOAD_MARGIN_PX,
}: UsePrependScrollAnchorOptions): {
  readonly isLoadingMore: boolean;
  readonly loadMoreError: boolean;
  readonly handleLoadMore: () => Promise<void>;
  readonly checkAutoLoad: () => void;
} {
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);

  const generationRef = useRef(0);
  const prevResetKeyRef = useRef(resetKey);
  const loadingRef = useRef(false);
  const snapshotRef = useRef<PrependSnapshot | null>(null);
  const pendingOutcomeRef = useRef<{
    readonly anchorId: string | null;
    readonly ok: boolean;
  } | null>(null);
  const firstTurnIdRef = useRef(firstTurnId);
  const anchorAttrRef = useRef(anchorAttr);
  const hasMoreRef = useRef(hasMore);
  const loadMoreErrorRef = useRef(loadMoreError);
  const onLoadMoreRef = useRef(onLoadMore);
  const onBeforeLoadMoreRef = useRef(onBeforeLoadMore);
  const stalledFirstTurnIdRef = useRef<string | null>(null);
  const sentinelIntersectingRef = useRef(false);
  const settleGateRef = useRef<TouchScrollSettleGate | null>(null);
  const verifyRafIdRef = useRef<number | null>(null);
  const verifyingPrependRef = useRef(false);
  const checkAutoLoadRef = useRef<() => void>(() => {});

  const cancelPostPrependVerify = useCallback(() => {
    if (verifyRafIdRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(verifyRafIdRef.current);
    }
    verifyRafIdRef.current = null;
    verifyingPrependRef.current = false;
  }, []);

  useIsomorphicLayoutEffect(() => {
    firstTurnIdRef.current = firstTurnId;
    anchorAttrRef.current = anchorAttr;
    hasMoreRef.current = hasMore;
    loadMoreErrorRef.current = loadMoreError;
    onLoadMoreRef.current = onLoadMore;
    onBeforeLoadMoreRef.current = onBeforeLoadMore;
  });

  useIsomorphicLayoutEffect(() => {
    if (prevResetKeyRef.current === resetKey) return;
    prevResetKeyRef.current = resetKey;
    generationRef.current += 1;
    loadingRef.current = false;
    snapshotRef.current = null;
    pendingOutcomeRef.current = null;
    stalledFirstTurnIdRef.current = null;
    sentinelIntersectingRef.current = false;
    loadMoreErrorRef.current = false;
    cancelPostPrependVerify();
    settleGateRef.current?.reset();
    setIsLoadingMore(false);
    setLoadMoreError(false);
  }, [cancelPostPrependVerify, resetKey]);

  useEffect(() => () => cancelPostPrependVerify(), [cancelPostPrependVerify]);

  useIsomorphicLayoutEffect(() => {
    const snapshot = snapshotRef.current;
    if (!snapshot) return;
    if (firstTurnId === snapshot.firstTurnId) return;
    snapshotRef.current = null;
    stalledFirstTurnIdRef.current = null;
    if (!snapshot.preservePosition) return;
    const el = scrollRef.current;
    if (!el) return;
    const nextAnchorTop = measureAnchorTop(el, snapshot.firstTurnId, anchorAttr);
    const prevCurrentScrollTop = el.scrollTop;
    const nextScrollTop = computePrependScrollAdjustment({
      prevAnchorTop: snapshot.anchorTop,
      nextAnchorTop,
      currentScrollTop: prevCurrentScrollTop,
      prevScrollHeight: snapshot.scrollHeight,
      nextScrollHeight: el.scrollHeight,
      prevScrollTop: snapshot.scrollTop,
    });
    if (nextScrollTop !== null) {
      el.scrollTop = nextScrollTop;
      const actualScrollDelta = el.scrollTop - prevCurrentScrollTop;
      const achievedAnchorTop = nextAnchorTop !== null ? nextAnchorTop - actualScrollDelta : null;
      if (
        achievedAnchorTop !== null &&
        !settleGateRef.current?.isTouchActive() &&
        typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        cancelPostPrependVerify();
        verifyingPrependRef.current = true;
        const anchorIdToVerify = snapshot.firstTurnId;
        const attrToVerify = anchorAttr;
        const genToVerify = generationRef.current;
        verifyRafIdRef.current = window.requestAnimationFrame(() => {
          verifyRafIdRef.current = null;
          verifyingPrependRef.current = false;
          if (generationRef.current !== genToVerify || settleGateRef.current?.isTouchActive()) {
            return;
          }
          const currentEl = scrollRef.current;
          if (!currentEl) return;
          const correctedScrollTop = computePostPrependDriftAdjustment({
            expectedAnchorTop: achievedAnchorTop,
            actualAnchorTop: measureAnchorTop(currentEl, anchorIdToVerify, attrToVerify),
            currentScrollTop: currentEl.scrollTop,
          });
          if (correctedScrollTop !== null) {
            currentEl.scrollTop = correctedScrollTop;
          }
          if (currentEl.scrollTop <= preloadMarginPx) {
            checkAutoLoadRef.current();
          }
        });
      }
    }
  }, [anchorAttr, cancelPostPrependVerify, firstTurnId, preloadMarginPx, resetKey, scrollRef]);

  useEffect(() => {
    if (isLoadingMore) return;
    const outcome = pendingOutcomeRef.current;
    if (!outcome) return;
    pendingOutcomeRef.current = null;
    if (outcome.ok && hasMoreRef.current && firstTurnId === outcome.anchorId) {
      stalledFirstTurnIdRef.current = outcome.anchorId;
      snapshotRef.current = null;
    }
  }, [firstTurnId, hasMore, isLoadingMore]);

  const handleLoadMore = useCallback(async () => {
    const loadFn = onLoadMoreRef.current;
    if (!loadFn || !hasMoreRef.current || loadingRef.current) return;

    const gen = generationRef.current;
    const anchorId = firstTurnIdRef.current;
    const el = scrollRef.current;

    loadingRef.current = true;
    pendingOutcomeRef.current = null;
    stalledFirstTurnIdRef.current = null;
    loadMoreErrorRef.current = false;
    setIsLoadingMore(true);
    setLoadMoreError(false);

    const preservePosition = el
      ? shouldPreservePrependPosition({
          scrollHeight: el.scrollHeight,
          scrollTop: el.scrollTop,
          clientHeight: el.clientHeight,
        })
      : false;

    if (preservePosition) {
      onBeforeLoadMoreRef.current?.();
    }

    snapshotRef.current = el
      ? {
          scrollHeight: el.scrollHeight,
          scrollTop: el.scrollTop,
          firstTurnId: anchorId,
          anchorTop: measureAnchorTop(el, anchorId, anchorAttrRef.current),
          preservePosition,
        }
      : null;

    const onScrollDuringLoad = el
      ? () => {
          if (generationRef.current !== gen || !snapshotRef.current) return;
          const nextPreserve =
            snapshotRef.current.preservePosition ||
            shouldPreservePrependPosition({
              scrollHeight: el.scrollHeight,
              scrollTop: el.scrollTop,
              clientHeight: el.clientHeight,
            });
          if (nextPreserve && !snapshotRef.current.preservePosition) {
            onBeforeLoadMoreRef.current?.();
          }
          snapshotRef.current = {
            scrollHeight: el.scrollHeight,
            scrollTop: el.scrollTop,
            firstTurnId: anchorId,
            anchorTop: measureAnchorTop(el, anchorId, anchorAttrRef.current),
            preservePosition: nextPreserve,
          };
        }
      : null;

    if (el && onScrollDuringLoad) {
      el.addEventListener('scroll', onScrollDuringLoad, { passive: true });
    }

    let ok = true;
    try {
      const result = await loadFn();
      if (result === false) ok = false;
    } catch {
      ok = false;
    } finally {
      if (el && onScrollDuringLoad) {
        el.removeEventListener('scroll', onScrollDuringLoad);
      }
      if (generationRef.current === gen) {
        loadingRef.current = false;
        setIsLoadingMore(false);
        if (!ok) {
          snapshotRef.current = null;
          loadMoreErrorRef.current = true;
          setLoadMoreError(true);
        } else {
          pendingOutcomeRef.current = { anchorId, ok: true };
        }
      }
    }
  }, [scrollRef]);

  const handleLoadMoreRef = useRef(handleLoadMore);
  useIsomorphicLayoutEffect(() => {
    handleLoadMoreRef.current = handleLoadMore;
  });

  const checkAutoLoad = useCallback(() => {
    if (isAutoLoadPausedRef?.current) return;
    if (!onLoadMoreRef.current || !hasMoreRef.current || loadingRef.current) return;
    if (loadMoreErrorRef.current) return;
    const currentFirst = firstTurnIdRef.current;
    if (currentFirst !== null && stalledFirstTurnIdRef.current === currentFirst) return;
    const el = scrollRef.current;
    if (!el) return;
    if (verifyingPrependRef.current) return;
    if (settleGateRef.current?.isBlockingAutoLoad(el.scrollTop)) return;
    const nearTop = sentinelIntersectingRef.current || el.scrollTop <= preloadMarginPx;
    if (!nearTop) return;
    void handleLoadMoreRef.current();
  }, [isAutoLoadPausedRef, preloadMarginPx, scrollRef]);

  useIsomorphicLayoutEffect(() => {
    checkAutoLoadRef.current = checkAutoLoad;
  });

  const hasFirstItem = firstTurnId !== null;
  const hasLoadMore = Boolean(onLoadMore);
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl || !hasFirstItem || !hasMore || !hasLoadMore) {
      settleGateRef.current?.dispose();
      settleGateRef.current = null;
      return;
    }
    const gate = createTouchScrollSettleGate({
      getScrollTop: () => scrollEl.scrollTop,
      onSettled: () => checkAutoLoadRef.current(),
    });
    settleGateRef.current = gate;

    const handleTouchStart = () => {
      cancelPostPrependVerify();
      gate.onTouchStart();
    };
    const handleTouchEnd = (event: TouchEvent) => {
      gate.onTouchEnd(event.touches.length);
    };
    const handleTouchCancel = (event: TouchEvent) => {
      gate.onTouchCancel(event.touches.length);
    };
    const handleScroll = () => {
      gate.onScroll(scrollEl.scrollTop);
    };
    const handleScrollEnd = () => {
      gate.onScrollEnd(scrollEl.scrollTop);
    };
    const handleWheel = () => {
      cancelPostPrependVerify();
      gate.onWheel();
    };

    scrollEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    scrollEl.addEventListener('scroll', handleScroll, { passive: true });
    scrollEl.addEventListener('scrollend', handleScrollEnd, { passive: true });
    scrollEl.addEventListener('wheel', handleWheel, { passive: true });
    if (typeof window !== 'undefined') {
      window.addEventListener('touchend', handleTouchEnd, { passive: true, capture: true });
      window.addEventListener('touchcancel', handleTouchCancel, { passive: true, capture: true });
    }

    return () => {
      scrollEl.removeEventListener('touchstart', handleTouchStart);
      scrollEl.removeEventListener('scroll', handleScroll);
      scrollEl.removeEventListener('scrollend', handleScrollEnd);
      scrollEl.removeEventListener('wheel', handleWheel);
      if (typeof window !== 'undefined') {
        window.removeEventListener('touchend', handleTouchEnd, { capture: true });
        window.removeEventListener('touchcancel', handleTouchCancel, { capture: true });
      }
      gate.dispose();
      if (settleGateRef.current === gate) {
        settleGateRef.current = null;
      }
    };
  }, [cancelPostPrependVerify, hasFirstItem, hasLoadMore, hasMore, resetKey, scrollRef]);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    const sentinelEl = sentinelRef?.current;
    if (!scrollEl || !sentinelEl || !hasFirstItem || !hasMore || !hasLoadMore) {
      sentinelIntersectingRef.current = false;
      return;
    }
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.isIntersecting) {
          sentinelIntersectingRef.current = true;
          checkAutoLoad();
        } else {
          sentinelIntersectingRef.current = false;
          if (loadMoreErrorRef.current) {
            loadMoreErrorRef.current = false;
            setLoadMoreError(false);
          }
        }
      },
      {
        root: scrollEl,
        rootMargin: `${preloadMarginPx}px 0px 0px 0px`,
        threshold: 0,
      },
    );

    observer.observe(sentinelEl);
    return () => {
      observer.disconnect();
      sentinelIntersectingRef.current = false;
    };
  }, [
    checkAutoLoad,
    hasFirstItem,
    hasLoadMore,
    hasMore,
    preloadMarginPx,
    resetKey,
    scrollRef,
    sentinelRef,
  ]);

  useEffect(() => {
    if (isLoadingMore || loadMoreError || !hasMore || !hasLoadMore) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop <= preloadMarginPx) {
      checkAutoLoad();
    }
  }, [
    checkAutoLoad,
    firstTurnId,
    hasLoadMore,
    hasMore,
    isLoadingMore,
    loadMoreError,
    preloadMarginPx,
    resetKey,
    scrollRef,
  ]);

  return { isLoadingMore, loadMoreError, handleLoadMore, checkAutoLoad };
}
