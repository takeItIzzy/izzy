import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  formatMentionsAsPlainText,
  resolveEffectiveMessageOrigin,
  type MessageOrigin,
  type QueuedMessage,
} from '@izzy/shared';
import { ArrowUp, GripVertical, Highlighter, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import styles from './QueueMessageRow.module.css';

interface QueueMessageRowProps {
  readonly message: QueuedMessage;
  readonly isOverlay?: boolean;
  readonly isDraggingAny?: boolean;
  readonly isDraggedSource?: boolean;
  readonly isFirstInBatch?: boolean;
  readonly isLastInBatch?: boolean;
  readonly originLabel?: string;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenOrigin?: (origin: MessageOrigin) => void;
  readonly onStartDrag?: (e: ReactPointerEvent<HTMLButtonElement>, messageId: string) => void;
  readonly onKeyboardStep?: (messageId: string, direction: 'up' | 'down') => void;
  readonly onEdit?: (message: QueuedMessage) => void;
  readonly onSendNow?: (messageId: string) => void;
  readonly onRemove?: (messageId: string) => void;
}

export function QueueMessageRow({
  message,
  isOverlay = false,
  isDraggingAny = false,
  isDraggedSource = false,
  isFirstInBatch = true,
  isLastInBatch = true,
  originLabel,
  onOpenOriginSession,
  onOpenOrigin,
  onStartDrag,
  onKeyboardStep,
  onEdit,
  onSendNow,
  onRemove,
}: QueueMessageRowProps) {
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const annotationCount = message.annotations?.length ?? 0;
  const formattedText = formatMentionsAsPlainText(message.text, (ref) =>
    ref.kind === 'task' ? (tasksById[ref.id]?.title ?? '已删除任务') : undefined,
  );
  const previewText = formattedText.trim() || (annotationCount > 0 ? '（仅批注）' : '（仅附件）');
  const effectiveOrigin = resolveEffectiveMessageOrigin(
    { origin: message.origin, originSessionId: message.originSessionId },
    (id) => (id === message.originSessionId ? originLabel : undefined),
  );

  return (
    <div
      data-queue-item-id={isOverlay ? undefined : message.id}
      data-queue-first-in-batch={isFirstInBatch ? '' : undefined}
      data-queue-last-in-batch={isLastInBatch ? '' : undefined}
      className={cn(
        styles.row,
        'relative flex min-h-9 items-center gap-1.5 py-1 pr-3 pl-2',
        isOverlay && 'cursor-grabbing',
        isDraggedSource && 'opacity-35',
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label="拖拽排序或成组"
        title="拖拽排序或成组 (Alt+↑/↓ 调整)"
        onPointerDown={(e) => onStartDrag?.(e, message.id)}
        onKeyDown={(e) => {
          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            onKeyboardStep?.(message.id, e.key === 'ArrowUp' ? 'up' : 'down');
          }
        }}
        className={cn(
          'size-6 shrink-0 touch-none select-none rounded-md text-muted-foreground hover:text-foreground',
          isOverlay ? 'cursor-grabbing' : 'cursor-grab active:cursor-grabbing',
        )}
      >
        <GripVertical className="size-3.5" />
      </Button>

      {effectiveOrigin ? (
        <MessageOriginCapsule
          origin={effectiveOrigin}
          onClick={
            !isOverlay &&
            (onOpenOrigin || (effectiveOrigin.kind === 'session_message' && onOpenOriginSession))
              ? () => {
                  if (onOpenOrigin) {
                    onOpenOrigin(effectiveOrigin);
                  } else if (effectiveOrigin.kind === 'session_message') {
                    onOpenOriginSession?.(effectiveOrigin.sourceSessionId);
                  }
                }
              : undefined
          }
          className="h-5 shrink-0 px-1.5"
        />
      ) : null}

      <div data-queue-content="" className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="min-w-0 truncate text-[12.5px] leading-snug text-foreground">
          {previewText}
        </span>

        {annotationCount > 0 ? (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-warning-soft px-1.5 py-0.5 font-mono text-[10.5px] text-warning-foreground"
            title={`${annotationCount} 条批注`}
          >
            <Highlighter className="size-3 text-warning" />
            {annotationCount}
          </span>
        ) : null}

        {message.attachments.length > 0 ? (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-secondary-foreground"
            title={`${message.attachments.length} 个附件`}
          >
            <Paperclip className="size-3" />
            {message.attachments.length}
          </span>
        ) : null}
      </div>

      {!isOverlay && !isDraggingAny ? (
        <div data-queue-actions="" className={styles.actionGroup}>
          <span aria-hidden="true" className={styles.actionBackdropSoft} />
          <span aria-hidden="true" className={styles.actionBackdrop} />
          <div className={styles.actionButtons}>
            <span className={styles.actionItem}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title="编辑"
                aria-label="编辑排队消息"
                onClick={() => onEdit?.(message)}
                className="size-6 rounded-md text-secondary-foreground hover:text-foreground"
              >
                <Pencil className="size-3" />
              </Button>
            </span>
            <span className={styles.actionItem}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title="立即发送"
                aria-label="立即发送"
                onClick={() => onSendNow?.(message.id)}
                className="size-6 rounded-md text-secondary-foreground hover:text-primary"
              >
                <ArrowUp className="size-3" />
              </Button>
            </span>
            <span className={styles.actionItem}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title="删除"
                aria-label="删除排队消息"
                onClick={() => onRemove?.(message.id)}
                className="size-6 rounded-md text-secondary-foreground hover:text-destructive"
              >
                <Trash2 className="size-3" />
              </Button>
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
