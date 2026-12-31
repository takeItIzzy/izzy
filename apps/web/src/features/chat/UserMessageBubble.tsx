import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { ChevronDown, ChevronUp } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { CopyIconButton } from '@/components/patterns/CopyIconButton';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { MessageOriginCapsule } from '@/components/patterns/MessageOriginCapsule';
import { QuoteReferenceCard } from '@/components/patterns/QuoteReferenceCard';
import { Button } from '@/components/ui/button';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
} from '@/lib/mediaDelivery';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WebAnnotationBubbleList } from '@/features/web-annotations/WebAnnotationBubbleList';
import { ChatAttachmentCard } from './ChatAttachmentCard';
import { InlineMentionText } from './mention/InlineMentionText';
import {
  extractUserMessagesCopyText,
  USER_MESSAGE_COLLAPSE_MAX_HEIGHT,
  USER_MESSAGE_OVERFLOW_TOLERANCE,
  type JumpToAnchorTarget,
} from './messageTurnUtils';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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

function CollapsibleUserText({
  text,
  className,
}: {
  readonly text: string;
  readonly className?: string;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState<boolean | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const measure = () => {
      const next =
        el.scrollHeight > USER_MESSAGE_COLLAPSE_MAX_HEIGHT + USER_MESSAGE_OVERFLOW_TOLERANCE;
      setIsOverflowing((prev) => (prev === next ? prev : next));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  const shouldClamp = !expanded && (isOverflowing ?? true);
  const showFade = !expanded && isOverflowing === true;

  return (
    <div className={className}>
      <div
        ref={contentRef}
        data-user-text-body="true"
        data-collapsed={shouldClamp ? 'true' : 'false'}
        data-user-text-fade={showFade ? 'true' : undefined}
        className={cn(
          shouldClamp && 'max-h-[132px] overflow-hidden',
          showFade &&
            '[mask-image:linear-gradient(to_bottom,var(--foreground)_calc(100%-2.5rem),transparent)]',
        )}
      >
        <p className="break-words whitespace-pre-wrap">
          <InlineMentionText text={text} />
        </p>
      </div>
      {isOverflowing ? (
        <div className="flex justify-center pt-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="h-6 gap-1 rounded-lg px-2 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            <span>{expanded ? '收起' : '展开'}</span>
            {expanded ? (
              <ChevronUp className="size-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3" aria-hidden="true" />
            )}
          </Button>
        </div>
      ) : null}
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
          'group/user-msg flex flex-col items-end',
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
