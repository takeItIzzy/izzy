export const MAX_SEARCH_TOKENS = 5;
export const MAX_PHRASE_PART_GAP = 12;

const HAN_CHAR_RE = /\p{Script=Han}/u;
const SINGLE_HAN_RE = /^\p{Script=Han}$/u;
const PHRASE_BOUNDARY_RE = /[\n。！？]/;
const zhWordSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

export interface ButlerSearchTerm {
  readonly raw: string;
  readonly parts: readonly string[];
}

export interface ParsedButlerSearchQuery {
  readonly terms: readonly ButlerSearchTerm[];
  readonly hasExpandableTerms: boolean;
}

export type ButlerSearchMatchKind = 'exact' | 'relaxed';

interface TextSpan {
  readonly start: number;
  readonly end: number;
}

function truncateSingleLineLocal(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1))}…`;
}

export function expandPhraseToken(token: string): readonly string[] {
  if (!HAN_CHAR_RE.test(token) || token.length <= 2) return [token];
  const rawParts = [...zhWordSegmenter.segment(token)]
    .filter((segment) => segment.isWordLike)
    .map((segment) => segment.segment);
  if (rawParts.length <= 1) return [token];

  // Merge consecutive single-Han fragments so OOV compounds do not shatter into 1-char noise.
  const merged: string[] = [];
  let prevWasSingleHanRun = false;
  for (const part of rawParts) {
    const isSingleHan = SINGLE_HAN_RE.test(part);
    if (isSingleHan && prevWasSingleHanRun) {
      merged[merged.length - 1] += part;
    } else {
      merged.push(part);
      prevWasSingleHanRun = isSingleHan;
    }
  }
  return merged.length > 1 ? merged : [token];
}

export function parseButlerSearchQuery(query: string): ParsedButlerSearchQuery {
  const terms = query
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_TOKENS)
    .map((token) => {
      const raw = token.toLowerCase();
      return { raw, parts: expandPhraseToken(raw) };
    });
  return {
    terms,
    hasExpandableTerms: terms.some((term) => term.parts.length > 1),
  };
}

export function findOrderedPhraseSpan(
  textLower: string,
  parts: readonly string[],
  maxGap = MAX_PHRASE_PART_GAP,
): TextSpan | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) {
    const idx = textLower.indexOf(parts[0]!);
    return idx === -1 ? null : { start: idx, end: idx + parts[0]!.length };
  }

  const first = parts[0]!;
  const minPossibleLen = parts.reduce((sum, part) => sum + part.length, 0);
  let best: TextSpan | null = null;
  let searchFrom = 0;

  while (searchFrom < textLower.length) {
    const start = textLower.indexOf(first, searchFrom);
    if (start === -1) break;
    searchFrom = start + 1;

    let cursor = start + first.length;
    let matchedAll = true;
    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i]!;
      const found = textLower.indexOf(part, cursor);
      if (found === -1 || found - cursor > maxGap) {
        matchedAll = false;
        break;
      }
      if (PHRASE_BOUNDARY_RE.test(textLower.slice(cursor, found))) {
        matchedAll = false;
        break;
      }
      cursor = found + part.length;
    }

    if (!matchedAll) continue;
    const spanLen = cursor - start;
    if (!best || spanLen < best.end - best.start) {
      best = { start, end: cursor };
      if (spanLen === minPossibleLen) break;
    }
  }

  return best;
}

function findTermSpan(textLower: string, term: ButlerSearchTerm): TextSpan | null {
  const exactIdx = textLower.indexOf(term.raw);
  if (exactIdx !== -1) return { start: exactIdx, end: exactIdx + term.raw.length };
  if (term.parts.length > 1) return findOrderedPhraseSpan(textLower, term.parts);
  return null;
}

export function matchButlerSearchText(
  searchableLower: string,
  query: ParsedButlerSearchQuery,
): ButlerSearchMatchKind | null {
  let allExact = true;
  for (const term of query.terms) {
    if (searchableLower.indexOf(term.raw) !== -1) continue;
    if (term.parts.length > 1 && findOrderedPhraseSpan(searchableLower, term.parts) !== null) {
      allExact = false;
      continue;
    }
    return null;
  }
  return allExact ? 'exact' : 'relaxed';
}

function findBestSnippetSpan(
  textLower: string,
  terms: readonly ButlerSearchTerm[],
  radiusChars: number,
  previewMaxChars: number,
): TextSpan | null {
  const spans: TextSpan[] = [];
  for (const term of terms) {
    const span = findTermSpan(textLower, term);
    if (span) spans.push(span);
  }
  if (spans.length === 0) return null;
  if (spans.length === 1) return spans[0]!;

  let best = spans[0]!;
  let bestScore = -1;
  for (const candidate of spans) {
    const winStart = Math.max(0, candidate.start - radiusChars);
    const winEnd = candidate.end + radiusChars;
    let score = 0;
    for (const span of spans) {
      if (span.start >= winStart && span.end <= winEnd) score += 1;
    }
    const bestBeyondPreview = best.start >= previewMaxChars;
    const candBeyondPreview = candidate.start >= previewMaxChars;
    const isBetter =
      score > bestScore ||
      (score === bestScore && candBeyondPreview && !bestBeyondPreview) ||
      (score === bestScore &&
        candBeyondPreview === bestBeyondPreview &&
        candidate.start < best.start);
    if (isBetter) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

export function buildButlerMatchSnippet(
  fullText: string,
  searchableText: string,
  query: ParsedButlerSearchQuery,
  opts: { readonly radiusChars: number; readonly previewMaxChars: number },
): string {
  const bodySpan = findBestSnippetSpan(
    fullText.toLowerCase(),
    query.terms,
    opts.radiusChars,
    opts.previewMaxChars,
  );
  const source = bodySpan ? fullText : searchableText;
  const hit =
    bodySpan ??
    findBestSnippetSpan(
      searchableText.toLowerCase(),
      query.terms,
      opts.radiusChars,
      opts.previewMaxChars,
    );
  if (!hit) return truncateSingleLineLocal(fullText, opts.radiusChars * 2);

  const start = Math.max(0, hit.start - opts.radiusChars);
  const end = Math.min(source.length, hit.end + opts.radiusChars);
  const excerpt = source.slice(start, end).replace(/\s+/g, ' ').trim();
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  return `${prefix}${excerpt}${suffix}`;
}
