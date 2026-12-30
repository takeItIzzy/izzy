import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { TextQuoteAnchor } from '@izzy/shared';
import type { AnchorRectSnapshot } from '@/store/storeTypes';
import { captureTextQuoteAnchor } from './textAnchor';

export interface ActiveTextSelection {
  readonly anchor: TextQuoteAnchor;
  readonly turnSeq: number;
  readonly rect: AnchorRectSnapshot;
}

function closestAnnotatableElement(node: Node | null): HTMLElement | null {
  let curr: Node | null = node;
  while (curr) {
    if (curr instanceof HTMLElement && curr.dataset.annotatable === 'true') {
      return curr;
    }
    curr = curr.parentNode;
  }
  return null;
}

function extractSelectionRect(range: Range): AnchorRectSnapshot | null {
  const box = range.getBoundingClientRect();
  if (box.width <= 0 && box.height <= 0) return null;
  const rects = range.getClientRects();
  const anchorRect = rects.length > 0 ? rects[0]! : box;
  return {
    top: anchorRect.top,
    left: box.left,
    bottom: box.bottom,
    width: box.width,
    height: box.height,
  };
}

export function useTextSelection(opts: {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly enabled: boolean;
}) {
  const [selection, setSelection] = useState<ActiveTextSelection | null>(null);
  const rafRef = useRef<number | null>(null);

  const clearSelection = useCallback((clearNative = false) => {
    setSelection(null);
    if (clearNative && typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
  }, []);

  const inspectSelection = useCallback(() => {
    if (!opts.enabled) {
      setSelection(null);
      return;
    }
    const container = opts.containerRef.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setSelection(null);
      return;
    }

    const range = sel.getRangeAt(0);
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
      setSelection(null);
      return;
    }

    const startBlock = closestAnnotatableElement(range.startContainer);
    const endBlock = closestAnnotatableElement(range.endContainer);
    if (!startBlock || startBlock !== endBlock) {
      setSelection(null);
      return;
    }

    const turnId = startBlock.dataset.turnId;
    const itemId = startBlock.dataset.itemId;
    const turnSeq = Number(startBlock.dataset.turnSeq);
    if (!turnId || !itemId || !Number.isFinite(turnSeq) || turnSeq <= 0) {
      setSelection(null);
      return;
    }

    const anchor = captureTextQuoteAnchor(startBlock, range, turnId, itemId);
    const rect = extractSelectionRect(range);
    if (!anchor || !rect) {
      setSelection(null);
      return;
    }

    setSelection({ anchor, turnSeq, rect });
  }, [opts.containerRef, opts.enabled]);

  useEffect(() => {
    const container = opts.containerRef.current;
    if (!container || !opts.enabled) {
      return;
    }

    const scheduleInspect = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        inspectSelection();
      });
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-selection-toolbar="true"]')) return;
      setSelection(null);
    };

    const handleScroll = () => {
      setSelection(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelection(null);
      }
    };

    container.addEventListener('mouseup', scheduleInspect);
    container.addEventListener('keyup', scheduleInspect);
    container.addEventListener('mousedown', handleMouseDown);
    container.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      container.removeEventListener('mouseup', scheduleInspect);
      container.removeEventListener('keyup', scheduleInspect);
      container.removeEventListener('mousedown', handleMouseDown);
      container.removeEventListener('scroll', handleScroll);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [inspectSelection, opts.containerRef, opts.enabled]);

  return { selection: opts.enabled ? selection : null, clearSelection };
}
