import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { ButlerVirtualItem } from './butlerTimelineSelector';
import {
  buildVirtualLayout,
  computePrependScrollTop,
  computeVisibleRange,
  resolveButlerScrollMetrics,
  SHOW_BOTTOM_BTN_THRESHOLD_PX,
  type ButlerScrollMetricsInput,
  type ButlerScrollMetricsResult,
} from './virtualListMath';

export {
  resolveButlerScrollMetrics,
  type ButlerScrollMetricsInput,
  type ButlerScrollMetricsResult,
};

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const OVERSCAN = 6;

export function estimateVirtualItemHeight(item: {
  readonly key: string;
  readonly estimatedHeight?: number;
}): number {
  if (item.key.startsWith('day:') || item.key.startsWith('unread:')) return 28;
  return item.estimatedHeight && item.estimatedHeight > 0 ? item.estimatedHeight : 112;
}

export interface VirtualHeightSample {
  readonly key: string;
  readonly height: number;
}

export function applyVirtualHeightEntries(input: {
  readonly samples: readonly VirtualHeightSample[];
  readonly heightsByKey: Map<string, number>;
  readonly items: readonly { readonly key: string; readonly estimatedHeight?: number }[];
  readonly offsets: readonly number[];
  readonly paddingTop: number;
  readonly followBottom: boolean;
  readonly scrollTop: number;
}): { readonly changed: boolean; readonly aboveDelta: number } {
  let changed = false;
  let aboveDelta = 0;

  for (const { key, height: nextHeight } of input.samples) {
    if (!key || nextHeight <= 0) continue;
    const storedHeight = input.heightsByKey.get(key);
    if (storedHeight !== undefined && Math.abs(nextHeight - storedHeight) <= 0.5) continue;
    const idx = input.items.findIndex((it) => it.key === key);
    const prevEffectiveHeight =
      storedHeight ?? estimateVirtualItemHeight(idx >= 0 ? input.items[idx]! : { key });
    const delta = nextHeight - prevEffectiveHeight;
    input.heightsByKey.set(key, nextHeight);
    changed = true;

    if (!input.followBottom && idx >= 0) {
      const top = (input.offsets[idx] ?? 0) + input.paddingTop;
      if (top + prevEffectiveHeight <= input.scrollTop + 4) {
        aboveDelta += delta;
      }
    }
  }

  return { changed, aboveDelta };
}

export interface UseButlerVirtualFeedOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly items: readonly ButlerVirtualItem[];
  readonly gap: number;
  readonly paddingTop: number;
  readonly paddingBottom: number;
  readonly hasMore: boolean;
  readonly loadingOlder: boolean;
  readonly tailSignature: string;
  readonly onLoadOlder: () => void;
}

export interface VirtualPositionedItem {
  readonly item: ButlerVirtualItem;
  readonly offset: number;
}

export function useButlerVirtualFeed({
  scrollRef,
  items,
  gap,
  paddingTop,
  paddingBottom,
  hasMore,
  loadingOlder,
  tailSignature,
  onLoadOlder,
}: UseButlerVirtualFeedOptions) {
  const heightsByKeyRef = useRef<Map<string, number>>(new Map());
  const itemNodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const observerRef = useRef<ResizeObserver | null>(null);
  const rafRef = useRef<number | null>(null);

  const followBottomRef = useRef(true);
  const scrollTopRef = useRef(0);
  const viewportHeightRef = useRef(600);
  const programmaticScrollTopRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const smoothScrollingRef = useRef(false);
  const smoothTimerRef = useRef<number | null>(null);
  const scrollEndCleanupRef = useRef<(() => void) | null>(null);
  const initialPositionedRef = useRef(false);
  const pendingPrependAnchorRef = useRef<{
    readonly key: string;
    readonly offsetInViewport: number;
  } | null>(null);
  const prevFirstKeyRef = useRef<string | null>(items[0]?.key ?? null);
  const hasItems = items.length > 0;

  const [heightsByKey, setHeightsByKey] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [scrollState, setScrollState] = useState({ scrollTop: 0, viewportHeight: 600 });
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const layout = useMemo(
    () => buildVirtualLayout(items, heightsByKey, estimateVirtualItemHeight, gap),
    [items, gap, heightsByKey],
  );

  const layoutRef = useRef(layout);
  const itemsRef = useRef(items);
  useIsomorphicLayoutEffect(() => {
    layoutRef.current = layout;
    itemsRef.current = items;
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

  const pinToBottomNow = useCallback((el: HTMLDivElement) => {
    const nextHeight = el.clientHeight || 600;
    const target = Math.max(0, el.scrollHeight - nextHeight);
    const prevTop = el.scrollTop;
    if (Math.abs(prevTop - target) >= 1) {
      el.scrollTop = target;
    }
    const actualTop = el.scrollTop;
    if (Math.abs(actualTop - prevTop) >= 0.5) {
      programmaticScrollTopRef.current = actualTop;
    }
    scrollTopRef.current = actualTop;
    viewportHeightRef.current = nextHeight;
    lastScrollTopRef.current = actualTop;
    lastScrollHeightRef.current = el.scrollHeight;
    setShowScrollBottom((prev) => (prev ? false : prev));
    setScrollState((prev) =>
      Math.abs(prev.scrollTop - actualTop) < 1 && Math.abs(prev.viewportHeight - nextHeight) < 1
        ? prev
        : { scrollTop: actualTop, viewportHeight: nextHeight },
    );
  }, []);

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nextScrollTop = el.scrollTop;
    const nextHeight = el.clientHeight || 600;
    const res = resolveButlerScrollMetrics({
      followBottom: followBottomRef.current,
      smoothScrolling: smoothScrollingRef.current,
      programmaticScrollTop: programmaticScrollTopRef.current,
      prevScrollTop: lastScrollTopRef.current,
      prevScrollHeight: lastScrollHeightRef.current,
      scrollTop: nextScrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    followBottomRef.current = res.nextFollowBottom;
    programmaticScrollTopRef.current = res.nextProgrammaticScrollTop;
    if (!res.nextSmoothScrolling && smoothScrollingRef.current) {
      clearSmoothScroll();
    }
    if (res.shouldRepinToBottom) {
      pinToBottomNow(el);
      return;
    }
    scrollTopRef.current = nextScrollTop;
    viewportHeightRef.current = nextHeight;
    lastScrollTopRef.current = nextScrollTop;
    lastScrollHeightRef.current = el.scrollHeight;
    setShowScrollBottom((prev) => (prev === res.showScrollBottom ? prev : res.showScrollBottom));
    setScrollState((prev) =>
      Math.abs(prev.scrollTop - nextScrollTop) < 1 && Math.abs(prev.viewportHeight - nextHeight) < 1
        ? prev
        : { scrollTop: nextScrollTop, viewportHeight: nextHeight },
    );

    if (res.shouldCheckLoadOlder && hasMore && !loadingOlder) {
      const currentItems = itemsRef.current;
      const currentLayout = layoutRef.current;
      if (currentItems.length > 0 && currentLayout.offsets.length > 0) {
        const contentTop = Math.max(0, nextScrollTop - paddingTop);
        const visible = computeVisibleRange(
          currentLayout.offsets,
          currentLayout.sizes,
          contentTop,
          nextHeight,
          0,
        );
        const anchorItem = currentItems[visible.startIndex];
        const anchorOffset = currentLayout.offsets[visible.startIndex] ?? 0;
        if (anchorItem) {
          pendingPrependAnchorRef.current = {
            key: anchorItem.key,
            offsetInViewport: anchorOffset + paddingTop - nextScrollTop,
          };
        }
      }
      onLoadOlder();
    }
  }, [
    clearSmoothScroll,
    hasMore,
    loadingOlder,
    onLoadOlder,
    paddingTop,
    pinToBottomNow,
    scrollRef,
  ]);

  const handleUserScrollIntent = useCallback(() => {
    if (!smoothScrollingRef.current) return;
    clearSmoothScroll();
    followBottomRef.current = false;
  }, [clearSmoothScroll]);

  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      syncScrollMetrics();
    });
  }, [syncScrollMetrics]);

  useEffect(() => {
    return () => {
      clearSmoothScroll();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [clearSmoothScroll]);

  // Measure viewport resizes
  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measureViewport = () => {
      if (followBottomRef.current && !smoothScrollingRef.current) {
        pinToBottomNow(el);
        return;
      }
      const nextHeight = el.clientHeight || 600;
      const nextShow =
        Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) >
        SHOW_BOTTOM_BTN_THRESHOLD_PX;
      viewportHeightRef.current = nextHeight;
      lastScrollHeightRef.current = el.scrollHeight;
      setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
      setScrollState((prev) =>
        Math.abs(prev.viewportHeight - nextHeight) < 1
          ? prev
          : { scrollTop: el.scrollTop, viewportHeight: nextHeight },
      );
    };
    measureViewport();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measureViewport);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef, hasItems, pinToBottomNow]);

  // Single shared ResizeObserver for all mounted virtual rows
  useIsomorphicLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const scrollEl = scrollRef.current;
      const samples: VirtualHeightSample[] = [];
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = el.dataset.virtualKey;
        if (!key) continue;
        const nextHeight =
          entry.borderBoxSize?.[0]?.blockSize ??
          el.getBoundingClientRect().height ??
          entry.contentRect.height;
        samples.push({ key, height: nextHeight });
      }

      const { changed, aboveDelta } = applyVirtualHeightEntries({
        samples,
        heightsByKey: heightsByKeyRef.current,
        items: itemsRef.current,
        offsets: layoutRef.current.offsets,
        paddingTop,
        followBottom: followBottomRef.current,
        scrollTop: scrollEl?.scrollTop ?? 0,
      });

      if (changed) {
        if (aboveDelta !== 0 && scrollEl) {
          const prevTop = scrollEl.scrollTop;
          scrollEl.scrollTop = Math.max(0, prevTop + aboveDelta);
          const actualTop = scrollEl.scrollTop;
          if (Math.abs(actualTop - prevTop) >= 0.5) {
            programmaticScrollTopRef.current = actualTop;
          }
          scrollTopRef.current = actualTop;
          lastScrollTopRef.current = actualTop;
          setScrollState((prev) =>
            Math.abs(prev.scrollTop - actualTop) < 1 ? prev : { ...prev, scrollTop: actualTop },
          );
        }
        setHeightsByKey(new Map(heightsByKeyRef.current));
      }
    });
    observerRef.current = ro;
    for (const node of itemNodesRef.current.values()) {
      ro.observe(node);
    }
    return () => {
      ro.disconnect();
      observerRef.current = null;
    };
  }, [paddingTop, scrollRef]);

  const registerItemNode = useCallback((key: string, node: HTMLElement | null) => {
    const prev = itemNodesRef.current.get(key);
    if (prev && prev !== node) {
      observerRef.current?.unobserve(prev);
      itemNodesRef.current.delete(key);
    }
    if (node) {
      itemNodesRef.current.set(key, node);
      observerRef.current?.observe(node);
    }
  }, []);

  // Preserve exact visual scroll position when older entries are prepended
  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    const firstKey = items[0]?.key ?? null;
    const prepended =
      prevFirstKeyRef.current !== null && firstKey !== null && prevFirstKeyRef.current !== firstKey;
    prevFirstKeyRef.current = firstKey;

    if (el && prepended && pendingPrependAnchorRef.current) {
      const anchor = pendingPrependAnchorRef.current;
      pendingPrependAnchorRef.current = null;
      const anchorIdx = items.findIndex((it) => it.key === anchor.key);
      if (anchorIdx >= 0) {
        const nextAnchorTop = (layout.offsets[anchorIdx] ?? 0) + paddingTop;
        const targetTop = computePrependScrollTop(anchor.offsetInViewport, nextAnchorTop);
        const prevTop = el.scrollTop;
        el.scrollTop = targetTop;
        const actualTop = el.scrollTop;
        if (Math.abs(actualTop - prevTop) >= 0.5) {
          programmaticScrollTopRef.current = actualTop;
        }
        scrollTopRef.current = actualTop;
        lastScrollTopRef.current = actualTop;
        lastScrollHeightRef.current = el.scrollHeight;
        const nextShow =
          Math.max(0, el.scrollHeight - actualTop - el.clientHeight) > SHOW_BOTTOM_BTN_THRESHOLD_PX;
        setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
        setScrollState((prev) =>
          Math.abs(prev.scrollTop - actualTop) < 1 ? prev : { ...prev, scrollTop: actualTop },
        );
        return;
      }
    }

    if (!el || items.length === 0) return;

    if (!initialPositionedRef.current) {
      initialPositionedRef.current = true;
      pinToBottomNow(el);
      return;
    }

    if (followBottomRef.current) {
      if (!smoothScrollingRef.current) {
        pinToBottomNow(el);
      }
    } else {
      lastScrollHeightRef.current = el.scrollHeight;
      const nextShow =
        Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) >
        SHOW_BOTTOM_BTN_THRESHOLD_PX;
      setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
    }
  }, [
    items,
    layout.totalHeight,
    paddingBottom,
    paddingTop,
    pinToBottomNow,
    scrollRef,
    tailSignature,
  ]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = scrollRef.current;
      if (!el) return;
      followBottomRef.current = true;
      setShowScrollBottom(false);
      clearSmoothScroll();
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReducedMotion || behavior !== 'smooth') {
        pinToBottomNow(el);
        return;
      }
      smoothScrollingRef.current = true;
      const finishSmooth = () => {
        clearSmoothScroll();
        if (followBottomRef.current) {
          pinToBottomNow(el);
        }
      };
      el.addEventListener('scrollend', finishSmooth, { once: true });
      scrollEndCleanupRef.current = () => el.removeEventListener('scrollend', finishSmooth);
      smoothTimerRef.current = window.setTimeout(finishSmooth, 700);
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [clearSmoothScroll, pinToBottomNow, scrollRef],
  );

  const visibleItems = useMemo<VirtualPositionedItem[]>(() => {
    const contentTop = Math.max(0, scrollState.scrollTop - paddingTop);
    const { startIndex, endIndex } = computeVisibleRange(
      layout.offsets,
      layout.sizes,
      contentTop,
      scrollState.viewportHeight,
      OVERSCAN,
    );
    const slice: VirtualPositionedItem[] = [];
    for (let i = startIndex; i <= endIndex; i += 1) {
      const item = items[i];
      if (!item) continue;
      slice.push({ item, offset: (layout.offsets[i] ?? 0) + paddingTop });
    }
    return slice;
  }, [items, layout.offsets, layout.sizes, paddingTop, scrollState]);

  const totalContainerHeight =
    items.length > 0 ? paddingTop + layout.totalHeight + paddingBottom : 0;

  return {
    visibleItems,
    totalContainerHeight,
    showScrollBottom,
    handleScroll,
    handleUserScrollIntent,
    registerItemNode,
    scrollToBottom,
  };
}
