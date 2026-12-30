import type {
  FileAttachment,
  MessageOrigin,
  QueueBatch,
  QueueBatchInput,
  QuoteReference,
  TurnAnnotationRef,
  TurnUserMessage,
  WebAnnotationGroupRef,
} from '@izzy/shared';

export function deriveWorkspaceTitle(promptText: string, currentTitle: string): string {
  const compact = promptText.trim().replace(/\s+/g, ' ');
  if (!compact) return currentTitle;
  return compact.length > 22 ? `${compact.slice(0, 22)}...` : compact;
}

export function buildTurnMessagePayload(segments: readonly TurnUserMessage[]): {
  readonly userText: string;
  readonly userAttachments: FileAttachment[];
  readonly userAnnotations?: TurnAnnotationRef[];
  readonly userWebAnnotations?: WebAnnotationGroupRef[];
  readonly userQuotes?: QuoteReference[];
  readonly originSessionId?: string;
  readonly origin?: MessageOrigin;
  readonly userMessages?: TurnUserMessage[];
} {
  if (segments.length <= 1) {
    const first = segments[0];
    return {
      userText: first?.text ?? '',
      userAttachments: first ? [...first.attachments] : [],
      ...(first?.annotations?.length ? { userAnnotations: [...first.annotations] } : {}),
      ...(first?.webAnnotations?.length ? { userWebAnnotations: [...first.webAnnotations] } : {}),
      ...(first?.quotes?.length ? { userQuotes: [...first.quotes] } : {}),
      ...(first?.originSessionId ? { originSessionId: first.originSessionId } : {}),
      ...(first?.origin ? { origin: first.origin } : {}),
      userMessages: undefined,
    };
  }

  const nonEmptyTexts = segments.map((m) => m.text.trim()).filter(Boolean);
  const allAnnotations = segments.flatMap((m) => m.annotations ?? []);
  const allWebAnnotations = segments.flatMap((m) => m.webAnnotations ?? []);
  const allQuotes = segments.flatMap((m) => m.quotes ?? []);
  const hasRichMeta =
    allAnnotations.length > 0 || allWebAnnotations.length > 0 || allQuotes.length > 0;
  const combinedText =
    nonEmptyTexts.length > 0
      ? nonEmptyTexts.join('\n\n')
      : hasRichMeta
        ? ''
        : '请查看附带附件。';

  const originSessionIds = new Set(
    segments.map((m) => m.originSessionId).filter((v): v is string => Boolean(v)),
  );
  const sharedOriginSessionId =
    segments.every((m) => Boolean(m.originSessionId)) && originSessionIds.size === 1
      ? [...originSessionIds][0]
      : undefined;

  const originKeys = new Set(
    segments.map((m) => (m.origin ? JSON.stringify(m.origin) : '')).filter(Boolean),
  );
  const sharedOrigin =
    segments.every((m) => Boolean(m.origin)) && originKeys.size === 1
      ? segments[0]?.origin
      : undefined;

  return {
    userText: combinedText,
    userAttachments: segments.flatMap((m) => m.attachments),
    ...(allAnnotations.length > 0 ? { userAnnotations: allAnnotations } : {}),
    ...(allWebAnnotations.length > 0 ? { userWebAnnotations: allWebAnnotations } : {}),
    ...(allQuotes.length > 0 ? { userQuotes: allQuotes } : {}),
    ...(sharedOriginSessionId ? { originSessionId: sharedOriginSessionId } : {}),
    ...(sharedOrigin ? { origin: sharedOrigin } : {}),
    userMessages: segments.map((m) => ({
      text: m.text,
      attachments: [...m.attachments],
      ...(m.annotations?.length ? { annotations: [...m.annotations] } : {}),
      ...(m.webAnnotations?.length ? { webAnnotations: [...m.webAnnotations] } : {}),
      ...(m.quotes?.length ? { quotes: [...m.quotes] } : {}),
      ...(m.originSessionId ? { originSessionId: m.originSessionId } : {}),
      ...(m.origin ? { origin: m.origin } : {}),
    })),
  };
}

export function toQueueBatchInputs(batches: readonly QueueBatch[]): QueueBatchInput[] {
  return batches.map((b) => ({
    id: b.id,
    messages: b.messages.map((m) => ({
      id: m.id,
      text: m.text,
      attachmentIds: m.attachments.map((a) => a.id),
      ...(m.annotations?.length
        ? { annotationIds: m.annotations.map((a) => a.annotationId) }
        : {}),
      ...(m.webAnnotations?.length ? { webAnnotations: [...m.webAnnotations] } : {}),
      ...(m.originSessionId ? { originSessionId: m.originSessionId } : {}),
      ...(m.origin ? { origin: m.origin } : {}),
      createdAt: m.createdAt,
    })),
  }));
}
