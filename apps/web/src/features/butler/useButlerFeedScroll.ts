import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  computeRestoredAnchorScrollTop,
  computeUnreadDividerScrollTop,
  isWithinButlerBottomPin,
  resolveButlerScrollTransition,
  selectButlerVisibleAnchor,
  shouldFollowNewUserEntry,
  shouldShowButlerScrollToBottom,
  type ButlerScrollAnchor,
  type ButlerScrollMode,
  type ButlerVisibleEntryRect,
} from './butlerScrollLogic';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const SAVE_ANCHOR_DEBOUNCE_MS = 80;
const PENDING_UNREAD_TOP_OFFSET_PX = 44;

function escapeId(id: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(id)
    : id.replace(/"/g, '\\"');
}

function measureElementTop(container: HTMLElement, selector: string): number | null {
  const target = container.querySelector<HTMLElement>(selector);
  if (!target) return null;
  return target.getBoundingClientRect().top;
}

export interface UseButlerFeedScrollOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
  readonly hasItems: boolean;
  readonly isViewing: boolean;
  readonly unreadDividerEntryId: string | null;
  readonly pendingUnreadTargetEntryId: string | null;
  readonly lastUserEntryId: string | null;
  readonly lastUserEntrySeq: number;
  readonly maxEntrySeq: number;
  readonly tailSignature: string;
  readonly getSavedScrollAnchor: () => ButlerScrollAnchor | null;
  readonly onSaveScrollAnchor: (anchor: ButlerScrollAnchor | null) => void;
}

export function useButlerFeedScroll({
  scrollRef,
  contentRef,
  hasItems,
  isViewing,
  unreadDividerEntryId,
  pendingUnreadTargetEntryId,
  lastUserEntryId,
  lastUserEntrySeq,
  maxEntrySeq,
  tailSignature,
  getSavedScrollAnchor,
  onSaveScrollAnchor,
}: UseButlerFeedScrollOptions) {
  const modeRef = useRef<ButlerScrollMode>('follow-bottom');
  const expectedScrollTopRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const smoothScrollingRef = useRef(false);
  const smoothTimerRef = useRef<number | null>(null);
  const scrollEndCleanupRef = useRef<(() => void) | null>(null);
  const saveAnchorTimerRef = useRef<number | null>(null);
  const initialPositionedRef = useRef(false);
  const prevUnreadDividerEntryIdRef = useRef<string | null>(null);
  const prevLastUserEntryIdRef = useRef<string | null>(null);
  const prevMaxEntrySeqRef = useRef(0);
  const prevIsViewingRef = useRef(isViewing);
  const isAutoLoadPausedRef = useRef(true);

  const getSavedScrollAnchorRef = useRef(getSavedScrollAnchor);
  const onSaveScrollAnchorRef = useRef(onSaveScrollAnchor);
  useIsomorphicLayoutEffect(() => {
    getSavedScrollAnchorRef.current = getSavedScrollAnchor;
    onSaveScrollAnchorRef.current = onSaveScrollAnchor;
  });

  const [showScrollBottom, setShowScrollBottom] = useState(false);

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

  const clearSaveAnchorTimer = useCallback(() => {
    if (saveAnchorTimerRef.current !== null) {
      window.clearTimeout(saveAnchorTimerRef.current);
      saveAnchorTimerRef.current = null;
    }
  }, []);

  const applyScrollTop = useCallback(
    (el: HTMLDivElement, nextTop: number, nextMode: ButlerScrollMode) => {
      modeRef.current = nextMode;
      if (Math.abs(el.scrollTop - nextTop) >= 1) {
        el.scrollTop = nextTop;
        expectedScrollTopRef.current = el.scrollTop;
      }
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
      const nextShow = shouldShowButlerScrollToBottom(
        el.scrollHeight,
        el.scrollTop,
        el.clientHeight,
      );
      setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
    },
    [],
  );

  const captureAndSaveAnchor = useCallback((el: HTMLDivElement | null) => {
    if (!initialPositionedRef.current || !el || el.clientHeight <= 0) return;
    if (
      modeRef.current === 'follow-bottom' ||
      isWithinButlerBottomPin(el.scrollHeight, el.scrollTop, el.clientHeight)
    ) {
      onSaveScrollAnchorRef.current({ mode: 'bottom' });
      return;
    }
    const containerTop = el.getBoundingClientRect().top;
    const nodes = el.querySelectorAll<HTMLElement>('[data-butler-entry-id]');
    const entries: ButlerVisibleEntryRect[] = [];
    for (const node of nodes) {
      const entryId = node.dataset.butlerEntryId;
      if (!entryId) continue;
      const rect = node.getBoundingClientRect();
      entries.push({ entryId, top: rect.top, bottom: rect.bottom });
    }
    const anchor = selectButlerVisibleAnchor({
      mode: modeRef.current,
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      containerTop,
      entries,
    });
    if (anchor) {
      onSaveScrollAnchorRef.current(anchor);
    }
  }, []);

  const alignToUnread = useCallback(
    (el: HTMLDivElement, entryId: string, topOffsetPx?: number): boolean => {
      const dividerTop =
        measureElementTop(el, '[data-butler-unread-divider="true"]') ??
        measureElementTop(el, `[data-butler-entry-id="${escapeId(entryId)}"]`);
      if (dividerTop === null) return false;
      const target = computeUnreadDividerScrollTop({
        scrollTop: el.scrollTop,
        containerTop: el.getBoundingClientRect().top,
        dividerTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        topOffsetPx,
      });
      applyScrollTop(el, target.scrollTop, target.mode);
      return true;
    },
    [applyScrollTop],
  );

  const restoreSavedPosition = useCallback(
    (el: HTMLDivElement) => {
      const saved = getSavedScrollAnchorRef.current();
      const entryTop =
        saved?.mode === 'entry'
          ? measureElementTop(el, `[data-butler-entry-id="${escapeId(saved.entryId)}"]`)
          : null;
      const target = computeRestoredAnchorScrollTop({
        anchor: saved,
        scrollTop: el.scrollTop,
        containerTop: el.getBoundingClientRect().top,
        entryTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      });
      applyScrollTop(el, target.scrollTop, target.mode);
    },
    [applyScrollTop],
  );

  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasItems) return;

    if (!initialPositionedRef.current) {
      initialPositionedRef.current = true;
      prevLastUserEntryIdRef.current = lastUserEntryId;
      prevMaxEntrySeqRef.current = maxEntrySeq;
      prevUnreadDividerEntryIdRef.current = unreadDividerEntryId;

      if (unreadDividerEntryId !== null) {
        if (!alignToUnread(el, unreadDividerEntryId)) {
          restoreSavedPosition(el);
        }
        isAutoLoadPausedRef.current = false;
        return;
      }

      if (pendingUnreadTargetEntryId !== null) {
        if (!alignToUnread(el, pendingUnreadTargetEntryId, PENDING_UNREAD_TOP_OFFSET_PX)) {
          restoreSavedPosition(el);
        }
        return;
      }

      restoreSavedPosition(el);
      isAutoLoadPausedRef.current = false;
      return;
    }

    if (
      unreadDividerEntryId !== null &&
      unreadDividerEntryId !== prevUnreadDividerEntryIdRef.current
    ) {
      prevUnreadDividerEntryIdRef.current = unreadDividerEntryId;
      clearSmoothScroll();
      alignToUnread(el, unreadDividerEntryId);
      isAutoLoadPausedRef.current = false;
      return;
    }
    prevUnreadDividerEntryIdRef.current = unreadDividerEntryId;

    const prevMaxSeq = prevMaxEntrySeqRef.current;
    prevMaxEntrySeqRef.current = Math.max(prevMaxSeq, maxEntrySeq);
    if (
      shouldFollowNewUserEntry({
        prevLastUserEntryId: prevLastUserEntryIdRef.current,
        nextLastUserEntryId: lastUserEntryId,
        nextLastUserEntrySeq: lastUserEntrySeq,
        prevMaxEntrySeq: prevMaxSeq,
      })
    ) {
      prevLastUserEntryIdRef.current = lastUserEntryId;
      clearSmoothScroll();
      applyScrollTop(el, Math.max(0, el.scrollHeight - el.clientHeight), 'follow-bottom');
      captureAndSaveAnchor(el);
      isAutoLoadPausedRef.current = false;
      return;
    }
    prevLastUserEntryIdRef.current = lastUserEntryId;

    if (modeRef.current === 'follow-bottom' && !smoothScrollingRef.current) {
      applyScrollTop(el, Math.max(0, el.scrollHeight - el.clientHeight), 'follow-bottom');
    } else {
      lastScrollHeightRef.current = el.scrollHeight;
      const nextShow = shouldShowButlerScrollToBottom(
        el.scrollHeight,
        el.scrollTop,
        el.clientHeight,
      );
      setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
    }

    if (pendingUnreadTargetEntryId === null && !smoothScrollingRef.current) {
      isAutoLoadPausedRef.current = false;
    }
  }, [
    alignToUnread,
    applyScrollTop,
    captureAndSaveAnchor,
    clearSmoothScroll,
    hasItems,
    lastUserEntryId,
    lastUserEntrySeq,
    maxEntrySeq,
    pendingUnreadTargetEntryId,
    restoreSavedPosition,
    scrollRef,
    tailSignature,
    unreadDividerEntryId,
  ]);

  // Keep pinned to bottom when container or content resizes in follow-bottom mode.
  useEffect(() => {
    const scrollerEl = scrollRef.current;
    if (!scrollerEl || !hasItems || typeof ResizeObserver === 'undefined') return;
    const handleResize = () => {
      if (!initialPositionedRef.current) return;
      if (modeRef.current === 'follow-bottom' && !smoothScrollingRef.current) {
        applyScrollTop(
          scrollerEl,
          Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight),
          'follow-bottom',
        );
        return;
      }
      lastScrollHeightRef.current = scrollerEl.scrollHeight;
      const nextShow = shouldShowButlerScrollToBottom(
        scrollerEl.scrollHeight,
        scrollerEl.scrollTop,
        scrollerEl.clientHeight,
      );
      setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
    };
    const observer = new ResizeObserver(handleResize);
    observer.observe(scrollerEl);
    const innerEl = contentRef.current;
    if (innerEl) observer.observe(innerEl);
    return () => observer.disconnect();
  }, [applyScrollTop, contentRef, hasItems, scrollRef]);

  // Save anchor when leaving Butler view (isViewing: true -> false).
  useIsomorphicLayoutEffect(() => {
    const wasViewing = prevIsViewingRef.current;
    prevIsViewingRef.current = isViewing;
    if (wasViewing && !isViewing) {
      clearSaveAnchorTimer();
      captureAndSaveAnchor(scrollRef.current);
    }
  }, [captureAndSaveAnchor, clearSaveAnchorTimer, isViewing, scrollRef]);

  // Save anchor before DOM detachment on unmount.
  useIsomorphicLayoutEffect(() => {
    const el = scrollRef.current;
    return () => {
      clearSaveAnchorTimer();
      captureAndSaveAnchor(el);
    };
  }, [captureAndSaveAnchor, clearSaveAnchorTimer, hasItems, scrollRef]);

  useEffect(
    () => () => {
      clearSmoothScroll();
      clearSaveAnchorTimer();
    },
    [clearSaveAnchorTimer, clearSmoothScroll],
  );

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prevScrollHeight = lastScrollHeightRef.current;
    const prevScrollTop = lastScrollTopRef.current;
    lastScrollHeightRef.current = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;

    const res = resolveButlerScrollTransition({
      currentMode: modeRef.current,
      smoothScrolling: smoothScrollingRef.current,
      expectedScrollTop: expectedScrollTopRef.current,
      prevScrollTop,
      prevScrollHeight,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    if (res.clearExpected) expectedScrollTopRef.current = null;
    modeRef.current = res.nextMode;
    if (!res.nextSmoothScrolling && smoothScrollingRef.current) {
      clearSmoothScroll();
      isAutoLoadPausedRef.current = false;
    }
    setShowScrollBottom((prev) => (prev === res.showScrollBottom ? prev : res.showScrollBottom));

    if (res.isUserScroll) {
      isAutoLoadPausedRef.current = false;
      clearSaveAnchorTimer();
      saveAnchorTimerRef.current = window.setTimeout(() => {
        saveAnchorTimerRef.current = null;
        captureAndSaveAnchor(scrollRef.current);
      }, SAVE_ANCHOR_DEBOUNCE_MS);
    }
  }, [captureAndSaveAnchor, clearSaveAnchorTimer, clearSmoothScroll, scrollRef]);

  const handleUserScrollIntent = useCallback(
    (event?: { readonly target?: EventTarget | null }) => {
      if (smoothScrollingRef.current) {
        clearSmoothScroll();
        modeRef.current = 'manual';
        isAutoLoadPausedRef.current = false;
        return;
      }
      if (
        typeof Element !== 'undefined' &&
        event?.target instanceof Element &&
        event.target.closest(
          '[data-slot="collapsible"][data-state="closed"] [aria-expanded="false"]',
        )
      ) {
        modeRef.current = 'manual';
        isAutoLoadPausedRef.current = false;
      }
    },
    [clearSmoothScroll],
  );

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = scrollRef.current;
      if (!el) return;
      clearSmoothScroll();
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (prefersReducedMotion || behavior !== 'smooth') {
        isAutoLoadPausedRef.current = false;
        applyScrollTop(el, Math.max(0, el.scrollHeight - el.clientHeight), 'follow-bottom');
        captureAndSaveAnchor(el);
        return;
      }
      modeRef.current = 'follow-bottom';
      setShowScrollBottom(false);
      smoothScrollingRef.current = true;
      isAutoLoadPausedRef.current = true;
      const finishSmooth = () => {
        clearSmoothScroll();
        isAutoLoadPausedRef.current = false;
        if (modeRef.current === 'follow-bottom') {
          applyScrollTop(el, Math.max(0, el.scrollHeight - el.clientHeight), 'follow-bottom');
          captureAndSaveAnchor(el);
        }
      };
      el.addEventListener('scrollend', finishSmooth, { once: true });
      scrollEndCleanupRef.current = () => el.removeEventListener('scrollend', finishSmooth);
      smoothTimerRef.current = window.setTimeout(finishSmooth, 700);
      el.scrollTo({ top: el.scrollHeight, behavior });
    },
    [applyScrollTop, captureAndSaveAnchor, clearSmoothScroll, scrollRef],
  );

  const setManualMode = useCallback(() => {
    clearSmoothScroll();
    modeRef.current = 'manual';
  }, [clearSmoothScroll]);

  return {
    showScrollBottom,
    isAutoLoadPausedRef,
    handleScroll,
    handleUserScrollIntent,
    scrollToBottom,
    setManualMode,
  };
}
