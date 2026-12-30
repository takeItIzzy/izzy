import type { QueueBatch, QueuedMessage } from '@izzy/shared';

export interface MeasuredBox {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

export interface MeasuredBatchSnapshot {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
  readonly items: readonly MeasuredBox[];
}

export type QueueDropIntent =
  | { readonly kind: 'standalone'; readonly batchIndex: number }
  | {
      readonly kind: 'merge_into_standalone';
      readonly targetBatchId: string;
      readonly position: 'before' | 'after';
    }
  | {
      readonly kind: 'insert_into_group';
      readonly targetBatchId: string;
      readonly insertIndex: number;
    };

export interface ExtractedDragState {
  readonly draggedMessage: QueuedMessage;
  readonly sourceBatchId: string;
  readonly sourceBatchIndex: number;
  readonly sourceMessageIndex: number;
  readonly sourceWasGrouped: boolean;
  readonly remainingBatches: readonly QueueBatch[];
  readonly initialIntent: QueueDropIntent;
}

const HYSTERESIS_PX = 4;

/**
 * Extracts the dragged message from the current batches so hit-testing operates against
 * the remaining items while tracking whether it originated inside a group.
 */
export function extractDraggedMessage(
  batches: readonly QueueBatch[],
  messageId: string,
): ExtractedDragState | null {
  for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
    const batch = batches[bIdx]!;
    const mIdx = batch.messages.findIndex((m) => m.id === messageId);
    if (mIdx === -1) continue;

    const draggedMessage = batch.messages[mIdx]!;
    const sourceWasGrouped = batch.messages.length >= 2;
    const remainingBatches: QueueBatch[] = [];

    for (const current of batches) {
      if (current.id !== batch.id) {
        remainingBatches.push(current);
      } else if (sourceWasGrouped) {
        remainingBatches.push({
          id: current.id,
          messages: current.messages.filter((m) => m.id !== messageId),
        });
      }
    }

    const initialIntent: QueueDropIntent = sourceWasGrouped
      ? { kind: 'insert_into_group', targetBatchId: batch.id, insertIndex: mIdx }
      : { kind: 'standalone', batchIndex: bIdx };

    return {
      draggedMessage,
      sourceBatchId: batch.id,
      sourceBatchIndex: bIdx,
      sourceMessageIndex: mIdx,
      sourceWasGrouped,
      remainingBatches,
      initialIntent,
    };
  }

  return null;
}

function resolveCrossedIndex(
  pointerY: number,
  midpoints: readonly number[],
  prevIndex: number | undefined,
): number {
  let count = 0;
  for (let k = 0; k < midpoints.length; k += 1) {
    const mid = midpoints[k]!;
    if (prevIndex === undefined) {
      if (pointerY >= mid) count += 1;
      continue;
    }
    const threshold = prevIndex <= k ? mid + HYSTERESIS_PX : mid - HYSTERESIS_PX;
    if (pointerY >= threshold) {
      count += 1;
    }
  }
  return count;
}

/**
 * Resolves the intended drop slot using frozen initial DOM boxes and ±4px hysteresis
 * around midpoints and edges so animated previews never cause hit-test jitter.
 */
export function resolveQueueDropIntent(params: {
  readonly pointerY: number;
  readonly remainingBatches: readonly QueueBatch[];
  readonly batchSnapshots: readonly MeasuredBatchSnapshot[];
  readonly sourceBatchId: string;
  readonly sourceWasGrouped: boolean;
  readonly prevIntent?: QueueDropIntent;
}): QueueDropIntent {
  const {
    pointerY,
    remainingBatches,
    batchSnapshots,
    sourceBatchId,
    sourceWasGrouped,
    prevIntent,
  } = params;

  const snapshotById = new Map<string, MeasuredBatchSnapshot>();
  for (const snap of batchSnapshots) {
    snapshotById.set(snap.id, snap);
  }

  for (const batch of remainingBatches) {
    const snap = snapshotById.get(batch.id);
    if (!snap || snap.height <= 0) continue;

    const isOriginGroup = sourceWasGrouped && batch.id === sourceBatchId;
    if (isOriginGroup) {
      const sameOrigin =
        prevIntent?.kind === 'insert_into_group' && prevIntent.targetBatchId === batch.id;
      const margin = sameOrigin ? HYSTERESIS_PX : 0;
      if (pointerY >= snap.top - margin && pointerY <= snap.bottom + margin) {
        const prevIdx = sameOrigin ? prevIntent.insertIndex : undefined;
        const itemMidpoints = snap.items.map((item) => (item.top + item.bottom) / 2);
        return {
          kind: 'insert_into_group',
          targetBatchId: batch.id,
          insertIndex: resolveCrossedIndex(pointerY, itemMidpoints, prevIdx),
        };
      }
      continue;
    }

    if (batch.messages.length >= 2) {
      const sameTarget =
        prevIntent?.kind === 'insert_into_group' && prevIntent.targetBatchId === batch.id;
      const baseEdge = Math.min(5, snap.height * 0.14);
      const edge = sameTarget ? Math.max(1, baseEdge - HYSTERESIS_PX) : baseEdge;
      if (pointerY >= snap.top + edge && pointerY <= snap.bottom - edge) {
        const prevIdx = sameTarget ? prevIntent.insertIndex : undefined;
        const itemMidpoints = snap.items.map((item) => (item.top + item.bottom) / 2);
        return {
          kind: 'insert_into_group',
          targetBatchId: batch.id,
          insertIndex: resolveCrossedIndex(pointerY, itemMidpoints, prevIdx),
        };
      }
      continue;
    }

    // Standalone batch target: hovering interior merges in place with a before/after edge bar.
    const sameMerge =
      prevIntent?.kind === 'merge_into_standalone' && prevIntent.targetBatchId === batch.id;
    const baseEdge = Math.min(5, snap.height * 0.14);
    const edge = sameMerge ? Math.max(1, baseEdge - HYSTERESIS_PX) : baseEdge;
    if (
      snap.bottom - snap.top > edge * 2 &&
      pointerY >= snap.top + edge &&
      pointerY <= snap.bottom - edge
    ) {
      const mid = (snap.top + snap.bottom) / 2;
      let position: 'before' | 'after';
      if (sameMerge) {
        if (prevIntent.position === 'before') {
          position = pointerY > mid + HYSTERESIS_PX ? 'after' : 'before';
        } else {
          position = pointerY < mid - HYSTERESIS_PX ? 'before' : 'after';
        }
      } else {
        position = pointerY < mid ? 'before' : 'after';
      }
      return {
        kind: 'merge_into_standalone',
        targetBatchId: batch.id,
        position,
      };
    }
  }

  const batchCenters: number[] = [];
  for (const batch of remainingBatches) {
    const snap = snapshotById.get(batch.id);
    if (snap) {
      batchCenters.push((snap.top + snap.bottom) / 2);
    }
  }
  const prevStandaloneIdx = prevIntent?.kind === 'standalone' ? prevIntent.batchIndex : undefined;
  return {
    kind: 'standalone',
    batchIndex: resolveCrossedIndex(pointerY, batchCenters, prevStandaloneIdx),
  };
}

/**
 * Applies a resolved QueueDropIntent onto remainingBatches to produce canonical QueueBatch[].
 */
export function applyQueueDrop(
  remainingBatches: readonly QueueBatch[],
  draggedMessage: QueuedMessage,
  intent: QueueDropIntent,
  createBatchId: () => string,
): QueueBatch[] {
  if (intent.kind === 'standalone') {
    const next = [...remainingBatches];
    const insertAt = Math.max(0, Math.min(next.length, intent.batchIndex));
    next.splice(insertAt, 0, {
      id: createBatchId(),
      messages: [draggedMessage],
    });
    return next.filter((b) => b.messages.length > 0);
  }

  if (intent.kind === 'merge_into_standalone') {
    let applied = false;
    const next = remainingBatches.map((batch) => {
      if (batch.id !== intent.targetBatchId) return batch;
      applied = true;
      return {
        id: batch.id,
        messages:
          intent.position === 'before'
            ? [draggedMessage, ...batch.messages]
            : [...batch.messages, draggedMessage],
      };
    });
    if (!applied) {
      next.push({ id: createBatchId(), messages: [draggedMessage] });
    }
    return next.filter((b) => b.messages.length > 0);
  }

  let applied = false;
  const next = remainingBatches.map((batch) => {
    if (batch.id !== intent.targetBatchId) return batch;
    applied = true;
    const msgs = [...batch.messages];
    const insertAt = Math.max(0, Math.min(msgs.length, intent.insertIndex));
    msgs.splice(insertAt, 0, draggedMessage);
    return {
      id: batch.id,
      messages: msgs,
    };
  });
  if (!applied) {
    next.push({ id: createBatchId(), messages: [draggedMessage] });
  }
  return next.filter((b) => b.messages.length > 0);
}

/**
 * Keyboard accessibility helper (Alt+ArrowUp / Alt+ArrowDown) to reorder or pull out of a group.
 */
export function moveQueueMessageByStep(
  batches: readonly QueueBatch[],
  messageId: string,
  direction: 'up' | 'down',
  createBatchId: () => string,
): QueueBatch[] {
  for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
    const batch = batches[bIdx]!;
    const mIdx = batch.messages.findIndex((m) => m.id === messageId);
    if (mIdx === -1) continue;

    if (batch.messages.length >= 2) {
      const next = [...batches];
      const targetMsg = batch.messages[mIdx]!;

      if (direction === 'up') {
        if (mIdx > 0) {
          const msgs = [...batch.messages];
          [msgs[mIdx - 1], msgs[mIdx]] = [msgs[mIdx]!, msgs[mIdx - 1]!];
          next[bIdx] = { id: batch.id, messages: msgs };
          return next;
        }
        next[bIdx] = { id: batch.id, messages: batch.messages.slice(1) };
        next.splice(bIdx, 0, { id: createBatchId(), messages: [targetMsg] });
        return next;
      }

      if (mIdx < batch.messages.length - 1) {
        const msgs = [...batch.messages];
        [msgs[mIdx], msgs[mIdx + 1]] = [msgs[mIdx + 1]!, msgs[mIdx]!];
        next[bIdx] = { id: batch.id, messages: msgs };
        return next;
      }
      next[bIdx] = { id: batch.id, messages: batch.messages.slice(0, -1) };
      next.splice(bIdx + 1, 0, { id: createBatchId(), messages: [targetMsg] });
      return next;
    }

    const swapIdx = direction === 'up' ? bIdx - 1 : bIdx + 1;
    if (swapIdx < 0 || swapIdx >= batches.length) {
      return [...batches];
    }
    const next = [...batches];
    [next[bIdx], next[swapIdx]] = [next[swapIdx]!, next[bIdx]!];
    return next;
  }

  return [...batches];
}

export function resolveStandaloneVisualGapIndex(params: {
  readonly batchIndex: number;
  readonly sourceBatchIndex: number;
  readonly sourceWasGrouped: boolean;
}): number | null {
  const { batchIndex, sourceBatchIndex, sourceWasGrouped } = params;
  if (sourceWasGrouped) return batchIndex;
  if (batchIndex === sourceBatchIndex) return null;
  return batchIndex < sourceBatchIndex ? batchIndex : batchIndex + 1;
}

export function resolveGroupVisualRowSlot(params: {
  readonly insertIndex: number;
  readonly sourceMessageIndex: number | null;
}): number | null {
  const { insertIndex, sourceMessageIndex } = params;
  if (sourceMessageIndex === null) return insertIndex;
  if (insertIndex === sourceMessageIndex) return null;
  return insertIndex < sourceMessageIndex ? insertIndex : insertIndex + 1;
}

export function areQueueBatchesEqual(a: readonly QueueBatch[], b: readonly QueueBatch[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ba = a[i]!;
    const bb = b[i]!;
    if (ba.messages.length !== bb.messages.length) return false;
    for (let j = 0; j < ba.messages.length; j += 1) {
      if (ba.messages[j]!.id !== bb.messages[j]!.id) return false;
    }
  }
  return true;
}
