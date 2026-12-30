import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MessageOrigin, QueueBatch, QueuedMessage } from '@izzy/shared';
import { PauseCircle, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { QueueMessageRow } from './QueueMessageRow';
import {
  applyQueueDrop,
  areQueueBatchesEqual,
  moveQueueMessageByStep,
  resolveGroupVisualRowSlot,
  resolveStandaloneVisualGapIndex,
} from './queueDnDMath';
import { createClientQueueBatchId, useQueueDragController } from './useQueueDragController';

interface ComposerQueueTrayProps {
  readonly batches: readonly QueueBatch[];
  readonly paused: boolean;
  readonly resolveOriginLabel?: (originSessionId: string) => string | undefined;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenOrigin?: (origin: MessageOrigin) => void;
  readonly onReplaceQueue: (nextBatches: readonly QueueBatch[]) => void;
  readonly onEditMessage: (message: QueuedMessage) => void;
  readonly onDirectSendMessage: (messageId: string) => void;
  readonly onRemoveMessage: (messageId: string) => void;
  readonly onResumeQueue: () => void;
}

function StandaloneDropLine({ position }: { readonly position: 'top' | 'bottom' }) {
  return (
    <div
      aria-hidden="true"
      data-queue-drop-indicator="standalone"
      className={cn(
        'pointer-events-none absolute inset-x-1 z-20 flex h-1.5 items-center',
        position === 'top' ? '-top-1.5' : '-bottom-1.5',
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span className="h-[2px] flex-1 rounded-full bg-primary" />
    </div>
  );
}

function InnerDropBar({
  position,
  indicator,
}: {
  readonly position: 'top' | 'divider' | 'bottom';
  readonly indicator: string;
}) {
  return (
    <div
      aria-hidden="true"
      data-queue-drop-indicator={indicator}
      className={cn(
        'pointer-events-none absolute inset-x-3 z-10 h-[2px] rounded-full bg-primary',
        position === 'top' ? 'top-0.5' : position === 'bottom' ? 'bottom-0.5' : '-top-[1px]',
      )}
    />
  );
}

export function ComposerQueueTray({
  batches,
  paused,
  resolveOriginLabel,
  onOpenOriginSession,
  onOpenOrigin,
  onReplaceQueue,
  onEditMessage,
  onDirectSendMessage,
  onRemoveMessage,
  onResumeQueue,
}: ComposerQueueTrayProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [announcement, setAnnouncement] = useState('');
  const { activeDrag, startDrag } = useQueueDragController({
    listRef,
    batches,
    onReplaceQueue,
    onAnnounce: setAnnouncement,
  });

  if (batches.length === 0) return null;

  const totalMessages = batches.reduce((sum, b) => sum + b.messages.length, 0);

  const handleKeyboardStep = (messageId: string, direction: 'up' | 'down') => {
    const nextBatches = moveQueueMessageByStep(
      batches,
      messageId,
      direction,
      createClientQueueBatchId,
    );
    if (!areQueueBatchesEqual(batches, nextBatches)) {
      onReplaceQueue(nextBatches);
      setAnnouncement(direction === 'up' ? '已上移排队消息' : '已下移排队消息');
    }
  };

  const effectiveIntent =
    activeDrag &&
    !areQueueBatchesEqual(
      batches,
      applyQueueDrop(
        activeDrag.remainingBatches,
        activeDrag.draggedMessage,
        activeDrag.intent,
        () => '__preview__',
      ),
    )
      ? activeDrag.intent
      : null;

  const standaloneVisualGapIndex =
    activeDrag && effectiveIntent?.kind === 'standalone'
      ? resolveStandaloneVisualGapIndex({
          batchIndex: effectiveIntent.batchIndex,
          sourceBatchIndex: activeDrag.sourceBatchIndex,
          sourceWasGrouped: activeDrag.sourceWasGrouped,
        })
      : null;

  const renderBatchCard = (batch: QueueBatch) => {
    const isMergeTarget =
      effectiveIntent?.kind === 'merge_into_standalone' &&
      effectiveIntent.targetBatchId === batch.id;
    const isGroupInsertTarget =
      effectiveIntent?.kind === 'insert_into_group' && effectiveIntent.targetBatchId === batch.id;
    const groupVisualRowSlot =
      isGroupInsertTarget && activeDrag && effectiveIntent?.kind === 'insert_into_group'
        ? resolveGroupVisualRowSlot({
            insertIndex: effectiveIntent.insertIndex,
            sourceMessageIndex:
              batch.id === activeDrag.sourceBatchId ? activeDrag.sourceMessageIndex : null,
          })
        : null;
    const isGrouped = batch.messages.length >= 2;

    return (
      <div
        data-queue-batch-id={batch.id}
        className={cn(
          'relative overflow-hidden rounded-xl border transition-colors',
          isMergeTarget
            ? 'border-primary bg-primary-soft/35 shadow-card ring-1 ring-primary/45'
            : isGroupInsertTarget
              ? 'border-primary bg-primary-soft/20 shadow-card ring-1 ring-primary/40'
              : isGrouped
                ? 'border-border-strong bg-card shadow-card'
                : 'border-border bg-card shadow-xs',
        )}
      >
        {isMergeTarget && effectiveIntent?.kind === 'merge_into_standalone' ? (
          <InnerDropBar
            position={effectiveIntent.position === 'before' ? 'top' : 'bottom'}
            indicator={`merge-${effectiveIntent.position}`}
          />
        ) : null}

        {batch.messages.map((msg, msgIdx) => (
          <div key={msg.id} className={cn('relative', msgIdx > 0 && 'border-t border-border')}>
            {groupVisualRowSlot === msgIdx ? (
              <InnerDropBar position={msgIdx === 0 ? 'top' : 'divider'} indicator="group-insert" />
            ) : null}
            <QueueMessageRow
              message={msg}
              isDraggingAny={Boolean(activeDrag)}
              isDraggedSource={activeDrag?.draggedMessage.id === msg.id}
              isFirstInBatch={msgIdx === 0}
              isLastInBatch={msgIdx === batch.messages.length - 1}
              originLabel={
                msg.originSessionId ? resolveOriginLabel?.(msg.originSessionId) : undefined
              }
              onOpenOriginSession={onOpenOriginSession}
              onOpenOrigin={onOpenOrigin}
              onStartDrag={startDrag}
              onKeyboardStep={handleKeyboardStep}
              onEdit={onEditMessage}
              onSendNow={onDirectSendMessage}
              onRemove={onRemoveMessage}
            />
            {msgIdx === batch.messages.length - 1 &&
            groupVisualRowSlot === batch.messages.length ? (
              <InnerDropBar position="bottom" indicator="group-insert" />
            ) : null}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="mb-1 flex flex-col gap-1.5" aria-label="排队消息列表">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {paused ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/35 bg-warning-soft px-3 py-1.5 text-[12px] text-warning-foreground">
          <div className="flex items-center gap-1.5">
            <PauseCircle className="size-3.5 shrink-0 text-warning" />
            <span>队列已暂停（{totalMessages} 条待发送）</span>
          </div>
          <Button
            type="button"
            variant="soft"
            size="xs"
            onClick={onResumeQueue}
            className="h-6 gap-1 rounded-lg border border-primary/35 px-2.5 text-[11.5px]"
          >
            <Play className="size-3 fill-current" />
            继续发送
          </Button>
        </div>
      ) : null}

      <div
        ref={listRef}
        className="flex max-h-[240px] flex-col gap-1.5 overflow-y-auto px-0.5 py-1.5"
      >
        {batches.map((batch, idx) => (
          <div key={batch.id} className="relative">
            {standaloneVisualGapIndex === idx ? <StandaloneDropLine position="top" /> : null}
            {renderBatchCard(batch)}
            {idx === batches.length - 1 && standaloneVisualGapIndex === batches.length ? (
              <StandaloneDropLine position="bottom" />
            ) : null}
          </div>
        ))}
      </div>

      {activeDrag && typeof document !== 'undefined'
        ? createPortal(
            <div
              style={{
                position: 'fixed',
                left: activeDrag.overlayLeft,
                top: activeDrag.overlayTop + (activeDrag.currentClientY - activeDrag.startClientY),
                width: activeDrag.overlayWidth,
                zIndex: 60,
              }}
              className="pointer-events-none overflow-hidden rounded-xl border border-primary/60 bg-card/80 shadow-lg ring-1 ring-primary/25 backdrop-blur-xs"
            >
              <QueueMessageRow
                message={activeDrag.draggedMessage}
                isOverlay
                originLabel={
                  activeDrag.draggedMessage.originSessionId
                    ? resolveOriginLabel?.(activeDrag.draggedMessage.originSessionId)
                    : undefined
                }
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
