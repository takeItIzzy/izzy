import type { QueueBatch, QueuedMessage } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  applyQueueDrop,
  areQueueBatchesEqual,
  extractDraggedMessage,
  moveQueueMessageByStep,
  resolveGroupVisualRowSlot,
  resolveQueueDropIntent,
  resolveStandaloneVisualGapIndex,
  type MeasuredBatchSnapshot,
} from '../queueDnDMath';

function msg(id: string): QueuedMessage {
  return { id, text: `msg-${id}`, attachments: [], createdAt: 100 };
}

function makeIdGenerator() {
  let seq = 1;
  return () => `qb_new_${seq++}`;
}

function collectMessageIds(batches: readonly QueueBatch[]): string[] {
  return batches.flatMap((b) => b.messages.map((m) => m.id));
}

describe('queueDnDMath', () => {
  it('starts standalone drag without jump and reorders across standalone cards', () => {
    const batches: QueueBatch[] = [
      { id: 'qb_1', messages: [msg('m1')] },
      { id: 'qb_2', messages: [msg('m2')] },
      { id: 'qb_3', messages: [msg('m3')] },
    ];

    const extracted = extractDraggedMessage(batches, 'm3');
    expect(extracted).not.toBeNull();
    expect(extracted!.sourceWasGrouped).toBe(false);
    expect(extracted!.sourceBatchIndex).toBe(2);
    expect(extracted!.sourceMessageIndex).toBe(0);
    expect(extracted!.initialIntent).toEqual({ kind: 'standalone', batchIndex: 2 });
    expect(extracted!.remainingBatches.map((b) => b.id)).toEqual(['qb_1', 'qb_2']);

    const snapshots: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_1',
        top: 0,
        bottom: 40,
        height: 40,
        items: [{ id: 'm1', top: 0, bottom: 40, height: 40 }],
      },
      {
        id: 'qb_2',
        top: 48,
        bottom: 88,
        height: 40,
        items: [{ id: 'm2', top: 48, bottom: 88, height: 40 }],
      },
    ];

    // Dragging near top edge above qb_1 reorders to index 0
    const intentTop = resolveQueueDropIntent({
      pointerY: 4,
      remainingBatches: extracted!.remainingBatches,
      batchSnapshots: snapshots,
      sourceBatchId: extracted!.sourceBatchId,
      sourceWasGrouped: extracted!.sourceWasGrouped,
    });
    expect(intentTop).toEqual({ kind: 'standalone', batchIndex: 0 });

    const droppedTop = applyQueueDrop(
      extracted!.remainingBatches,
      extracted!.draggedMessage,
      intentTop,
      makeIdGenerator(),
    );
    expect(collectMessageIds(droppedTop)).toEqual(['m3', 'm1', 'm2']);
    expect(droppedTop.every((b) => b.messages.length >= 1)).toBe(true);
  });

  it('merges hovered standalone message before or after based on vertical hover position with 4px hysteresis', () => {
    const batches: QueueBatch[] = [
      { id: 'qb_1', messages: [msg('m1')] },
      { id: 'qb_2', messages: [msg('m2')] },
    ];
    const extracted = extractDraggedMessage(batches, 'm2')!;
    const snapshots: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_1',
        top: 0,
        bottom: 50,
        height: 50,
        items: [{ id: 'm1', top: 0, bottom: 50, height: 50 }],
      },
    ];

    // Hovering upper half -> dragged becomes 1st, hovered stays 2nd
    const beforeIntent = resolveQueueDropIntent({
      pointerY: 20,
      remainingBatches: extracted.remainingBatches,
      batchSnapshots: snapshots,
      sourceBatchId: extracted.sourceBatchId,
      sourceWasGrouped: extracted.sourceWasGrouped,
    });
    expect(beforeIntent).toEqual({
      kind: 'merge_into_standalone',
      targetBatchId: 'qb_1',
      position: 'before',
    });

    // Moving +2px past midpoint (25 + 2 = 27) stays 'before' due to ±4px hysteresis
    const stickyBefore = resolveQueueDropIntent({
      pointerY: 27,
      remainingBatches: extracted.remainingBatches,
      batchSnapshots: snapshots,
      sourceBatchId: extracted.sourceBatchId,
      sourceWasGrouped: extracted.sourceWasGrouped,
      prevIntent: beforeIntent,
    });
    expect(stickyBefore).toEqual(beforeIntent);

    // Moving +5px past midpoint switches to 'after' -> hovered 1st, dragged 2nd
    const afterIntent = resolveQueueDropIntent({
      pointerY: 30,
      remainingBatches: extracted.remainingBatches,
      batchSnapshots: snapshots,
      sourceBatchId: extracted.sourceBatchId,
      sourceWasGrouped: extracted.sourceWasGrouped,
      prevIntent: beforeIntent,
    });
    expect(afterIntent).toEqual({
      kind: 'merge_into_standalone',
      targetBatchId: 'qb_1',
      position: 'after',
    });

    const mergedAfter = applyQueueDrop(
      extracted.remainingBatches,
      extracted.draggedMessage,
      afterIntent,
      makeIdGenerator(),
    );
    expect(mergedAfter).toHaveLength(1);
    expect(mergedAfter[0]!.id).toBe('qb_1');
    expect(mergedAfter[0]!.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('supports reordering inside a group, pulling out of a 2-item group, and inserting externally', () => {
    const batches: QueueBatch[] = [
      { id: 'qb_grp', messages: [msg('m1'), msg('m2'), msg('m3')] },
      { id: 'qb_single', messages: [msg('m4')] },
    ];

    // 1. In-group drag m3 up to index 0
    const extracted = extractDraggedMessage(batches, 'm3')!;
    expect(extracted.sourceWasGrouped).toBe(true);
    expect(extracted.sourceBatchIndex).toBe(0);
    expect(extracted.sourceMessageIndex).toBe(2);
    expect(extracted.initialIntent).toEqual({
      kind: 'insert_into_group',
      targetBatchId: 'qb_grp',
      insertIndex: 2,
    });

    const snapshots: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_grp',
        top: 0,
        bottom: 120,
        height: 120,
        items: [
          { id: 'm1', top: 0, bottom: 40, height: 40 },
          { id: 'm2', top: 40, bottom: 80, height: 40 },
        ],
      },
      {
        id: 'qb_single',
        top: 128,
        bottom: 168,
        height: 40,
        items: [{ id: 'm4', top: 128, bottom: 168, height: 40 }],
      },
    ];

    const moveToTop = resolveQueueDropIntent({
      pointerY: 10,
      remainingBatches: extracted.remainingBatches,
      batchSnapshots: snapshots,
      sourceBatchId: extracted.sourceBatchId,
      sourceWasGrouped: extracted.sourceWasGrouped,
      prevIntent: extracted.initialIntent,
    });
    expect(moveToTop).toEqual({
      kind: 'insert_into_group',
      targetBatchId: 'qb_grp',
      insertIndex: 0,
    });

    const reorderedGroup = applyQueueDrop(
      extracted.remainingBatches,
      extracted.draggedMessage,
      moveToTop,
      makeIdGenerator(),
    );
    expect(reorderedGroup[0]!.messages.map((m) => m.id)).toEqual(['m3', 'm1', 'm2']);

    // 2. Pull m2 out of a 2-item group above qb_grp
    const twoItemGroup: QueueBatch[] = [
      { id: 'qb_grp', messages: [msg('m1'), msg('m2')] },
      { id: 'qb_single', messages: [msg('m4')] },
    ];
    const exTwo = extractDraggedMessage(twoItemGroup, 'm2')!;
    const twoSnaps: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_grp',
        top: 20,
        bottom: 100,
        height: 80,
        items: [{ id: 'm1', top: 20, bottom: 60, height: 40 }],
      },
      {
        id: 'qb_single',
        top: 108,
        bottom: 148,
        height: 40,
        items: [{ id: 'm4', top: 108, bottom: 148, height: 40 }],
      },
    ];

    const pullOutAbove = resolveQueueDropIntent({
      pointerY: 10,
      remainingBatches: exTwo.remainingBatches,
      batchSnapshots: twoSnaps,
      sourceBatchId: exTwo.sourceBatchId,
      sourceWasGrouped: exTwo.sourceWasGrouped,
      prevIntent: exTwo.initialIntent,
    });
    expect(pullOutAbove).toEqual({ kind: 'standalone', batchIndex: 0 });
    const afterPullOut = applyQueueDrop(
      exTwo.remainingBatches,
      exTwo.draggedMessage,
      pullOutAbove,
      makeIdGenerator(),
    );
    expect(afterPullOut).toHaveLength(3);
    expect(collectMessageIds(afterPullOut)).toEqual(['m2', 'm1', 'm4']);
    expect(afterPullOut.every((b) => b.messages.length >= 1)).toBe(true);

    // 3. External standalone m4 dragged into existing 2-item group between m1 and m2
    const exExternal = extractDraggedMessage(twoItemGroup, 'm4')!;
    const fullGroupSnaps: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_grp',
        top: 0,
        bottom: 80,
        height: 80,
        items: [
          { id: 'm1', top: 0, bottom: 40, height: 40 },
          { id: 'm2', top: 40, bottom: 80, height: 40 },
        ],
      },
    ];
    const intoMiddle = resolveQueueDropIntent({
      pointerY: 40,
      remainingBatches: exExternal.remainingBatches,
      batchSnapshots: fullGroupSnaps,
      sourceBatchId: exExternal.sourceBatchId,
      sourceWasGrouped: exExternal.sourceWasGrouped,
    });
    expect(intoMiddle).toEqual({
      kind: 'insert_into_group',
      targetBatchId: 'qb_grp',
      insertIndex: 1,
    });
    const inserted = applyQueueDrop(
      exExternal.remainingBatches,
      exExternal.draggedMessage,
      intoMiddle,
      makeIdGenerator(),
    );
    expect(inserted).toHaveLength(1);
    expect(inserted[0]!.messages.map((m) => m.id)).toEqual(['m1', 'm4', 'm2']);
  });

  it('reorders and pops out of group boundaries with keyboard step helper and checks structural equality', () => {
    const gen = makeIdGenerator();
    const initial: QueueBatch[] = [
      { id: 'qb_1', messages: [msg('m1')] },
      { id: 'qb_grp', messages: [msg('m2'), msg('m3')] },
    ];

    const stepUpInside = moveQueueMessageByStep(initial, 'm3', 'up', gen);
    expect(stepUpInside[1]!.messages.map((m) => m.id)).toEqual(['m3', 'm2']);
    expect(areQueueBatchesEqual(initial, stepUpInside)).toBe(false);

    const stepPopOutTop = moveQueueMessageByStep(stepUpInside, 'm3', 'up', gen);
    expect(stepPopOutTop).toHaveLength(3);
    expect(collectMessageIds(stepPopOutTop)).toEqual(['m1', 'm3', 'm2']);

    const swapStandalone = moveQueueMessageByStep(stepPopOutTop, 'm3', 'up', gen);
    expect(collectMessageIds(swapStandalone)).toEqual(['m3', 'm1', 'm2']);
    expect(areQueueBatchesEqual(swapStandalone, swapStandalone)).toBe(true);
  });

  it('keeps a generous sticky merge zone on 38px single-line cards and symmetric origin-group hysteresis', () => {
    const batches: QueueBatch[] = [
      { id: 'qb_1', messages: [msg('m1')] },
      { id: 'qb_2', messages: [msg('m2')] },
    ];
    const ex = extractDraggedMessage(batches, 'm2')!;
    const singleSnaps: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_1',
        top: 0,
        bottom: 38,
        height: 38,
        items: [{ id: 'm1', top: 0, bottom: 38, height: 38 }],
      },
    ];
    const resolveSingle = (
      pointerY: number,
      prevIntent?: Parameters<typeof resolveQueueDropIntent>[0]['prevIntent'],
    ) =>
      resolveQueueDropIntent({
        pointerY,
        remainingBatches: ex.remainingBatches,
        batchSnapshots: singleSnaps,
        sourceBatchId: ex.sourceBatchId,
        sourceWasGrouped: ex.sourceWasGrouped,
        prevIntent,
      });

    // baseEdge = min(5, 38 * 0.14) = 5 -> entry merge zone is [5, 33]
    const enteredBefore = resolveSingle(6);
    const enteredAfter = resolveSingle(32);
    expect(enteredBefore).toEqual({
      kind: 'merge_into_standalone',
      targetBatchId: 'qb_1',
      position: 'before',
    });
    expect(enteredAfter).toEqual({
      kind: 'merge_into_standalone',
      targetBatchId: 'qb_1',
      position: 'after',
    });

    // Once merged, sticky edge = max(1, 5 - 4) = 1 -> stays merged through y = 1..37
    for (const stickyY of [35, 36, 37]) {
      expect(resolveSingle(stickyY, enteredAfter)).toEqual(enteredAfter);
    }
    expect(resolveSingle(1, enteredBefore)).toEqual(enteredBefore);

    // Exits past bottom edge and does not immediately re-enter within 5px entry edge
    const exited = resolveSingle(38, enteredAfter);
    expect(exited).toEqual({ kind: 'standalone', batchIndex: 1 });
    expect(resolveSingle(35, exited)).toEqual({ kind: 'standalone', batchIndex: 1 });

    // Origin group uses 4px hysteresis only while already inside
    const grouped: QueueBatch[] = [
      { id: 'qb_grp', messages: [msg('m1'), msg('m2')] },
      { id: 'qb_3', messages: [msg('m3')] },
    ];
    const exGroup = extractDraggedMessage(grouped, 'm2')!;
    const groupSnaps: MeasuredBatchSnapshot[] = [
      {
        id: 'qb_grp',
        top: 0,
        bottom: 76,
        height: 76,
        items: [{ id: 'm1', top: 0, bottom: 38, height: 38 }],
      },
      {
        id: 'qb_3',
        top: 82,
        bottom: 120,
        height: 38,
        items: [{ id: 'm3', top: 82, bottom: 120, height: 38 }],
      },
    ];
    const resolveGrp = (
      pointerY: number,
      prevIntent?: Parameters<typeof resolveQueueDropIntent>[0]['prevIntent'],
    ) =>
      resolveQueueDropIntent({
        pointerY,
        remainingBatches: exGroup.remainingBatches,
        batchSnapshots: groupSnaps,
        sourceBatchId: exGroup.sourceBatchId,
        sourceWasGrouped: exGroup.sourceWasGrouped,
        prevIntent,
      });

    expect(resolveGrp(80, exGroup.initialIntent)).toEqual({
      kind: 'insert_into_group',
      targetBatchId: 'qb_grp',
      insertIndex: 1,
    });
    const pulledOut = resolveGrp(81, exGroup.initialIntent);
    expect(pulledOut).toEqual({ kind: 'standalone', batchIndex: 1 });
    expect(resolveGrp(78, pulledOut)).toEqual({ kind: 'standalone', batchIndex: 1 });
    expect(resolveGrp(76, pulledOut)).toEqual({
      kind: 'insert_into_group',
      targetBatchId: 'qb_grp',
      insertIndex: 1,
    });
  });

  it('maps standalone gap indices and group row slots onto stationary DOM indices', () => {
    const gap = (batchIndex: number, sourceBatchIndex: number, sourceWasGrouped: boolean) =>
      resolveStandaloneVisualGapIndex({ batchIndex, sourceBatchIndex, sourceWasGrouped });
    const row = (insertIndex: number, sourceMessageIndex: number | null) =>
      resolveGroupVisualRowSlot({ insertIndex, sourceMessageIndex });

    // Standalone source at index 1 in [A, B, C]
    expect(gap(0, 1, false)).toBe(0);
    expect(gap(1, 1, false)).toBeNull();
    expect(gap(2, 1, false)).toBe(3);

    // Grouped source always maps directly onto standalone batch gaps
    expect(gap(0, 0, true)).toBe(0);
    expect(gap(2, 0, true)).toBe(2);

    // External group target maps directly; origin group skips source row 1 in [m1, m2, m3]
    expect(row(0, null)).toBe(0);
    expect(row(2, null)).toBe(2);
    expect(row(0, 1)).toBe(0);
    expect(row(1, 1)).toBeNull();
    expect(row(2, 1)).toBe(3);
  });
});
