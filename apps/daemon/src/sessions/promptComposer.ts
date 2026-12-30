import {
  formatMentionsAsPlainText,
  type QuoteReference,
  type Turn,
  type TurnAnnotationRef,
  type WebAnnotationGroupRef,
} from '@izzy/shared';
import type { ProviderTurnMessageSegment } from '../providers/types';
import type { MentionContextResolver } from './mentionContext';

export const DEFAULT_SIDE_SESSION_TITLE = '新侧边会话';

export function deriveSessionTitle(
  primaryText: string,
  fallbackText: string,
  currentTitle: string,
): string {
  const compactPrimary = primaryText.trim().replace(/\s+/g, ' ');
  const candidate = compactPrimary || fallbackText.trim().replace(/\s+/g, ' ');
  if (!candidate) return currentTitle;
  return candidate.length > 22 ? `${candidate.slice(0, 22)}...` : candidate;
}

export function isExternalWebAnnotationGroup(group: WebAnnotationGroupRef): boolean {
  return (
    Boolean(group.reviewContext) ||
    group.comments.some((c) => Boolean(c.authorName?.trim() || c.shareCommentId))
  );
}

function formatAnnotationSection(
  headerLines: readonly string[],
  sectionGroups: readonly WebAnnotationGroupRef[],
  mode: 'self' | 'external',
  attachmentNameById?: ReadonlyMap<string, string>,
): string {
  const bySource = new Map<string, WebAnnotationGroupRef[]>();
  for (const group of sectionGroups) {
    const bucket = bySource.get(group.source.sourceKey) ?? [];
    bucket.push(group);
    bySource.set(group.source.sourceKey, bucket);
  }

  const lines = [...headerLines];
  let idx = 1;
  for (const bucket of bySource.values()) {
    const source = bucket[0]!.source;
    if (source.kind === 'browser') {
      const label = source.title.trim() ? `"${source.title.trim()}" ` : '';
      lines.push(`Source: Built-in Browser ${label}(${source.url})`);
    } else if (source.kind === 'artifact_html') {
      const pathPart = source.sourcePath ? ` (path: ${source.sourcePath})` : '';
      lines.push(`Source: HTML Artifact "${source.title}"${pathPart}`);
    } else {
      lines.push(`Source: Local HTML File "${source.title}" (path: ${source.filePath})`);
    }

    for (const group of bucket) {
      const { anchor } = group;
      const metaParts = [`<${anchor.tagName}>`, `selector: ${JSON.stringify(anchor.selector)}`];
      if (anchor.role) metaParts.push(`role: ${anchor.role}`);
      if (anchor.textExcerpt.trim()) {
        metaParts.push(`text: ${JSON.stringify(anchor.textExcerpt.trim().slice(0, 160))}`);
      }
      metaParts.push(
        `rect: ${Math.round(anchor.rect.x)},${Math.round(anchor.rect.y)} ${Math.round(anchor.rect.width)}x${Math.round(anchor.rect.height)}`,
        `viewport: ${Math.round(anchor.viewport.width)}x${Math.round(anchor.viewport.height)}`,
      );
      if (mode === 'external' && group.reviewContext?.shareId) {
        metaParts.push(`share: ${group.reviewContext.shareId}`);
      }
      if (group.screenshotAttachmentId) {
        const name = attachmentNameById?.get(group.screenshotAttachmentId) ?? group.screenshotAttachmentId;
        metaParts.push(`screenshot: ${name}`);
      }
      lines.push(`- Element #${idx++} (${metaParts.join(', ')})`);
      if (group.reviewContext?.routePath) {
        lines.push(`  Route: ${group.reviewContext.routePath}`);
      }
      if (group.reviewContext?.actionTrail && group.reviewContext.actionTrail.length > 0) {
        const trail = group.reviewContext.actionTrail
          .map((s) => (s.repeatCount > 1 ? `${s.label} x${s.repeatCount}` : s.label))
          .join(' -> ');
        lines.push(`  Action trail: ${trail}`);
      }
      if (anchor.htmlSnippet.trim()) {
        lines.push(`  HTML: ${anchor.htmlSnippet.trim().slice(0, 300)}`);
      }
      group.comments.forEach((comment, cIdx) => {
        if (mode === 'external') {
          const reviewerLabel = comment.authorName?.trim() || 'External Reviewer';
          const idTag = comment.shareCommentId ? ` (${comment.shareCommentId})` : '';
          lines.push(`  ${cIdx + 1}. [Reviewer: ${reviewerLabel}${idTag}] ${comment.text.trim()}`);
        } else {
          lines.push(`  ${cIdx + 1}. [User (self)] ${comment.text.trim()}`);
        }
      });
    }
  }
  return lines.join('\n');
}

export function formatWebAnnotationsBlock(
  groups: readonly WebAnnotationGroupRef[],
  attachmentNameById?: ReadonlyMap<string, string>,
): string {
  const selfGroups: WebAnnotationGroupRef[] = [];
  const externalGroups: WebAnnotationGroupRef[] = [];
  for (const group of groups) {
    if (isExternalWebAnnotationGroup(group)) {
      externalGroups.push(group);
    } else {
      selfGroups.push(group);
    }
  }

  const sections: string[] = [];
  if (selfGroups.length > 0) {
    sections.push(
      formatAnnotationSection(
        [
          '[User Web Page Annotations]',
          'Note: These annotations were created directly by the current user (self).',
        ],
        selfGroups,
        'self',
        attachmentNameById,
      ),
    );
  }
  if (externalGroups.length > 0) {
    sections.push(
      formatAnnotationSection(
        [
          '[External Review Comments on Shared Preview]',
          'Note: These comments were left by external reviewers on a shared preview. Discuss trade-offs with the user and confirm before editing code unless the user explicitly asks to apply them now.',
        ],
        externalGroups,
        'external',
        attachmentNameById,
      ),
    );
  }
  return sections.join('\n\n');
}

export interface ComposeProviderSegmentInput {
  readonly text: string;
  readonly annotations?: readonly TurnAnnotationRef[];
  readonly webAnnotations?: readonly WebAnnotationGroupRef[];
  readonly attachmentNameById?: ReadonlyMap<string, string>;
  readonly quotes?: readonly QuoteReference[];
  readonly primarySessionId?: string;
  readonly originSessionId?: string;
  readonly originSessionTitle?: string;
  readonly mentionResolver?: MentionContextResolver;
}

/**
 * Formats structured annotations, primary-session quotes, and cross-session origin metadata
 * into the model wire prompt while leaving persisted `turn.userText` unmodified.
 */
export function composeProviderSegmentText(input: ComposeProviderSegmentInput): string {
  const parts: string[] = [];

  if (input.originSessionId) {
    const label = input.originSessionTitle
      ? `"${input.originSessionTitle}" (${input.originSessionId})`
      : input.originSessionId;
    parts.push(`[Message from Izzy side session ${label}]`);
  }

  if (input.annotations && input.annotations.length > 0) {
    const lines = ['[Inline Annotations on Previous Assistant Replies]'];
    for (const ann of input.annotations) {
      lines.push(`- Quote (turn=${ann.turnId}): ${JSON.stringify(ann.quote)}`);
      if (ann.comment.trim()) {
        lines.push(`  Note: ${ann.comment.trim()}`);
      }
    }
    parts.push(lines.join('\n'));
  }

  if (input.webAnnotations && input.webAnnotations.length > 0) {
    parts.push(formatWebAnnotationsBlock(input.webAnnotations, input.attachmentNameById));
  }

  if (input.quotes && input.quotes.length > 0) {
    const header = input.primarySessionId
      ? `[Quoted Excerpts from Primary Session (izzy_primary_session_id: ${input.primarySessionId})]`
      : '[Quoted Excerpts from Primary Session]';
    const lines = [header];
    for (const q of input.quotes) {
      lines.push(`- From primary turn seq=${q.turnSeq}: ${JSON.stringify(q.quote)}`);
      if (q.annotationComment?.trim()) {
        lines.push(`  Annotation: ${q.annotationComment.trim()}`);
      }
    }
    parts.push(lines.join('\n'));
  }

  const resolvedMentions = input.mentionResolver?.resolveForPrompt([input.text]);
  if (resolvedMentions && resolvedMentions.contextBlocks.length > 0) {
    parts.push(...resolvedMentions.contextBlocks);
  }

  const trimmed = input.text.trim();
  if (trimmed) {
    const formatted = resolvedMentions
      ? formatMentionsAsPlainText(input.text, resolvedMentions.resolveInlineLabel)
      : input.text;
    parts.push(formatted);
  }

  return parts.join('\n\n');
}

export function buildProviderTurnPayload(
  turn: Pick<
    Turn,
    | 'userText'
    | 'userAttachments'
    | 'userMessages'
    | 'userAnnotations'
    | 'userWebAnnotations'
    | 'userQuotes'
    | 'originSessionId'
  >,
  resolveSessionTitle: (sessionId: string) => string | undefined,
  primarySessionId?: string,
  mentionResolver?: MentionContextResolver,
): {
  readonly text: string;
  readonly attachments: Turn['userAttachments'];
  readonly messages?: readonly ProviderTurnMessageSegment[];
} {
  const attachmentNameById = new Map(turn.userAttachments.map((a) => [a.id, a.name]));
  if (turn.userMessages && turn.userMessages.length > 0) {
    const messages: ProviderTurnMessageSegment[] = turn.userMessages.map((seg) => {
      for (const att of seg.attachments) {
        if (!attachmentNameById.has(att.id)) attachmentNameById.set(att.id, att.name);
      }
      return {
        text: composeProviderSegmentText({
          text: seg.text,
          annotations: seg.annotations,
          webAnnotations: seg.webAnnotations,
          attachmentNameById,
          quotes: seg.quotes,
          primarySessionId,
          originSessionId: seg.originSessionId,
          originSessionTitle: seg.originSessionId ? resolveSessionTitle(seg.originSessionId) : undefined,
          mentionResolver,
        }),
        attachments: seg.attachments,
      };
    });
    return {
      text: messages[0]?.text ?? '',
      attachments: turn.userAttachments,
      messages,
    };
  }

  return {
    text: composeProviderSegmentText({
      text: turn.userText,
      annotations: turn.userAnnotations,
      webAnnotations: turn.userWebAnnotations,
      attachmentNameById,
      quotes: turn.userQuotes,
      primarySessionId,
      originSessionId: turn.originSessionId,
      originSessionTitle: turn.originSessionId ? resolveSessionTitle(turn.originSessionId) : undefined,
      mentionResolver,
    }),
    attachments: turn.userAttachments,
  };
}
