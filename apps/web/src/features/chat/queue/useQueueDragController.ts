import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { QueueBatch, QueuedMessage } from '@izzy/shared';
import {
  applyQueueDrop,
  areQueueBatchesEqual,
  extractDraggedMessage,
  resolveQueueDropIntent,
  type MeasuredBatchSnapshot,
  type MeasuredBox,
  type QueueDropIntent,
} from './queueDnDMath';

interface PendingDragStart {
  readonly pointerId: number;
  readonly messageId: string;
  readonly startClientX: number;
  readonly startClientY: number;
}

export interface ActiveQueueDragState {
  readonly pointerId: number;
  readonly draggedMessage: QueuedMessage;
  readonly sourceBatchId: string;
  readonly sourceBatchIndex: number;
  readonly sourceMessageIndex: number;
  readonly sourceWasGrouped: boolean;
  readonly remainingBatches: readonly QueueBatch[];
  readonly batchSnapshots: readonly MeasuredBatchSnapshot[];
  readonly startScrollTop: number;
  readonly startClientY: number;
  readonly currentClientY: number;
  readonly overlayLeft: number;
  readonly overlayTop: number;
  readonly overlayWidth: number;
  readonly draggedHeight: number;
  readonly intent: QueueDropIntent;
}

const DRAG_ACTIVATION_PX = 4;
const AUTOSCROLL_EDGE_PX = 28;
const AUTOSCROLL_MAX_STEP = 8;

export function createClientQueueBatchId(): string {
  return `qb_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function captureFrozenSnapshots(
  container: HTMLElement,
  remainingBatches: readonly QueueBatch[],
  excludedMessageId: string,
): MeasuredBatchSnapshot[] {
  const snapshots: MeasuredBatchSnapshot[] = [];
  for (const batch of remainingBatches) {
    const batchEl = container.querySelector<HTMLElement>(
      `[data-queue-batch-id="${CSS.escape(batch.id)}"]`,
    );
    if (!batchEl) continue;
    const batchRect = batchEl.getBoundingClientRect();
    const items: MeasuredBox[] = [];
    for (const msg of batch.messages) {
      if (msg.id === excludedMessageId) continue;
      const itemEl = batchEl.querySelector<HTMLElement>(
        `[data-queue-item-id="${CSS.escape(msg.id)}"]`,
      );
      if (!itemEl) continue;
      const r = itemEl.getBoundingClientRect();
      items.push({ id: msg.id, top: r.top, bottom: r.bottom, height: r.height });
    }
    snapshots.push({
      id: batch.id,
      top: batchRect.top,
      bottom: batchRect.bottom,
      height: batchRect.height,
      items,
    });
  }
  return snapshots;
}

/**
 * Manages pointer-capture drag-and-drop with frozen layout snapshots, ±4px hysteresis,
 * rAF edge auto-scroll, and Escape cancellation.
 */
export function useQueueDragController(params: {
  readonly listRef: RefObject<HTMLDivElement | null>;
  readonly batches: readonly QueueBatch[];
  readonly onReplaceQueue: (nextBatches: readonly QueueBatch[]) => void;
  readonly onAnnounce: (message: string) => void;
}) {
  const { listRef, batches, onReplaceQueue, onAnnounce } = params;
  const batchesRef = useRef(batches);
  const onReplaceRef = useRef(onReplaceQueue);
  const onAnnounceRef = useRef(onAnnounce);

  useEffect(() => {
    batchesRef.current = batches;
    onReplaceRef.current = onReplaceQueue;
    onAnnounceRef.current = onAnnounce;
  }, [batches, onReplaceQueue, onAnnounce]);

  const pendingRef = useRef<PendingDragStart | null>(null);
  const activeDragRef = useRef<ActiveQueueDragState | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveQueueDragState | null>(null);

  useEffect(() => {
    let rafId: number | null = null;

    const cleanupCursorAndRaf = () => {
      document.documentElement.style.cursor = '';
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const updateIntentForClientY = (clientY: number) => {
      const current = activeDragRef.current;
      const listEl = listRef.current;
      if (!current || !listEl) return;

      const dragCenterY =
        current.overlayTop +
        (clientY - current.startClientY) +
        current.draggedHeight / 2 +
        (listEl.scrollTop - current.startScrollTop);
      const nextIntent = resolveQueueDropIntent({
        pointerY: dragCenterY,
        remainingBatches: current.remainingBatches,
        batchSnapshots: current.batchSnapshots,
        sourceBatchId: current.sourceBatchId,
        sourceWasGrouped: current.sourceWasGrouped,
        prevIntent: current.intent,
      });

      const updated: ActiveQueueDragState = {
        ...current,
        currentClientY: clientY,
        intent: nextIntent,
      };
      activeDragRef.current = updated;
      setActiveDrag(updated);
    };

    const tickAutoScroll = () => {
      const current = activeDragRef.current;
      const listEl = listRef.current;
      if (!current || !listEl) {
        rafId = null;
        return;
      }

      if (listEl.scrollHeight > listEl.clientHeight) {
        const rect = listEl.getBoundingClientRect();
        let step = 0;
        if (current.currentClientY < rect.top + AUTOSCROLL_EDGE_PX && listEl.scrollTop > 0) {
          const ratio = Math.min(
            1,
            (rect.top + AUTOSCROLL_EDGE_PX - current.currentClientY) / AUTOSCROLL_EDGE_PX,
          );
          step = -Math.ceil(ratio * AUTOSCROLL_MAX_STEP);
        } else if (
          current.currentClientY > rect.bottom - AUTOSCROLL_EDGE_PX &&
          listEl.scrollTop + listEl.clientHeight < listEl.scrollHeight
        ) {
          const ratio = Math.min(
            1,
            (current.currentClientY - (rect.bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX,
          );
          step = Math.ceil(ratio * AUTOSCROLL_MAX_STEP);
        }
        if (step !== 0) {
          listEl.scrollTop += step;
          updateIntentForClientY(current.currentClientY);
        }
      }
      rafId = requestAnimationFrame(tickAutoScroll);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (drag) {
        if (e.pointerId !== drag.pointerId) return;
        updateIntentForClientY(e.clientY);
        return;
      }

      const pending = pendingRef.current;
      if (!pending || e.pointerId !== pending.pointerId) return;
      const dist = Math.hypot(e.clientX - pending.startClientX, e.clientY - pending.startClientY);
      if (dist < DRAG_ACTIVATION_PX) return;

      const listEl = listRef.current;
      if (!listEl) {
        pendingRef.current = null;
        return;
      }

      const rowEl = listEl.querySelector<HTMLElement>(
        `[data-queue-item-id="${CSS.escape(pending.messageId)}"]`,
      );
      const batchEl = rowEl?.closest<HTMLElement>('[data-queue-batch-id]');
      const extracted = extractDraggedMessage(batchesRef.current, pending.messageId);
      if (!rowEl || !extracted) {
        pendingRef.current = null;
        return;
      }

      const rowRect = rowEl.getBoundingClientRect();
      const overlayRect = batchEl?.getBoundingClientRect() ?? rowRect;
      const snapshots = captureFrozenSnapshots(
        listEl,
        extracted.remainingBatches,
        pending.messageId,
      );

      pendingRef.current = null;
      const initialDrag: ActiveQueueDragState = {
        pointerId: pending.pointerId,
        draggedMessage: extracted.draggedMessage,
        sourceBatchId: extracted.sourceBatchId,
        sourceBatchIndex: extracted.sourceBatchIndex,
        sourceMessageIndex: extracted.sourceMessageIndex,
        sourceWasGrouped: extracted.sourceWasGrouped,
        remainingBatches: extracted.remainingBatches,
        batchSnapshots: snapshots,
        startScrollTop: listEl.scrollTop,
        startClientY: pending.startClientY,
        currentClientY: e.clientY,
        overlayLeft: overlayRect.left,
        overlayTop: rowRect.top,
        overlayWidth: overlayRect.width,
        draggedHeight: rowRect.height,
        intent: extracted.initialIntent,
      };
      activeDragRef.current = initialDrag;
      setActiveDrag(initialDrag);
      document.documentElement.style.cursor = 'grabbing';
      onAnnounceRef.current('已开始拖拽排队消息');
      rafId = requestAnimationFrame(tickAutoScroll);
      updateIntentForClientY(e.clientY);
    };

    const finishDrag = (commit: boolean) => {
      pendingRef.current = null;
      const drag = activeDragRef.current;
      if (!drag) return;
      activeDragRef.current = null;
      setActiveDrag(null);
      cleanupCursorAndRaf();

      if (!commit) {
        onAnnounceRef.current('已取消排队拖拽');
        return;
      }

      const nextBatches = applyQueueDrop(
        drag.remainingBatches,
        drag.draggedMessage,
        drag.intent,
        createClientQueueBatchId,
      );
      if (!areQueueBatchesEqual(batchesRef.current, nextBatches)) {
        onReplaceRef.current(nextBatches);
        onAnnounceRef.current('已更新排队顺序');
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (pendingRef.current?.pointerId === e.pointerId) {
        pendingRef.current = null;
        return;
      }
      if (activeDragRef.current?.pointerId === e.pointerId) {
        finishDrag(true);
      }
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (
        pendingRef.current?.pointerId === e.pointerId ||
        activeDragRef.current?.pointerId === e.pointerId
      ) {
        finishDrag(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (activeDragRef.current || pendingRef.current)) {
        e.preventDefault();
        finishDrag(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cleanupCursorAndRaf();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [listRef]);

  const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, messageId: string) => {
    if (e.button !== 0 || activeDragRef.current || pendingRef.current) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic environments without pointer capture */
    }
    pendingRef.current = {
      pointerId: e.pointerId,
      messageId,
      startClientX: e.clientX,
      startClientY: e.clientY,
    };
  };

  return { activeDrag, startDrag };
}
