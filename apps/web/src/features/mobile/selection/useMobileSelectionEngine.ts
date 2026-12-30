import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { TextQuoteAnchor } from '@izzy/shared';
import { highlightRegistry } from '@/features/chat/annotations/highlightRegistry';
import { captureTextQuoteAnchor } from '@/features/chat/annotations/textAnchor';
import type { AnchorRectSnapshot } from '@/store/storeTypes';
import {
  computeEdgeScrollVelocity,
  computeToolbarPlacement,
  LONG_PRESS_MS,
  shouldCancelLongPress,
  snapWordBounds,
  TOUCH_HANDLE_Y_OFFSET_PX,
  type WordSegmenterLike,
} from './selectionMath';

const wordSegmenter: WordSegmenterLike | null = (() => {
  const intlObj = Intl as unknown as {
    Segmenter?: new (loc: string, opts: { granularity: 'word' }) => WordSegmenterLike;
  };
  if (typeof intlObj.Segmenter !== 'function') return null;
  return new intlObj.Segmenter('zh-CN', { granularity: 'word' });
})();

function getCaretRange(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (typeof doc.caretRangeFromPoint === 'function') {
    const r = doc.caretRangeFromPoint(x, y);
    if (r) return r;
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      const r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.collapse(true);
      return r;
    }
  }
  return null;
}

function closestAnnotatable(node: Node | null): HTMLElement | null {
  let curr: Node | null = node;
  while (curr) {
    if (curr instanceof HTMLElement && curr.dataset.annotatable === 'true') return curr;
    curr = curr.parentNode;
  }
  return null;
}

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let curr: HTMLElement | null = el;
  while (curr) {
    const style = window.getComputedStyle(curr);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      curr.scrollHeight > curr.clientHeight
    ) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

function comparePoints(aNode: Node, aOff: number, bNode: Node, bOff: number): number {
  const a = document.createRange();
  a.setStart(aNode, aOff);
  a.collapse(true);
  const b = document.createRange();
  b.setStart(bNode, bOff);
  b.collapse(true);
  return a.compareBoundaryPoints(Range.START_TO_START, b);
}

export interface MobileSelectionSnapshot {
  readonly quote: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
  readonly toolbarX: number;
  readonly toolbarY: number;
  readonly placeBelow: boolean;
  readonly rect: AnchorRectSnapshot;
  readonly fallbackMode: boolean;
}

export function useMobileSelectionEngine(opts: {
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly enabled: boolean;
}) {
  const [selection, setSelection] = useState<MobileSelectionSnapshot | null>(null);
  const activeRangeRef = useRef<Range | null>(null);
  const activeBlockRef = useRef<HTMLElement | null>(null);
  const dragHandleRef = useRef<'start' | 'end' | null>(null);
  const timerRef = useRef<number | null>(null);
  const paintRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number; type: string }>({
    x: 0,
    y: 0,
    type: 'touch',
  });

  const stopEdgeScroll = useCallback(() => {
    if (scrollRafRef.current !== null) {
      window.cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);

  const clearSelection = useCallback(() => {
    stopEdgeScroll();
    if (paintRafRef.current !== null) {
      window.cancelAnimationFrame(paintRafRef.current);
      paintRafRef.current = null;
    }
    activeRangeRef.current = null;
    activeBlockRef.current = null;
    dragHandleRef.current = null;
    highlightRegistry.setMobileSelectionRange(null);
    setSelection(null);
  }, [stopEdgeScroll]);

  const paintNow = useCallback(() => {
    paintRafRef.current = null;
    const host = opts.hostRef.current;
    const range = activeRangeRef.current;
    const block = activeBlockRef.current;
    if (!host || !range || !block || !block.isConnected) {
      clearSelection();
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5);
    if (rects.length === 0) {
      clearSelection();
      return;
    }
    const supportsNative = highlightRegistry.supportsCssHighlights();
    if (supportsNative) {
      highlightRegistry.setMobileSelectionRange(range);
    }
    const first = rects[0]!;
    const last = rects[rects.length - 1]!;
    const bound = range.getBoundingClientRect();
    const minTop = Math.min(...rects.map((r) => r.top)) - hostRect.top;
    const maxBottom = Math.max(...rects.map((r) => r.bottom)) - hostRect.top;
    const midX =
      (Math.min(...rects.map((r) => r.left)) + Math.max(...rects.map((r) => r.right))) / 2 -
      hostRect.left;
    const placement = computeToolbarPlacement({
      minTop,
      maxBottom,
      midX,
      hostWidth: hostRect.width,
    });

    setSelection({
      quote: range.toString().trim(),
      turnId: block.dataset.turnId ?? '',
      itemId: block.dataset.itemId ?? '',
      startX: first.left - hostRect.left,
      startY: first.bottom - hostRect.top,
      endX: last.right - hostRect.left,
      endY: last.bottom - hostRect.top,
      toolbarX: placement.toolbarX,
      toolbarY: placement.toolbarY,
      placeBelow: placement.placeBelow,
      rect: {
        top: bound.top,
        left: bound.left,
        bottom: bound.bottom,
        width: bound.width,
        height: bound.height,
      },
      fallbackMode: !supportsNative,
    });
  }, [clearSelection, opts.hostRef]);

  const schedulePaint = useCallback(() => {
    if (paintRafRef.current !== null) return;
    paintRafRef.current = window.requestAnimationFrame(paintNow);
  }, [paintNow]);

  const updateRangeFromPoint = useCallback(
    (clientX: number, clientY: number, pointerType: string) => {
      const handle = dragHandleRef.current;
      const range = activeRangeRef.current;
      const block = activeBlockRef.current;
      if (!handle || !range || !block) return;
      const caret = getCaretRange(
        clientX,
        clientY + (pointerType === 'touch' ? TOUCH_HANDLE_Y_OFFSET_PX : -8),
      );
      if (!caret || closestAnnotatable(caret.startContainer) !== block) return;
      const next = document.createRange();
      if (handle === 'start') {
        if (
          comparePoints(
            caret.startContainer,
            caret.startOffset,
            range.endContainer,
            range.endOffset,
          ) <= 0
        ) {
          next.setStart(caret.startContainer, caret.startOffset);
          next.setEnd(range.endContainer, range.endOffset);
        } else {
          next.setStart(range.endContainer, range.endOffset);
          next.setEnd(caret.startContainer, caret.startOffset);
          dragHandleRef.current = 'end';
        }
      } else if (
        comparePoints(
          range.startContainer,
          range.startOffset,
          caret.startContainer,
          caret.startOffset,
        ) <= 0
      ) {
        next.setStart(range.startContainer, range.startOffset);
        next.setEnd(caret.startContainer, caret.startOffset);
      } else {
        next.setStart(caret.startContainer, caret.startOffset);
        next.setEnd(range.startContainer, range.startOffset);
        dragHandleRef.current = 'start';
      }
      if (next.toString().length > 0) {
        activeRangeRef.current = next;
        schedulePaint();
      }
    },
    [schedulePaint],
  );

  const startAt = useCallback(
    (x: number, y: number) => {
      const host = opts.hostRef.current;
      const caret = getCaretRange(x, y);
      if (!host || !caret) return;
      const block = closestAnnotatable(caret.startContainer);
      if (!block || !host.contains(block)) return;

      let range: Range | null = null;
      if (!highlightRegistry.supportsCssHighlights()) {
        // Older WebKit fallback: select entire block cleanly for sheet action
        const full = document.createRange();
        full.selectNodeContents(block);
        if (full.toString().trim()) range = full;
      } else if (caret.startContainer.nodeType === Node.TEXT_NODE) {
        const text = caret.startContainer.textContent ?? '';
        const bounds = snapWordBounds(text, caret.startOffset, wordSegmenter);
        if (bounds) {
          range = document.createRange();
          range.setStart(caret.startContainer, bounds.start);
          range.setEnd(caret.startContainer, bounds.end);
        }
      } else {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        const firstText = walker.nextNode();
        if (firstText) {
          const bounds = snapWordBounds(firstText.textContent ?? '', 0, wordSegmenter);
          if (bounds) {
            range = document.createRange();
            range.setStart(firstText, bounds.start);
            range.setEnd(firstText, bounds.end);
          }
        }
      }

      if (!range || !range.toString().trim()) return;
      activeBlockRef.current = block;
      activeRangeRef.current = range;
      window.getSelection()?.removeAllRanges();
      schedulePaint();
    },
    [opts.hostRef, schedulePaint],
  );

  const captureAnchor = useCallback((): {
    readonly anchor: TextQuoteAnchor;
    readonly rect: AnchorRectSnapshot;
  } | null => {
    const block = activeBlockRef.current;
    const range = activeRangeRef.current;
    if (!block || !range) return null;
    const turnId = block.dataset.turnId ?? '';
    const itemId = block.dataset.itemId ?? '';
    const anchor = captureTextQuoteAnchor(block, range, turnId, itemId);
    if (!anchor) return null;
    const bound = range.getBoundingClientRect();
    return {
      anchor,
      rect: {
        top: bound.top,
        left: bound.left,
        bottom: bound.bottom,
        width: bound.width,
        height: bound.height,
      },
    };
  }, []);

  useEffect(() => {
    const host = opts.hostRef.current;
    if (!host || !opts.enabled) return;

    const cancelTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-mobile-sel-ui="1"]') || e.touches.length !== 1) return;
      const block = closestAnnotatable(target);
      if (!block) {
        if (activeRangeRef.current) clearSelection();
        return;
      }
      const { clientX: sx, clientY: sy } = e.touches[0]!;
      cancelTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        startAt(sx, sy);
      }, LONG_PRESS_MS);
      const onMove = (ev: TouchEvent) => {
        if (ev.touches.length !== 1) return cancelTimer();
        if (shouldCancelLongPress(sx, sy, ev.touches[0]!.clientX, ev.touches[0]!.clientY)) {
          cancelTimer();
        }
      };
      const clean = () => {
        cancelTimer();
        host.removeEventListener('touchmove', onMove);
        host.removeEventListener('touchend', clean);
        host.removeEventListener('touchcancel', clean);
      };
      host.addEventListener('touchmove', onMove, { passive: true });
      host.addEventListener('touchend', clean, { passive: true });
      host.addEventListener('touchcancel', clean, { passive: true });
    };

    const onDblClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-mobile-sel-ui="1"]') || !closestAnnotatable(target)) return;
      e.preventDefault();
      startAt(e.clientX, e.clientY);
    };

    const onScroll = () => {
      if (activeRangeRef.current) schedulePaint();
    };

    host.addEventListener('touchstart', onTouchStart, { passive: true });
    host.addEventListener('dblclick', onDblClick);
    host.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => {
      cancelTimer();
      host.removeEventListener('touchstart', onTouchStart);
      host.removeEventListener('dblclick', onDblClick);
      host.removeEventListener('scroll', onScroll, { capture: true });
      highlightRegistry.setMobileSelectionRange(null);
    };
  }, [clearSelection, opts.enabled, opts.hostRef, schedulePaint, startAt]);

  useEffect(() => {
    const tickEdgeScroll = () => {
      if (!dragHandleRef.current) {
        scrollRafRef.current = null;
        return;
      }
      const scroller = findScrollContainer(activeBlockRef.current);
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        const dy = computeEdgeScrollVelocity(lastPointerRef.current.y, rect.top, rect.bottom);
        if (dy !== 0) {
          scroller.scrollTop += dy;
          updateRangeFromPoint(
            lastPointerRef.current.x,
            lastPointerRef.current.y,
            lastPointerRef.current.type,
          );
        }
      }
      scrollRafRef.current = window.requestAnimationFrame(tickEdgeScroll);
    };

    const onMove = (e: PointerEvent) => {
      if (!dragHandleRef.current) return;
      lastPointerRef.current = { x: e.clientX, y: e.clientY, type: e.pointerType };
      updateRangeFromPoint(e.clientX, e.clientY, e.pointerType);
      if (scrollRafRef.current === null) {
        scrollRafRef.current = window.requestAnimationFrame(tickEdgeScroll);
      }
    };

    const onUp = () => {
      dragHandleRef.current = null;
      stopEdgeScroll();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      stopEdgeScroll();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [stopEdgeScroll, updateRangeFromPoint]);

  const startHandleDrag = (which: 'start' | 'end') => {
    dragHandleRef.current = which;
  };

  return { selection, clearSelection, startHandleDrag, captureAnchor };
}
