import type { CaptureRectInput, WebElementRect } from '@izzy/shared';

/** Converts a rect relative to a nested web viewport into top-level host window CSS coordinates. */
export function translatePageRectToHost(
  viewportRect: Pick<DOMRect, 'left' | 'top'>,
  pageRect: WebElementRect,
): WebElementRect {
  return {
    x: viewportRect.left + pageRect.x,
    y: viewportRect.top + pageRect.y,
    width: pageRect.width,
    height: pageRect.height,
  };
}

/** Expands an element rect with surrounding context padding, clamped strictly inside viewport bounds. */
export function computePaddedCropRect(
  elementRect: WebElementRect,
  viewportSize: { readonly width: number; readonly height: number },
  padding = 96,
): CaptureRectInput {
  const vw = Math.max(1, viewportSize.width);
  const vh = Math.max(1, viewportSize.height);
  const x = Math.max(0, Math.floor(elementRect.x - padding));
  const y = Math.max(0, Math.floor(elementRect.y - padding));
  const right = Math.min(vw, Math.ceil(elementRect.x + elementRect.width + padding));
  const bottom = Math.min(vh, Math.ceil(elementRect.y + elementRect.height + padding));
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

/** Normalizes a page URL for pin matching so hash-free route matches ignore transient fragments. */
export function normalizeAnnotatorUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return trimmed;
  }
}

const SIGNED_PREVIEW_PATH_RE = /^\/preview\/(?:artifacts|local)\//;
const MAX_TARGET_LABEL_CHARS = 44;

export interface WebAnnotationSourceDisplay {
  readonly primary: string;
  readonly secondary?: string;
}

export interface WebAnnotationTargetSummary {
  readonly label: string;
  readonly isCode: boolean;
}

/**
 * Formats a concise human-readable source heading without exposing internal signed preview tokens.
 */
export function formatWebAnnotationSourceDisplay(
  source:
    | { readonly kind: 'browser'; readonly url: string; readonly title: string }
    | { readonly kind: 'artifact_html'; readonly title: string }
    | { readonly kind: 'ephemeral_html'; readonly title: string },
): WebAnnotationSourceDisplay {
  if (source.kind !== 'browser') {
    return { primary: source.title };
  }
  const title = source.title.trim();
  try {
    const parsed = new URL(source.url);
    const host = parsed.host;
    if (title) {
      return host ? { primary: title, secondary: host } : { primary: title };
    }
    if (SIGNED_PREVIEW_PATH_RE.test(parsed.pathname)) {
      const lastSeg = parsed.pathname.split('/').filter(Boolean).at(-1);
      let decoded = lastSeg ?? '';
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // Keep raw segment if malformed
      }
      const primary = decoded || host || source.url;
      return host && primary !== host ? { primary, secondary: host } : { primary };
    }
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return { primary: `${host}${path}` || source.url };
  } catch {
    return { primary: title || source.url };
  }
}

/**
 * Returns a readable single-line element summary, preferring excerpt text over CSS selectors.
 */
export function formatWebAnnotationTargetSummary(anchor: {
  readonly tagName: string;
  readonly selector: string;
  readonly textExcerpt: string;
}): WebAnnotationTargetSummary {
  const cleanText = anchor.textExcerpt.replace(/\s+/g, ' ').trim();
  if (cleanText) {
    const clipped =
      cleanText.length > MAX_TARGET_LABEL_CHARS
        ? `${cleanText.slice(0, MAX_TARGET_LABEL_CHARS - 1)}…`
        : cleanText;
    return { label: clipped, isCode: false };
  }
  return { label: anchor.selector || `<${anchor.tagName}>`, isCode: true };
}

/** Produces a compact display label for a WebAnnotationSource. */
export function formatWebAnnotationSourceLabel(
  source:
    | { readonly kind: 'browser'; readonly url: string; readonly title: string }
    | { readonly kind: 'artifact_html'; readonly title: string }
    | { readonly kind: 'ephemeral_html'; readonly title: string },
): string {
  if (source.kind === 'browser') {
    try {
      const parsed = new URL(source.url);
      const path = parsed.pathname === '/' ? '' : parsed.pathname;
      return `内置浏览器 · ${parsed.host}${path}`;
    } catch {
      return `内置浏览器 · ${source.title || source.url}`;
    }
  }
  return `HTML 产物 · ${source.title}`;
}
