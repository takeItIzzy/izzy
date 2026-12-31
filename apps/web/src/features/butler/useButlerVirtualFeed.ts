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
} from './virtualListMath';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const OVERSCAN = 6;
const LOAD_OLDER_THRESHOLD_PX = 240;
const FOLLOW_BOTTOM_THRESHOLD_PX = 96;
const SHOW_BOTTOM_BTN_THRESHOLD_PX = 180;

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
  const initialPositionedRef = useRef(false);
  const pendingPrependAnchorRef = useRef<{
    readonly key: string;
    readonly offsetInViewport: number;
  } | null>(null);
  const prevFirstKeyRef = useRef<string | null>(items[0]?.key ?? null);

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

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const nextScrollTop = el.scrollTop;
    const nextHeight = el.clientHeight || 600;
    const distanceFromBottom = el.scrollHeight - nextScrollTop - el.clientHeight;
    scrollTopRef.current = nextScrollTop;
    viewportHeightRef.current = nextHeight;
    followBottomRef.current = distanceFromBottom <= FOLLOW_BOTTOM_THRESHOLD_PX;
    const nextShow = distanceFromBottom > SHOW_BOTTOM_BTN_THRESHOLD_PX;
    setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
    setScrollState((prev) =>
      Math.abs(prev.scrollTop - nextScrollTop) < 1 && Math.abs(prev.viewportHeight - nextHeight) < 1
        ? prev
        : { scrollTop: nextScrollTop, viewportHeight: nextHeight },
    );

    if (hasMore && !loadingOlder && nextScrollTop < LOAD_OLDER_THRESHOLD_PX) {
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
  }, [hasMore, loadingOlder, onLoadOlder, paddingTop, scrollRef]);

  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      syncScrollMetrics();
    });
  }, [syncScrollMetrics]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  // Measure viewport resizes
  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measureViewport = () => {
      const nextHeight = el.clientHeight || 600;
      viewportHeightRef.current = nextHeight;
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
  }, [scrollRef]);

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
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop + aboveDelta);
          scrollTopRef.current = scrollEl.scrollTop;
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
        el.scrollTop = targetTop;
        scrollTopRef.current = targetTop;
        setScrollState((prev) => ({ ...prev, scrollTop: targetTop }));
        return;
      }
    }

    if (!el || items.length === 0) return;

    if (!initialPositionedRef.current) {
      initialPositionedRef.current = true;
      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = target;
      scrollTopRef.current = target;
      setScrollState({ scrollTop: target, viewportHeight: el.clientHeight || 600 });
      return;
    }

    if (followBottomRef.current) {
      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = target;
      scrollTopRef.current = target;
    }
  }, [items, layout.totalHeight, paddingTop, scrollRef, tailSignature]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = scrollRef.current;
      if (!el) return;
      followBottomRef.current = true;
      setShowScrollBottom(false);
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [scrollRef],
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
    registerItemNode,
    scrollToBottom,
  };
}
