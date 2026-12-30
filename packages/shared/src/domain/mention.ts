import { z } from 'zod';

export const MentionKindSchema = z.enum(['task', 'workflow', 'workflow_run']);
export type MentionKind = z.infer<typeof MentionKindSchema>;

export interface InlineMentionRef {
  readonly kind: MentionKind;
  readonly id: string;
}

export type MentionSegment =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'mention'; readonly kind: MentionKind; readonly id: string };

/** Explicit typed inline mention token syntax: `@[task:tsk_xxxxxxxx]`, `@[workflow:wf_xxxxxxxx]`, `@[workflow_run:wfr_xxxxxxxx]`. */
export const INLINE_MENTION_PATTERN = /@\[(task|workflow|workflow_run):([A-Za-z0-9_-]{3,64})\]/g;

function createMentionRegex(): RegExp {
  return new RegExp(INLINE_MENTION_PATTERN.source, 'g');
}

export function serializeMentionToken(kind: MentionKind, id: string): string {
  return `@[${kind}:${id}]`;
}

export function parseMentionSegments(text: string): MentionSegment[] {
  if (!text) return [];
  const regex = createMentionRegex();
  const segments: MentionSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, start) });
    }
    const kind = match[1] as MentionKind;
    const id = match[2]!;
    segments.push({ type: 'mention', kind, id });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return segments;
}

export function extractMentionIds(text: string, kind: MentionKind): string[] {
  if (!text || !text.includes(`@[${kind}:`)) return [];
  const regex = createMentionRegex();
  const seen = new Set<string>();
  const ids: string[] = [];

  for (const match of text.matchAll(regex)) {
    if (match[1] !== kind) continue;
    const id = match[2]!;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

export function hasNonEmptyMentionOrText(text: string): boolean {
  if (text.trim().length === 0) return false;
  return parseMentionSegments(text).some(
    (seg) => seg.type === 'mention' || seg.value.trim().length > 0,
  );
}

export function formatMentionsAsPlainText(
  text: string,
  resolveLabel: (ref: InlineMentionRef) => string | undefined,
): string {
  if (!text || !text.includes('@[')) return text;
  const regex = createMentionRegex();
  return text.replace(regex, (raw, kind: MentionKind, id: string) => {
    const label = resolveLabel({ kind, id });
    return label !== undefined ? label : raw;
  });
}
