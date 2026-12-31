import type { ArtifactMediaMetaResponse, MediaCapabilities } from '@izzy/shared';
import { getDesktopBridge } from '@/api/desktopBridge';
import { MOBILE_MAX_WIDTH } from './viewportMode';

export type AssetImageFormat = 'webp';
export type AssetVideoQuality = 'preview';

export interface ResolveAssetUrlOptions {
  readonly thumbWidth?: number;
  readonly format?: AssetImageFormat;
  readonly quality?: AssetVideoQuality;
}

export type DetailImageWidth = 720 | 1080 | 1600;

export interface ResolvedDetailImage {
  readonly rawUrl: string;
  readonly previewUrl?: string;
  readonly allowLoadOriginal: boolean;
}

export const MOBILE_CAROUSEL_NEIGHBOR_WIDTH = 480;
export const VIDEO_POSTER_CARD_WIDTH = 480;

const ARTIFACT_OR_PREVIEW_RAW_RE = /^\/api\/(?:artifacts|local-preview)\/.+\/raw$/;

export function isRemoteMediaMode(): boolean {
  return getDesktopBridge() === null;
}

export function resolveDetailImageWidth(
  viewportWidth: number,
  devicePixelRatio: number,
  isMobile: boolean,
): DetailImageWidth {
  const safeWidth =
    Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : isMobile ? 390 : 1280;
  const safeDpr =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? Math.min(devicePixelRatio, 2) : 1;
  const effectivePx = safeWidth * safeDpr;
  if (isMobile) {
    return effectivePx <= 720 ? 720 : 1080;
  }
  return effectivePx <= 1080 ? 1080 : 1600;
}

export function getCurrentDetailImageWidth(isMobile?: boolean): DetailImageWidth {
  const fallbackWidth = isMobile ? 390 : 1280;
  const viewportWidth =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth
      : fallbackWidth;
  const dpr =
    typeof window !== 'undefined' &&
    Number.isFinite(window.devicePixelRatio) &&
    window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  const mobile = isMobile ?? viewportWidth <= MOBILE_MAX_WIDTH;
  return resolveDetailImageWidth(viewportWidth, dpr, mobile);
}

export function formatResolvedAssetUrl(
  baseUrl: string,
  token: string,
  relativePath: string,
  options?: ResolveAssetUrlOptions,
): string {
  if (!relativePath || /^(?:https?:|blob:|data:)/i.test(relativePath)) {
    return relativePath;
  }
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!relativePath.startsWith('/api/')) {
    return `${cleanBase}${relativePath}`;
  }
  const params: string[] = [];
  const thumbWidth = options?.thumbWidth;
  if (thumbWidth && Number.isFinite(thumbWidth) && thumbWidth > 0) {
    params.push(`w=${Math.round(thumbWidth)}`);
  }
  if (options?.format === 'webp') {
    params.push('fmt=webp');
  }
  if (options?.quality === 'preview') {
    params.push('quality=preview');
  }
  if (token) {
    params.push(`token=${encodeURIComponent(token)}`);
  }
  const querySuffix =
    params.length > 0 ? `${relativePath.includes('?') ? '&' : '?'}${params.join('&')}` : '';
  return `${cleanBase}${relativePath}${querySuffix}`;
}

function deriveArtifactRawEndpoint(rawUrl: string, suffix: 'poster' | 'media-meta'): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!ARTIFACT_OR_PREVIEW_RAW_RE.test(pathOnly)) {
    return null;
  }
  return `${pathOnly.slice(0, -'/raw'.length)}/${suffix}`;
}

export function buildVideoPosterPath(rawUrl: string, thumbWidth?: number): string | null {
  const basePath = deriveArtifactRawEndpoint(rawUrl, 'poster');
  if (!basePath) return null;
  if (thumbWidth !== undefined && Number.isFinite(thumbWidth) && thumbWidth > 0) {
    return `${basePath}?w=${Math.round(thumbWidth)}`;
  }
  return basePath;
}

export function buildMediaMetaPath(rawUrl: string): string | null {
  return deriveArtifactRawEndpoint(rawUrl, 'media-meta');
}

export function isPassthroughImageMime(mimeType: string | undefined): boolean {
  if (!mimeType) return false;
  const normalized = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return normalized === 'image/svg+xml' || normalized === 'image/gif';
}

export type ResolveAssetUrlFn = (relativePath: string, options?: ResolveAssetUrlOptions) => string;

export function resolveRemoteDetailImageUrl(
  rawApiPath: string,
  resolveAssetUrl: ResolveAssetUrlFn,
  opts: {
    readonly isRemote: boolean;
    readonly width: number;
    readonly mimeType?: string;
  },
): ResolvedDetailImage {
  const rawUrl = resolveAssetUrl(rawApiPath);
  if (!opts.isRemote || isPassthroughImageMime(opts.mimeType)) {
    return { rawUrl, allowLoadOriginal: false };
  }
  const previewUrl = resolveAssetUrl(rawApiPath, { thumbWidth: opts.width, format: 'webp' });
  if (!previewUrl || previewUrl === rawUrl) {
    return { rawUrl, allowLoadOriginal: false };
  }
  return { rawUrl, previewUrl, allowLoadOriginal: true };
}

export type GetMediaMetaFn = (
  urlPath: string,
  signal?: AbortSignal,
) => Promise<ArtifactMediaMetaResponse>;

export type FetchMediaMetaFn = (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;

export interface ResolvedVideoDelivery {
  readonly isRemote: boolean;
  readonly rawUrl: string;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly fetchMediaMeta?: FetchMediaMetaFn;
}

export function resolveVideoPosterAssetUrl(
  rawUrl: string,
  resolveAssetUrl: ResolveAssetUrlFn,
  mediaCapabilities?: MediaCapabilities | null,
  thumbWidth = VIDEO_POSTER_CARD_WIDTH,
): string | undefined {
  if (mediaCapabilities?.videoPoster === false) {
    return undefined;
  }
  const posterPath = buildVideoPosterPath(rawUrl, thumbWidth);
  if (!posterPath) return undefined;
  return resolveAssetUrl(posterPath, { format: 'webp' });
}

export function resolveVideoDelivery(
  rawApiPath: string,
  resolveAssetUrl: ResolveAssetUrlFn,
  opts: {
    readonly isRemote: boolean;
    readonly mediaCapabilities?: MediaCapabilities | null;
    readonly getMediaMeta?: GetMediaMetaFn;
    readonly posterWidth?: number;
  },
): ResolvedVideoDelivery {
  const rawUrl = resolveAssetUrl(rawApiPath);
  const posterUrl = resolveVideoPosterAssetUrl(
    rawApiPath,
    resolveAssetUrl,
    opts.mediaCapabilities,
    opts.posterWidth,
  );
  if (!opts.isRemote) {
    return {
      isRemote: false,
      rawUrl,
      ...(posterUrl ? { posterUrl } : {}),
    };
  }
  const metaPath = buildMediaMetaPath(rawApiPath);
  const candidatePreviewUrl =
    metaPath !== null && opts.mediaCapabilities?.videoPreview !== false
      ? resolveAssetUrl(rawApiPath, { quality: 'preview' })
      : undefined;
  const previewStreamUrl =
    candidatePreviewUrl && candidatePreviewUrl !== rawUrl ? candidatePreviewUrl : undefined;
  const getMediaMeta = opts.getMediaMeta;
  const fetchMediaMeta: FetchMediaMetaFn | undefined =
    metaPath && getMediaMeta
      ? async (signal) => {
          try {
            return await getMediaMeta(metaPath, signal);
          } catch {
            return null;
          }
        }
      : undefined;
  return {
    isRemote: true,
    rawUrl,
    ...(posterUrl ? { posterUrl } : {}),
    ...(previewStreamUrl ? { previewStreamUrl } : {}),
    ...(fetchMediaMeta ? { fetchMediaMeta } : {}),
  };
}
