import { useCallback, useEffect, useRef, useState } from 'react';

export type OriginalImageStatus = 'preview' | 'loading' | 'loaded';

export interface UseOnDemandOriginalImageOptions {
  readonly previewUrl?: string;
  readonly originalUrl: string;
  readonly allowLoadOriginal?: boolean;
  readonly controlledState?: OriginalImageStatus;
  readonly onRequestOriginal?: () => void;
}

export interface UseOnDemandOriginalImageResult {
  readonly displayUrl: string;
  readonly status: OriginalImageStatus;
  readonly isShowingOriginal: boolean;
  readonly isLoadingOriginal: boolean;
  readonly showOriginalButton: boolean;
  readonly requestOriginal: () => void;
}

/**
 * Pure DOM state coordinator for preview-to-original image upgrades.
 * Tracks loaded/loading state by `originalUrl` so preview resolution upgrades
 * never discard an already-fetched original image.
 */
export function useOnDemandOriginalImage({
  previewUrl,
  originalUrl,
  allowLoadOriginal = false,
  controlledState,
  onRequestOriginal,
}: UseOnDemandOriginalImageOptions): UseOnDemandOriginalImageResult {
  const preloadImgRef = useRef<HTMLImageElement | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [loadingUrl, setLoadingUrl] = useState<string | null>(null);

  const hasDistinctPreview = Boolean(
    allowLoadOriginal && previewUrl && originalUrl && previewUrl !== originalUrl,
  );

  useEffect(() => {
    return () => {
      if (preloadImgRef.current) {
        preloadImgRef.current.onload = null;
        preloadImgRef.current.onerror = null;
        preloadImgRef.current = null;
      }
      setLoadingUrl((prev) => (prev === originalUrl ? null : prev));
    };
  }, [originalUrl]);

  const status: OriginalImageStatus = !hasDistinctPreview
    ? 'loaded'
    : controlledState !== undefined
      ? controlledState
      : loadedUrl === originalUrl
        ? 'loaded'
        : loadingUrl === originalUrl
          ? 'loading'
          : 'preview';

  const displayUrl = hasDistinctPreview
    ? status === 'loaded'
      ? originalUrl
      : previewUrl!
    : (previewUrl ?? originalUrl);

  const isShowingOriginal = displayUrl === originalUrl;
  const showOriginalButton = hasDistinctPreview && status !== 'loaded';
  const isLoadingOriginal = hasDistinctPreview && status === 'loading';

  const requestOriginal = useCallback(() => {
    if (!hasDistinctPreview || !originalUrl) return;
    onRequestOriginal?.();
    if (controlledState !== undefined) return;
    if (loadedUrl === originalUrl || loadingUrl === originalUrl) return;

    if (typeof Image === 'undefined') {
      setLoadedUrl(originalUrl);
      return;
    }

    if (preloadImgRef.current) {
      preloadImgRef.current.onload = null;
      preloadImgRef.current.onerror = null;
      preloadImgRef.current = null;
    }

    const targetUrl = originalUrl;
    setLoadingUrl(targetUrl);

    const preloader = new Image();
    preloader.decoding = 'async';
    preloadImgRef.current = preloader;

    preloader.onload = () => {
      if (preloadImgRef.current === preloader) {
        preloadImgRef.current = null;
      }
      setLoadingUrl((prev) => (prev === targetUrl ? null : prev));
      setLoadedUrl(targetUrl);
    };
    preloader.onerror = () => {
      if (preloadImgRef.current === preloader) {
        preloadImgRef.current = null;
      }
      setLoadingUrl((prev) => (prev === targetUrl ? null : prev));
    };
    preloader.src = targetUrl;
  }, [controlledState, hasDistinctPreview, loadedUrl, loadingUrl, onRequestOriginal, originalUrl]);

  return {
    displayUrl,
    status,
    isShowingOriginal,
    isLoadingOriginal,
    showOriginalButton,
    requestOriginal,
  };
}
