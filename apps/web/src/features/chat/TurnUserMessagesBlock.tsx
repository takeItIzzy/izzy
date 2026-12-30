import type {
  MessageOrigin,
  QuoteReference,
  Session,
  TurnAnnotationRef,
  TurnUserMessage,
  WebAnnotationGroupRef,
  WorkflowRun,
} from '@izzy/shared';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { WakeupEventStrip } from '@/features/workflows/WakeupEventStrip';
import type { JumpToAnchorTarget } from './messageTurnUtils';
import { UserMessageBubble } from './UserMessageBubble';

function isPureSubworkflowWakeupMessage(
  msg: TurnUserMessage,
  fallbackOrigin: MessageOrigin | undefined,
): boolean {
  const origin = msg.origin ?? fallbackOrigin;
  return Boolean(
    origin?.kind === 'subworkflow_wakeup' &&
    msg.attachments.length === 0 &&
    !(msg.annotations && msg.annotations.length > 0) &&
    !(msg.webAnnotations && msg.webAnnotations.length > 0) &&
    !(msg.quotes && msg.quotes.length > 0),
  );
}

export interface TurnUserMessagesBlockProps {
  readonly turnId: string;
  readonly messages: readonly TurnUserMessage[];
  readonly fallbackOriginSessionId?: string;
  readonly fallbackOrigin?: MessageOrigin;
  readonly fallbackAnnotations?: readonly TurnAnnotationRef[];
  readonly fallbackWebAnnotations?: readonly WebAnnotationGroupRef[];
  readonly fallbackQuotes?: readonly QuoteReference[];
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly compact?: boolean;
  readonly onPreviewAttachment: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onJumpToAnchor?: (target: JumpToAnchorTarget) => void;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenOrigin: (origin: MessageOrigin) => void;
}

type MessageRunGroup =
  | {
      readonly kind: 'wakeup';
      readonly message: TurnUserMessage;
      readonly origin: Extract<MessageOrigin, { kind: 'subworkflow_wakeup' }>;
      readonly key: string;
    }
  | {
      readonly kind: 'bubble';
      readonly messages: TurnUserMessage[];
      readonly isFirstBubble: boolean;
      readonly key: string;
    };

export function TurnUserMessagesBlock({
  turnId,
  messages,
  fallbackOriginSessionId,
  fallbackOrigin,
  fallbackAnnotations,
  fallbackWebAnnotations,
  fallbackQuotes,
  sessionsById,
  workflowRunsById,
  compact = false,
  onPreviewAttachment,
  onJumpToAnchor,
  onOpenOriginSession,
  onOpenOrigin,
}: TurnUserMessagesBlockProps) {
  const singleFallbackOrigin = messages.length === 1 ? fallbackOrigin : undefined;
  const groups: MessageRunGroup[] = [];
  let bubbleBucket: TurnUserMessage[] = [];
  let seenBubble = false;

  const flushBubble = (endIdx: number) => {
    if (bubbleBucket.length === 0) return;
    groups.push({
      kind: 'bubble',
      messages: bubbleBucket,
      isFirstBubble: !seenBubble,
      key: `bubble-${endIdx}`,
    });
    seenBubble = true;
    bubbleBucket = [];
  };

  messages.forEach((msg, idx) => {
    const segFallback = msg.origin ? undefined : singleFallbackOrigin;
    if (isPureSubworkflowWakeupMessage(msg, segFallback)) {
      flushBubble(idx);
      const origin = (msg.origin ?? segFallback) as Extract<
        MessageOrigin,
        { kind: 'subworkflow_wakeup' }
      >;
      groups.push({
        kind: 'wakeup',
        message: msg,
        origin,
        key: `wakeup-${idx}`,
      });
    } else {
      bubbleBucket.push(msg);
    }
  });
  flushBubble(messages.length);

  if (groups.length === 1 && groups[0]?.kind === 'wakeup') {
    const { origin, message } = groups[0];
    return (
      <WakeupEventStrip
        turnId={turnId}
        label={origin.label}
        detailText={message.text}
        onOpenChild={workflowRunsById[origin.childRunId] ? () => onOpenOrigin(origin) : undefined}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {groups.map((group) => {
        if (group.kind === 'wakeup') {
          const { origin, message } = group;
          return (
            <WakeupEventStrip
              key={group.key}
              turnId={`${turnId}-${group.key}`}
              label={origin.label}
              detailText={message.text}
              onOpenChild={
                workflowRunsById[origin.childRunId] ? () => onOpenOrigin(origin) : undefined
              }
            />
          );
        }
        return (
          <UserMessageBubble
            key={group.key}
            messages={group.messages}
            fallbackOriginSessionId={group.isFirstBubble ? fallbackOriginSessionId : undefined}
            fallbackOrigin={group.isFirstBubble ? singleFallbackOrigin : undefined}
            fallbackAnnotations={group.isFirstBubble ? fallbackAnnotations : undefined}
            fallbackWebAnnotations={group.isFirstBubble ? fallbackWebAnnotations : undefined}
            fallbackQuotes={group.isFirstBubble ? fallbackQuotes : undefined}
            sessionsById={sessionsById}
            compact={compact}
            onPreviewAttachment={onPreviewAttachment}
            onJumpToAnchor={onJumpToAnchor}
            onOpenOriginSession={onOpenOriginSession}
            onOpenOrigin={onOpenOrigin}
          />
        );
      })}
    </div>
  );
}
