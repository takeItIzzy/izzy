import path from 'node:path';
import type { ArtifactKind } from '@izzy/shared';
import { EXT_METADATA } from './artifactSourcePolicy';

export type MarkdownRefSyntax = 'image' | 'link';

export interface ExtractedLocalArtifactRef {
  readonly syntax: MarkdownRefSyntax;
  readonly rawTarget: string;
  readonly decodedPath: string;
  readonly label: string;
  readonly kind: ArtifactKind;
}

const REMOTE_SCHEME_RE = /^(?:https?|mailto|data|blob|javascript|vbscript):/i;
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;

function countCharRun(text: string, start: number, ch: string): number {
  let i = start;
  while (i < text.length && text[i] === ch) i += 1;
  return i - start;
}

function isLineStart(text: string, index: number): boolean {
  if (index === 0) return true;
  if (text[index - 1] === '\n') return true;
  let i = index - 1;
  while (i >= 0 && text[i] === ' ') i -= 1;
  const spaces = index - 1 - i;
  return spaces <= 3 && (i < 0 || text[i] === '\n');
}

function skipFencedCodeBlock(text: string, fenceStart: number, fenceChar: string, fenceLen: number): number {
  const firstNewline = text.indexOf('\n', fenceStart + fenceLen);
  if (firstNewline === -1) return text.length;

  let cursor = firstNewline + 1;
  while (cursor < text.length) {
    let linePos = cursor;
    let indent = 0;
    while (indent < 4 && linePos < text.length && text[linePos] === ' ') {
      linePos += 1;
      indent += 1;
    }
    if (indent <= 3 && text[linePos] === fenceChar) {
      const run = countCharRun(text, linePos, fenceChar);
      if (run >= fenceLen) {
        let tail = linePos + run;
        while (tail < text.length && (text[tail] === ' ' || text[tail] === '\t')) {
          tail += 1;
        }
        if (tail === text.length || text[tail] === '\n' || text[tail] === '\r') {
          const nl = text.indexOf('\n', tail);
          return nl === -1 ? text.length : nl + 1;
        }
      }
    }
    const nextNl = text.indexOf('\n', cursor);
    if (nextNl === -1) return text.length;
    cursor = nextNl + 1;
  }
  return text.length;
}

function findInlineCodeEnd(
  text: string,
  openEnd: number,
  tickLen: number,
  unclosedTicks: Set<number>,
): number {
  if (unclosedTicks.has(tickLen)) return -1;
  let i = openEnd;
  while (i < text.length) {
    if (text[i] === '`') {
      const run = countCharRun(text, i, '`');
      if (run === tickLen) {
        return i + run;
      }
      i += run;
    } else {
      i += 1;
    }
  }
  unclosedTicks.add(tickLen);
  return -1;
}

function findClosingBracket(
  text: string,
  openBracketIdx: number,
  unclosedTicks: Set<number>,
): number {
  let depth = 1;
  let i = openBracketIdx + 1;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const tickLen = countCharRun(text, i, '`');
      const end = findInlineCodeEnd(text, i + tickLen, tickLen, unclosedTicks);
      if (end !== -1) {
        i = end;
        continue;
      }
      i += tickLen;
      continue;
    }
    if (ch === '\n' && text[i + 1] === '\n') {
      return -1;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

function parseLinkDestination(
  text: string,
  openParenIdx: number,
): { readonly rawTarget: string; readonly closeParenIdx: number } | null {
  let i = openParenIdx + 1;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) {
    i += 1;
  }
  if (i >= text.length) return null;

  let rawTarget = '';
  if (text[i] === '<') {
    i += 1;
    const start = i;
    while (i < text.length && text[i] !== '>' && text[i] !== '\n') {
      if (text[i] === '\\' && i + 1 < text.length) {
        i += 2;
      } else {
        i += 1;
      }
    }
    if (i >= text.length || text[i] !== '>') return null;
    rawTarget = text.slice(start, i);
    i += 1;
  } else {
    const start = i;
    let parenDepth = 0;
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === '\\' && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        break;
      }
      if (ch === '(') {
        parenDepth += 1;
      } else if (ch === ')') {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
      i += 1;
    }
    rawTarget = text.slice(start, i);
  }

  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) {
    i += 1;
  }
  if (i < text.length && (text[i] === '"' || text[i] === "'" || text[i] === '(')) {
    const quote = text[i]!;
    const closeChar = quote === '(' ? ')' : quote;
    i += 1;
    while (i < text.length && text[i] !== closeChar) {
      if (text[i] === '\\' && i + 1 < text.length) {
        i += 2;
      } else {
        i += 1;
      }
    }
    if (i >= text.length) return null;
    i += 1;
    while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) {
      i += 1;
    }
  }

  if (i >= text.length || text[i] !== ')') return null;
  return { rawTarget: rawTarget.trim(), closeParenIdx: i };
}

function normalizeLabel(rawLabel: string): string {
  return rawLabel.replace(/[`*_~]/g, '').replace(/\s+/g, ' ').trim();
}

function decodeLocalTarget(rawTarget: string): string | null {
  if (!rawTarget || rawTarget.startsWith('#')) return null;
  if (REMOTE_SCHEME_RE.test(rawTarget)) return null;

  let pathPart = rawTarget;
  if (/^file:\/\//i.test(pathPart)) {
    pathPart = pathPart.replace(/^file:\/\/(?:localhost)?/i, '');
  } else if (EXPLICIT_SCHEME_RE.test(pathPart)) {
    return null;
  }

  const stripped = pathPart.replace(/[?#].*$/, '');
  if (!stripped) return null;

  try {
    return decodeURIComponent(stripped);
  } catch {
    return stripped;
  }
}

/**
 * Extracts local media/HTML/markdown file references from Markdown images and links
 * in linear O(N) time while skipping fenced and inline code spans.
 */
export function extractLocalArtifactRefs(markdown: string): ExtractedLocalArtifactRef[] {
  const refs: ExtractedLocalArtifactRef[] = [];
  const unclosedTicks = new Set<number>();
  let i = 0;

  while (i < markdown.length) {
    const ch = markdown[i]!;

    if ((ch === '`' || ch === '~') && isLineStart(markdown, i)) {
      const fenceLen = countCharRun(markdown, i, ch);
      if (fenceLen >= 3) {
        i = skipFencedCodeBlock(markdown, i, ch, fenceLen);
        continue;
      }
    }

    if (ch === '\\') {
      i += 2;
      continue;
    }

    if (ch === '`') {
      const tickLen = countCharRun(markdown, i, '`');
      const end = findInlineCodeEnd(markdown, i + tickLen, tickLen, unclosedTicks);
      i = end !== -1 ? end : i + tickLen;
      continue;
    }

    const isImage = ch === '!' && markdown[i + 1] === '[';
    if (isImage || ch === '[') {
      const openBracketIdx = isImage ? i + 1 : i;
      const closeBracketIdx = findClosingBracket(markdown, openBracketIdx, unclosedTicks);
      if (closeBracketIdx !== -1 && markdown[closeBracketIdx + 1] === '(') {
        const dest = parseLinkDestination(markdown, closeBracketIdx + 1);
        if (dest) {
          const decodedPath = decodeLocalTarget(dest.rawTarget);
          if (decodedPath) {
            const ext = path.extname(decodedPath).toLowerCase();
            const meta = EXT_METADATA[ext];
            if (meta) {
              refs.push({
                syntax: isImage ? 'image' : 'link',
                rawTarget: dest.rawTarget,
                decodedPath,
                label: normalizeLabel(markdown.slice(openBracketIdx + 1, closeBracketIdx)),
                kind: meta.kind,
              });
            }
          }
          i = dest.closeParenIdx + 1;
          continue;
        }
      }
    }

    i += 1;
  }

  return refs;
}
