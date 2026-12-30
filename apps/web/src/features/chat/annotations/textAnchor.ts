import type { TextQuoteAnchor } from '@izzy/shared';

export interface TextNodeIndex {
  readonly nodes: readonly Text[];
  readonly starts: readonly number[];
  readonly lengths: readonly number[];
  readonly fullText: string;
}

const indexCache = new WeakMap<HTMLElement, TextNodeIndex>();

function commonSuffixLength(a: string, b: string): number {
  const maxLen = Math.min(a.length, b.length);
  let matched = 0;
  while (matched < maxLen && a[a.length - 1 - matched] === b[b.length - 1 - matched]) {
    matched++;
  }
  return matched;
}

function commonPrefixLength(a: string, b: string): number {
  const maxLen = Math.min(a.length, b.length);
  let matched = 0;
  while (matched < maxLen && a[matched] === b[matched]) {
    matched++;
  }
  return matched;
}

/**
 * Pure character-offset resolver for a `TextQuoteAnchor` against plain text.
 * Uses an O(1) offset fast path and falls back to prefix/suffix disambiguation.
 */
export function resolveOffsetRange(
  fullText: string,
  anchor: Pick<TextQuoteAnchor, 'quote' | 'prefix' | 'suffix' | 'startOffset' | 'endOffset'>,
): { readonly start: number; readonly end: number } | null {
  const { quote, prefix, suffix, startOffset, endOffset } = anchor;
  if (!quote) return null;

  if (
    startOffset >= 0 &&
    endOffset <= fullText.length &&
    endOffset - startOffset === quote.length &&
    fullText.slice(startOffset, endOffset) === quote
  ) {
    return { start: startOffset, end: endOffset };
  }

  let searchFrom = 0;
  let bestStart = -1;
  let bestScore = -Infinity;

  while (searchFrom <= fullText.length - quote.length) {
    const idx = fullText.indexOf(quote, searchFrom);
    if (idx === -1) break;

    const beforeStart = Math.max(0, idx - prefix.length);
    const before = fullText.slice(beforeStart, idx);
    const afterEnd = Math.min(fullText.length, idx + quote.length + suffix.length);
    const after = fullText.slice(idx + quote.length, afterEnd);

    const score =
      commonSuffixLength(before, prefix) +
      commonPrefixLength(after, suffix) -
      Math.abs(idx - startOffset) * 0.0001;

    if (score > bestScore) {
      bestScore = score;
      bestStart = idx;
    }
    searchFrom = idx + 1;
  }

  return bestStart === -1 ? null : { start: bestStart, end: bestStart + quote.length };
}

/**
 * Binary-searches sorted cumulative text-node start offsets in O(log K).
 */
export function findNodeOffset(
  starts: readonly number[],
  lengths: readonly number[],
  charOffset: number,
  isEnd: boolean,
): { readonly nodeIndex: number; readonly offset: number } | null {
  if (starts.length === 0 || lengths.length === 0) return null;

  let lo = 0;
  let hi = starts.length - 1;
  let candidate = 0;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const nodeStart = starts[mid]!;
    if (isEnd ? nodeStart < charOffset : nodeStart <= charOffset) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  let idx = candidate;
  let offset = charOffset - starts[idx]!;
  const len = lengths[idx]!;

  if (offset < 0) offset = 0;
  if (!isEnd && offset >= len && idx + 1 < starts.length) {
    idx++;
    offset = 0;
  } else if (offset > len) {
    offset = len;
  }

  return { nodeIndex: idx, offset };
}

export function invalidateTextNodeIndex(root: HTMLElement): void {
  indexCache.delete(root);
}

export function getOrBuildTextNodeIndex(root: HTMLElement, forceRebuild = false): TextNodeIndex {
  if (!forceRebuild) {
    const cached = indexCache.get(root);
    if (cached) return cached;
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  const starts: number[] = [];
  const lengths: number[] = [];
  const chunks: string[] = [];
  let cursor = 0;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const textNode = node as Text;
    const len = textNode.data.length;
    if (len === 0) continue;
    nodes.push(textNode);
    starts.push(cursor);
    lengths.push(len);
    chunks.push(textNode.data);
    cursor += len;
  }

  const built: TextNodeIndex = {
    nodes,
    starts,
    lengths,
    fullText: chunks.join(''),
  };
  indexCache.set(root, built);
  return built;
}

export function captureTextQuoteAnchor(
  root: HTMLElement,
  range: Range,
  turnId: string,
  itemId: string,
): TextQuoteAnchor | null {
  if (range.collapsed) return null;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const index = getOrBuildTextNodeIndex(root, true);
  if (!index.fullText) return null;

  const preStart = document.createRange();
  preStart.selectNodeContents(root);
  preStart.setEnd(range.startContainer, range.startOffset);
  const rawStart = preStart.toString().length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(root);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const rawEnd = preEnd.toString().length;

  if (rawEnd <= rawStart) return null;
  const selected = index.fullText.slice(rawStart, rawEnd);
  const leadingSpaces = selected.length - selected.trimStart().length;
  const trailingSpaces = selected.length - selected.trimEnd().length;

  const startOffset = rawStart + leadingSpaces;
  const trimmedEnd = rawEnd - trailingSpaces;
  const clampedEnd = Math.min(trimmedEnd, startOffset + 4000);
  if (clampedEnd <= startOffset) return null;

  const quote = index.fullText.slice(startOffset, clampedEnd);
  if (!quote.trim()) return null;

  const prefix = index.fullText.slice(Math.max(0, startOffset - 32), startOffset);
  const suffix = index.fullText.slice(clampedEnd, Math.min(index.fullText.length, clampedEnd + 32));

  return {
    turnId,
    itemId,
    quote,
    prefix,
    suffix,
    startOffset,
    endOffset: clampedEnd,
  };
}

export function resolveAnchorToDomRange(
  root: HTMLElement,
  anchor: Pick<TextQuoteAnchor, 'quote' | 'prefix' | 'suffix' | 'startOffset' | 'endOffset'>,
): Range | null {
  let index = getOrBuildTextNodeIndex(root, false);
  let resolved = resolveOffsetRange(index.fullText, anchor);
  if (!resolved) {
    index = getOrBuildTextNodeIndex(root, true);
    resolved = resolveOffsetRange(index.fullText, anchor);
    if (!resolved) return null;
  }

  const startPos = findNodeOffset(index.starts, index.lengths, resolved.start, false);
  const endPos = findNodeOffset(index.starts, index.lengths, resolved.end, true);
  if (!startPos || !endPos) return null;

  const startNode = index.nodes[startPos.nodeIndex];
  const endNode = index.nodes[endPos.nodeIndex];
  if (!startNode || !endNode) return null;

  const domRange = document.createRange();
  domRange.setStart(startNode, startPos.offset);
  domRange.setEnd(endNode, endPos.offset);
  return domRange;
}
