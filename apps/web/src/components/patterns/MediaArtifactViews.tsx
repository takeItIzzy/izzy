import { useRef, useState } from 'react';
import type { ArtifactMediaMetaResponse, ArtifactMeta } from '@izzy/shared';
import { ImageOff, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { LightboxItem } from './MediaLightbox';
import { OriginalImageButton } from './OriginalImageButton';
import { useOnDemandOriginalImage, type OriginalImageStatus } from './useOnDemandOriginalImage';
import { MediaVideoPlayer, type VideoPlayerUiStateOverride } from './video';

export interface ImageArtifactViewProps {
  artifact: Pick<ArtifactMeta, 'title' | 'rawUrl'> & { readonly sizeBytes?: number };
  previewUrl?: string;
  lightboxPreviewUrl?: string;
  sizeBytes?: number;
  allowLoadOriginal?: boolean;
  originalState?: OriginalImageStatus;
  onRequestOriginal?: () => void;
  compact?: boolean;
  framed?: boolean;
  fillHeight?: boolean;
  onPreview?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}

/**
 * Image artifact frame with click-to-zoom lightbox trigger and load-error fallback.
 */
export function ImageArtifactView({
  artifact,
  previewUrl,
  lightboxPreviewUrl,
  sizeBytes,
  allowLoadOriginal = false,
  originalState,
  onRequestOriginal,
  compact = false,
  framed = true,
  fillHeight = false,
  onPreview,
}: ImageArtifactViewProps) {
  const url = artifact.rawUrl;
  const effectiveSizeBytes = sizeBytes ?? artifact.sizeBytes;
  const imgRef = useRef<HTMLImageElement>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { displayUrl, isShowingOriginal, isLoadingOriginal, showOriginalButton, requestOriginal } =
    useOnDemandOriginalImage({
      previewUrl,
      originalUrl: url,
      allowLoadOriginal,
      controlledState: originalState,
      onRequestOriginal,
    });
  const hasError = failedUrl === displayUrl;

  const triggerPreview = () => {
    if (!onPreview) return;
    const img = imgRef.current;
    const candidateLightboxPreviewUrl = isShowingOriginal
      ? undefined
      : (lightboxPreviewUrl ?? (allowLoadOriginal ? previewUrl : undefined));
    const nextLightboxPreviewUrl =
      candidateLightboxPreviewUrl && candidateLightboxPreviewUrl !== url
        ? candidateLightboxPreviewUrl
        : undefined;
    onPreview(
      {
        title: artifact.title,
        url,
        ...(nextLightboxPreviewUrl ? { previewUrl: nextLightboxPreviewUrl } : {}),
        ...(effectiveSizeBytes !== undefined ? { sizeBytes: effectiveSizeBytes } : {}),
        naturalWidth: img?.naturalWidth || undefined,
        naturalHeight: img?.naturalHeight || undefined,
      },
      img,
    );
  };

  if (hasError) {
    return (
      <div
        className={cn(
          'flex items-center gap-2 bg-background text-[12px] text-muted-foreground',
          fillHeight
            ? cn(
                'min-h-0 flex-1 justify-center p-4',
                framed && 'rounded-xl border border-border shadow-card',
              )
            : framed
              ? 'rounded-xl border border-border px-3 py-4 shadow-card'
              : 'px-3.5 py-4',
        )}
      >
        <ImageOff className="size-4 shrink-0" />
        <span className="truncate">{artifact.title}</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'group relative bg-background',
        fillHeight ? 'flex min-h-0 flex-1 items-center justify-center overflow-clip p-4' : 'p-3',
        framed && 'overflow-hidden rounded-xl border border-border shadow-card',
      )}
    >
      <img
        ref={imgRef}
        src={displayUrl}
        alt={artifact.title}
        loading="lazy"
        decoding="async"
        onClick={onPreview ? triggerPreview : undefined}
        onError={() => setFailedUrl(displayUrl)}
        className={cn(
          'block h-auto w-auto max-w-full rounded-lg object-contain',
          onPreview && 'cursor-zoom-in',
          fillHeight
            ? 'max-h-full min-h-0 min-w-0'
            : cn('mx-auto', compact ? 'max-h-[300px]' : 'max-h-[540px]'),
        )}
      />
      {showOriginalButton || onPreview ? (
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5">
          {onPreview ? (
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              title="放大"
              aria-label="放大"
              onClick={triggerPreview}
              className="bg-card/90 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Maximize2 className="size-3.5" />
            </Button>
          ) : null}
          {showOriginalButton ? (
            <OriginalImageButton
              sizeBytes={effectiveSizeBytes}
              loading={isLoadingOriginal}
              onClick={requestOriginal}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface VideoPlaybackController {
  currentTime: number;
  readonly readyState: number;
  play(): Promise<void> | void;
  pause(): void;
}

export function syncVideoPlayback(
  video: VideoPlaybackController,
  options: { readonly active?: boolean; readonly autoPlay?: boolean },
): void {
  if (options.active === false) {
    video.pause();
    return;
  }
  if (options.autoPlay && options.active) {
    if (video.readyState > 0 && video.currentTime > 0) {
      video.currentTime = 0;
    }
    const playResult = video.play();
    if (playResult && typeof playResult.catch === 'function') {
      playResult.catch(() => {
        /* ignore autoplay policy or abort rejection */
      });
    }
  }
}

export interface VideoArtifactViewProps {
  artifact: Pick<ArtifactMeta, 'rawUrl'> & {
    readonly title?: string;
    readonly sizeBytes?: number;
  };
  compact?: boolean;
  framed?: boolean;
  fillHeight?: boolean;
  active?: boolean;
  autoPlay?: boolean;
  isRemote?: boolean;
  posterUrl?: string;
  previewStreamUrl?: string;
  sizeBytes?: number;
  durationSec?: number;
  previewSizeBytes?: number;
  fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  uiStateOverride?: VideoPlayerUiStateOverride;
}

/**
 * Video artifact player wrapped in a media frame, delegating playback UI to `MediaVideoPlayer`.
 */
export function VideoArtifactView({
  artifact,
  compact = false,
  framed = true,
  fillHeight = false,
  active,
  autoPlay = false,
  isRemote = false,
  posterUrl,
  previewStreamUrl,
  sizeBytes,
  durationSec,
  previewSizeBytes,
  fetchMediaMeta,
  uiStateOverride,
}: VideoArtifactViewProps) {
  const effectiveSizeBytes = sizeBytes ?? artifact.sizeBytes;
  const effectiveAutoPlay = isRemote ? false : autoPlay;

  return (
    <div
      className={cn(
        fillHeight
          ? 'flex min-h-0 flex-1 items-center justify-center overflow-clip bg-background p-4'
          : 'overflow-hidden bg-media-scrim',
        framed && 'rounded-xl border border-border',
      )}
    >
      <MediaVideoPlayer
        src={artifact.rawUrl}
        title={artifact.title}
        posterUrl={posterUrl}
        previewStreamUrl={previewStreamUrl}
        isRemote={isRemote}
        sizeBytes={effectiveSizeBytes}
        durationSec={durationSec}
        previewSizeBytes={previewSizeBytes}
        active={active}
        autoPlay={effectiveAutoPlay}
        compact={compact}
        fillHeight={fillHeight}
        fetchMediaMeta={fetchMediaMeta}
        uiStateOverride={uiStateOverride}
        className={fillHeight ? 'rounded-lg' : undefined}
      />
    </div>
  );
}
