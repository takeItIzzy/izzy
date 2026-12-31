import { isValidElement, type ReactNode } from 'react';
import type { ArtifactKind, ArtifactMediaMetaResponse } from '@izzy/shared';
import type { LightboxItem } from '../MediaLightbox';
import type { MediaPreviewKind, MediaPreviewOpenActionVariant } from '../MediaPreviewCard';

export interface ResolvedMarkdownMedia {
  readonly kind: MediaPreviewKind;
  readonly title: string;
  readonly url?: string;
  readonly previewUrl?: string;
  readonly lightboxPreviewUrl?: string;
  readonly sizeBytes?: number;
  readonly isRemote?: boolean;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly durationSec?: number;
  readonly previewSizeBytes?: number;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly artifactId?: string;
  readonly displayPath?: string;
  readonly archivedHint?: string;
  readonly status: 'ready' | 'resolving' | 'unresolved';
}

export interface ResolvedMarkdownArtifactLink {
  readonly kind: 'markdown' | 'html';
  readonly artifactId: string;
  readonly title: string;
  readonly displayPath?: string;
  readonly archivedHint?: string;
}

export interface ResolvedMarkdownLocalFileLink {
  readonly rawTarget: string;
  readonly displayPath: string;
  readonly archivedHint?: string;
}

export interface MarkdownMediaAdapter {
  readonly resolveMedia: (rawTarget: string, label?: string) => ResolvedMarkdownMedia | null;
  readonly resolveArtifactLink?: (rawTarget: string) => ResolvedMarkdownArtifactLink | null;
  readonly resolveLocalFileLink?: (rawTarget: string) => ResolvedMarkdownLocalFileLink | null;
  readonly ensureResolved?: (rawTarget: string, label?: string) => void;
  readonly onPreviewImage: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onOpenLocalTarget?: (rawTarget: string) => void;
  readonly onRevealArtifact?: (artifactId: string) => void;
  readonly onRevealLocalTarget?: (rawTarget: string) => void;
  readonly openActionVariant?: MediaPreviewOpenActionVariant;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm)$/i;
const HTML_EXT_RE = /\.html?$/i;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;

const ALLOWED_URL_SCHEME_RE = /^(?:https?|mailto|file):/i;
const ANY_EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;

export function transformMarkdownUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('//')) return '';
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
  if (ANY_EXPLICIT_SCHEME_RE.test(trimmed)) {
    return ALLOWED_URL_SCHEME_RE.test(trimmed) ? trimmed : '';
  }
  return trimmed;
}

function stripQueryAndFragment(raw: string): string {
  return raw.replace(/[?#].*$/, '');
}

export function inferMediaKindFromTarget(rawTarget: string): MediaPreviewKind | null {
  const cleaned = stripQueryAndFragment(rawTarget.trim());
  if (!cleaned) return null;
  if (IMAGE_EXT_RE.test(cleaned)) return 'image';
  if (VIDEO_EXT_RE.test(cleaned)) return 'video';
  return null;
}

export function inferDeliverableKindFromTarget(rawTarget: string): ArtifactKind | null {
  const media = inferMediaKindFromTarget(rawTarget);
  if (media) return media;
  const cleaned = stripQueryAndFragment(rawTarget.trim());
  if (HTML_EXT_RE.test(cleaned)) return 'html';
  if (MARKDOWN_EXT_RE.test(cleaned)) return 'markdown';
  return null;
}

export function normalizeLocalTargetPath(rawTarget: string): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;

  let candidate = trimmed;
  if (/^file:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^file:\/\/(?:localhost)?/i, '');
  } else if (ANY_EXPLICIT_SCHEME_RE.test(candidate)) {
    return null;
  }

  const stripped = stripQueryAndFragment(candidate);
  if (!stripped) return null;

  let decoded = stripped;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    decoded = stripped;
  }

  if (decoded.startsWith('./')) {
    return decoded.slice(2);
  }
  return decoded;
}

export function extractReactNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractReactNodeText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractReactNodeText(node.props.children);
  }
  return '';
}

interface HastElementLike {
  readonly type?: unknown;
  readonly tagName?: unknown;
  readonly properties?: Record<string, unknown>;
  readonly children?: readonly unknown[];
}

function nodeContainsBlockMedia(node: unknown, mediaAdapter?: MarkdownMediaAdapter): boolean {
  if (!node || typeof node !== 'object') return false;
  const el = node as HastElementLike;
  if (el.type === 'element') {
    if (el.tagName === 'img') {
      return true;
    }
    if (el.tagName === 'a') {
      const href = typeof el.properties?.href === 'string' ? el.properties.href : '';
      if (href) {
        if (mediaAdapter) {
          const resolved = mediaAdapter.resolveMedia(href);
          if (resolved && resolved.status !== 'unresolved') {
            return true;
          }
        } else if (/^https?:\/\//i.test(href) && inferMediaKindFromTarget(href) !== null) {
          return true;
        }
      }
    }
  }
  if (Array.isArray(el.children)) {
    return el.children.some((child) => nodeContainsBlockMedia(child, mediaAdapter));
  }
  return false;
}

export function hastParagraphHasBlockMedia(
  node: unknown,
  mediaAdapter?: MarkdownMediaAdapter,
): boolean {
  if (!node || typeof node !== 'object') return false;
  const el = node as HastElementLike;
  if (!Array.isArray(el.children)) return false;
  return el.children.some((child) => nodeContainsBlockMedia(child, mediaAdapter));
}

function countChars(text: string, idx: number, ch: string): number {
  let i = idx;
  while (i < text.length && text[i] === ch) i += 1;
  return i - idx;
}

/**
 * Lightweight browser-safe extractor returning destination strings of Markdown images and links
 * outside fenced/inline code spans.
 */
export function extractMarkdownLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  const unclosedTicks = new Set<number>();
  let i = 0;

  while (i < markdown.length) {
    const ch = markdown[i]!;
    if ((ch === '`' || ch === '~') && (i === 0 || markdown[i - 1] === '\n')) {
      const fenceLen = countChars(markdown, i, ch);
      if (fenceLen >= 3) {
        const nl = markdown.indexOf('\n', i + fenceLen);
        if (nl === -1) break;
        const fence = ch.repeat(fenceLen);
        const closeIdx = markdown.indexOf(`\n${fence}`, nl);
        if (closeIdx === -1) break;
        const afterClose = markdown.indexOf('\n', closeIdx + 1);
        i = afterClose === -1 ? markdown.length : afterClose + 1;
        continue;
      }
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const run = countChars(markdown, i, '`');
      if (!unclosedTicks.has(run)) {
        let j = i + run;
        let closed = -1;
        while (j < markdown.length) {
          if (markdown[j] === '`') {
            const closeRun = countChars(markdown, j, '`');
            if (closeRun === run) {
              closed = j + closeRun;
              break;
            }
            j += closeRun;
          } else {
            j += 1;
          }
        }
        if (closed !== -1) {
          i = closed;
          continue;
        }
        unclosedTicks.add(run);
      }
      i += run;
      continue;
    }
    if (ch === ']' && markdown[i + 1] === '(') {
      let j = i + 2;
      while (j < markdown.length && (markdown[j] === ' ' || markdown[j] === '\t')) j += 1;
      if (markdown[j] === '<') {
        const start = j + 1;
        const end = markdown.indexOf('>', start);
        if (end !== -1 && !markdown.slice(start, end).includes('\n')) {
          targets.push(markdown.slice(start, end).trim());
        }
      } else {
        const start = j;
        let depth = 0;
        while (j < markdown.length) {
          const c = markdown[j]!;
          if (c === ' ' || c === '\t' || c === '\n' || c === '\r') break;
          if (c === '(') depth += 1;
          else if (c === ')') {
            if (depth === 0) break;
            depth -= 1;
          }
          j += 1;
        }
        const raw = markdown.slice(start, j).trim();
        if (raw) targets.push(raw);
      }
    }
    i += 1;
  }

  return targets;
}
