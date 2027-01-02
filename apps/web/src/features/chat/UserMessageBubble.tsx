import { useCallback } from 'react';
import {
  resolveEffectiveMessageOrigin,
  type FileAttachment,
  type MessageOrigin,
  type QuoteReference,
  type Session,
  type TurnAnnotationRef,
  type TurnUserMessage,
  type WebAnnotationGroupRef,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { CopyIconButton } from '@/components/patterns/CopyIconButton';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { QuoteReferenceCard } from '@/components/patterns/QuoteReferenceCard';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
} from '@/lib/mediaDelivery';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WebAnnotationBubbleList } from '@/features/web-annotations/WebAnnotationBubbleList';
import { ChatAttachmentCard } from './ChatAttachmentCard';
import { CollapsibleUserText } from './CollapsibleUserText';
import { extractUserMessagesCopyText, type JumpToAnchorTarget } from './messageTurnUtils';

function AttachmentStrip({
  attachments,
  onPreview,
}: {
  readonly attachments: readonly FileAttachment[];
  readonly onPreview: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}) {
  if (attachments.length === 0) return null;
  const remoteMedia = isRemoteMediaMode();
  const detailImageWidth = getCurrentDetailImageWidth();
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {attachments.map((att) => {
        const resolvedUrl = att.assetUrl ? daemonClient.resolveAssetUrl(att.assetUrl) : undefined;
        const thumbUrl =
          att.kind === 'image' && att.assetUrl
            ? daemonClient.resolveAssetUrl(att.assetUrl, { thumbWidth: 240, format: 'webp' })
            : undefined;
        const detailImage =
          att.kind === 'image' && att.assetUrl
            ? resolveRemoteDetailImageUrl(
                att.assetUrl,
                (path, opts) => daemonClient.resolveAssetUrl(path, opts),
                {
                  isRemote: remoteMedia,
                  width: detailImageWidth,
                  mimeType: att.mimeType,
                },
              )
            : undefined;
        return (
          <ChatAttachmentCard
            key={att.id}
            kind={att.kind}
            name={att.name}
            sizeBytes={att.sizeBytes}
            previewUrl={thumbUrl}
            title={att.localPath}
            onPreview={
              att.kind === 'image' && resolvedUrl
                ? (sourceEl) => {
                    const img = sourceEl instanceof HTMLImageElement ? sourceEl : null;
                    onPreview(
                      {
                        title: att.name,
                        url: resolvedUrl,
                        ...(detailImage?.previewUrl ? { previewUrl: detailImage.previewUrl } : {}),
                        ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
                        naturalWidth: img?.naturalWidth || undefined,
                        naturalHeight: img?.naturalHeight || undefined,
                      },
                      sourceEl,
                    );
                  }
                : undefined
            }
          />
        );
      })}
    </div>
  );
}

export interface UserMessageBubbleProps {
  readonly messages: readonly TurnUserMessage[];
  readonly fallbackOriginSessionId?: string;
  readonly fallbackOrigin?: MessageOrigin;
  readonly fallbackAnnotations?: readonly TurnAnnotationRef[];
  readonly fallbackWebAnnotations?: readonly WebAnnotationGroupRef[];
  readonly fallbackQuotes?: readonly QuoteReference[];
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly compact?: boolean;
  readonly onPreviewAttachment: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onJumpToAnchor?: (target: JumpToAnchorTarget) => void;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenOrigin?: (origin: MessageOrigin) => void;
}

/**
 * Right-aligned user message bubble with height-based collapse and hover copy button.
 */
export function UserMessageBubble({
  messages,
  fallbackOriginSessionId,
  fallbackOrigin,
  fallbackAnnotations,
  fallbackWebAnnotations,
  fallbackQuotes,
  sessionsById,
  compact = false,
  onPreviewAttachment,
  onJumpToAnchor,
  onOpenOriginSession,
  onOpenOrigin,
}: UserMessageBubbleProps) {
  const hasCopyText = messages.some((msg) => msg.text.trim().length > 0);
  const getCopyText = useCallback(() => {
    const { tasksById } = useWorkbenchStore.getState();
    return extractUserMessagesCopyText(messages, (ref) =>
      ref.kind === 'task' ? (tasksById[ref.id]?.title ?? '已删除任务') : undefined,
    );
  }, [messages]);

  const firstMsg = messages[0];
  const topOrigin = firstMsg
    ? resolveEffectiveMessageOrigin(
        {
          origin: firstMsg.origin ?? fallbackOrigin,
          originSessionId: firstMsg.originSessionId ?? fallbackOriginSessionId,
        },
        (id) => sessionsById[id]?.title,
      )
    : null;

  const triggerOriginClick = (origin: MessageOrigin) => {
    if (onOpenOrigin) {
      onOpenOrigin(origin);
      return;
    }
    if (origin.kind === 'session_message') {
      onOpenOriginSession?.(origin.sourceSessionId);
    }
  };

  return (
    <div className="flex justify-end">
      <div
        className={cn(
          'group/user-msg flex min-w-0 flex-col items-end',
          compact ? 'max-w-[92%]' : 'max-w-[82%]',
        )}
      >
        {topOrigin ? (
          <div className="mb-1.5 flex w-full justify-end">
            <MessageOriginCapsule
              origin={topOrigin}
              onClick={
                onOpenOrigin || (topOrigin.kind === 'session_message' && onOpenOriginSession)
                  ? () => triggerOriginClick(topOrigin)
                  : undefined
              }
            />
          </div>
        ) : null}

        <div className="w-full overflow-hidden rounded-2xl border border-border bg-card text-[13.5px] leading-relaxed text-foreground shadow-card">
          {messages.map((msg, idx) => {
            const msgAnnotations = msg.annotations ?? (idx === 0 ? fallbackAnnotations : undefined);
            const msgWebAnnotations =
              msg.webAnnotations ?? (idx === 0 ? fallbackWebAnnotations : undefined);
            const msgQuotes = msg.quotes ?? (idx === 0 ? fallbackQuotes : undefined);
            const inlineShotIds = new Set(
              (msgWebAnnotations ?? [])
                .map((g) => g.screenshotAttachmentId)
                .filter((id): id is string => Boolean(id)),
            );
            const remainingAttachments =
              inlineShotIds.size > 0
                ? msg.attachments.filter((att) => !inlineShotIds.has(att.id))
                : msg.attachments;
            const segmentOrigin =
              idx > 0
                ? resolveEffectiveMessageOrigin(
                    { origin: msg.origin, originSessionId: msg.originSessionId },
                    (id) => sessionsById[id]?.title,
                  )
                : null;
            const hasCards = Boolean(
              (msgAnnotations && msgAnnotations.length > 0) ||
              (msgWebAnnotations && msgWebAnnotations.length > 0) ||
              (msgQuotes && msgQuotes.length > 0),
            );

            return (
              <div
                key={idx}
                className={cn(
                  'flex flex-col gap-2',
                  hasCards ? 'p-2' : 'px-4 py-2.5',
                  idx > 0 && 'border-t border-border',
                )}
              >
                {segmentOrigin ? (
                  <div className={cn('flex items-center', hasCards && 'px-1')}>
                    <MessageOriginCapsule
                      origin={segmentOrigin}
                      onClick={
                        onOpenOrigin ||
                        (segmentOrigin.kind === 'session_message' && onOpenOriginSession)
                          ? () => triggerOriginClick(segmentOrigin)
                          : undefined
                      }
                    />
                  </div>
                ) : null}

                {msgAnnotations && msgAnnotations.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {msgAnnotations.map((ann) => (
                      <QuoteReferenceCard
                        key={ann.annotationId}
                        tone="annotation"
                        quote={ann.quote}
                        comment={ann.comment}
                        onJump={
                          onJumpToAnchor
                            ? () =>
                                onJumpToAnchor({
                                  turnId: ann.turnId,
                                  itemId: ann.itemId,
                                  annotationId: ann.annotationId,
                                  quote: ann.quote,
                                })
                            : undefined
                        }
                      />
                    ))}
                  </div>
                ) : null}

                {msgQuotes && msgQuotes.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    {msgQuotes.map((q) => (
                      <QuoteReferenceCard
                        key={q.id}
                        tone="quote"
                        collapsible
                        quote={q.quote}
                        comment={q.annotationComment}
                        onJump={
                          onJumpToAnchor
                            ? () =>
                                onJumpToAnchor({
                                  turnId: q.turnId,
                                  itemId: q.itemId,
                                  annotationId: q.annotationId,
                                  quote: q.quote,
                                })
                            : undefined
                        }
                      />
                    ))}
                  </div>
                ) : null}

                {msgWebAnnotations && msgWebAnnotations.length > 0 ? (
                  <WebAnnotationBubbleList
                    groups={msgWebAnnotations}
                    attachments={msg.attachments}
                    onPreviewAttachment={onPreviewAttachment}
                  />
                ) : null}

                {msg.text ? (
                  <CollapsibleUserText text={msg.text} className={cn(hasCards && 'px-2 pb-0.5')} />
                ) : null}
                {remainingAttachments.length > 0 ? (
                  <div className={cn(hasCards && 'px-2 pb-0.5')}>
                    <AttachmentStrip
                      attachments={remainingAttachments}
                      onPreview={onPreviewAttachment}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {hasCopyText ? (
          <div
            data-user-message-actions="true"
            className="flex h-7 items-center justify-end pt-1 opacity-100 motion-safe:transition-opacity motion-safe:duration-[var(--ds-duration-fast)] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/user-msg:opacity-100 [@media(hover:hover)]:group-has-[:focus-visible]/user-msg:opacity-100 [@media(hover:hover)]:has-[[data-copied]]:opacity-100 [@media(hover:hover)]:has-[[data-failed]]:opacity-100"
          >
            <CopyIconButton getText={getCopyText} ariaLabel="复制用户消息" title="复制" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
