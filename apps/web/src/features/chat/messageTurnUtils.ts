import {
  formatMentionsAsPlainText,
  type InlineMentionRef,
  type Turn,
  type TurnItem,
  type TurnUserMessage,
} from '@izzy/shared';
import type { TurnSegment } from './turnSegments';

export const USER_MESSAGE_COLLAPSE_MAX_HEIGHT = 132;
export const USER_MESSAGE_OVERFLOW_TOLERANCE = 8;

export interface JumpToAnchorTarget {
  readonly turnId: string;
  readonly itemId?: string;
  readonly annotationId?: string;
  readonly quote?: string;
}

function formatDurationUnits(totalSeconds: number): string {
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  if (totalSeconds < 3600) {
    return `${Math.floor(totalSeconds / 60)}m`;
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

/**
 * Formats live elapsed duration for a running turn toolbar.
 */
export function formatRunningWorkDuration(createdAt: number, nowMs: number): string | null {
  if (!Number.isFinite(createdAt) || !Number.isFinite(nowMs)) {
    return null;
  }

  const totalSeconds = Math.max(1, Math.floor(Math.max(0, nowMs - createdAt) / 1000));
  return `已工作 ${formatDurationUnits(totalSeconds)}`;
}

/**
 * Formats turn elapsed duration for the post-completion agent toolbar.
 */
export function formatWorkDuration(createdAt: number, completedAt?: number): string | null {
  if (completedAt === undefined || !Number.isFinite(createdAt) || !Number.isFinite(completedAt)) {
    return null;
  }

  const totalSeconds = Math.max(1, Math.round(Math.max(0, completedAt - createdAt) / 1000));
  return `工作了 ${formatDurationUnits(totalSeconds)}`;
}

/**
 * Normalizes a turn's user messages list from `turn.userMessages` or its legacy scalar fields.
 */
export function normalizeTurnUserMessages(turn: Turn): readonly TurnUserMessage[] {
  if (turn.userMessages && turn.userMessages.length > 0) {
    return turn.userMessages;
  }
  return [
    {
      text: turn.userText,
      attachments: turn.userAttachments,
      annotations: turn.userAnnotations,
      webAnnotations: turn.userWebAnnotations,
      quotes: turn.userQuotes,
      originSessionId: turn.originSessionId,
      origin: turn.origin,
    },
  ];
}

/**
 * Extracts plain text from one or more user messages, resolving inline mention tokens.
 */
export function extractUserMessagesCopyText(
  messages: readonly Pick<TurnUserMessage, 'text'>[],
  resolveMention: (ref: InlineMentionRef) => string | undefined = () => undefined,
): string {
  return messages
    .map((msg) => formatMentionsAsPlainText(msg.text, resolveMention))
    .filter((text) => text.trim().length > 0)
    .join('\n\n');
}

/**
 * Extracts final assistant prose from visible segments, falling back to all assistant text items.
 */
export function extractAgentCopyText(
  visibleSegments: readonly TurnSegment[],
  allItems: readonly TurnItem[],
): string {
  const visibleText = visibleSegments
    .filter(
      (
        seg,
      ): seg is Extract<TurnSegment, { kind: 'item' }> & {
        item: Extract<TurnItem, { type: 'assistant_text' }>;
      } =>
        seg.kind === 'item' &&
        seg.item.type === 'assistant_text' &&
        seg.item.text.trim().length > 0,
    )
    .map((seg) => seg.item.text)
    .join('\n\n');

  if (visibleText) return visibleText;

  return allItems
    .filter(
      (item): item is Extract<TurnItem, { type: 'assistant_text' }> =>
        item.type === 'assistant_text' && item.text.trim().length > 0,
    )
    .map((item) => item.text)
    .join('\n\n');
}
