import { useState, type CSSProperties } from 'react';
import { Loader2, Play, RotateCcw, RotateCw, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useVideoPlayerController } from './useVideoPlayerController';
import { VideoControlBar } from './VideoControlBar';
import { resolveVideoAspectRatio } from './videoPlayerInteraction';
import { formatIdleMetaBadge, type MediaVideoPlayerProps } from './videoPlayerTypes';

const GLASS_SURFACE =
  'border border-[var(--ds-player-glass-border)] bg-[var(--ds-player-glass-bg)] text-[var(--ds-player-fg)] shadow-[var(--ds-player-glass-shadow)] backdrop-blur-md';

/**
 * Custom L2 video player with zero native `controls`, theme-aligned aspect-fitted stage,
 * dual-theme frosted glass HUD, lightweight spinner for `preparing`/`loading`,
 * and quality switching unified in `VideoControlBar`.
 */
export function MediaVideoPlayer({
  src,
  title,
  posterUrl,
  previewStreamUrl,
  isRemote = false,
  sizeBytes,
  durationSec,
  previewSizeBytes,
  active,
  autoPlay = false,
  compact = false,
  fillHeight = false,
  className,
  videoClassName,
  fetchMediaMeta,
  uiStateOverride,
  onStatusChange,
  onQualityChange,
}: MediaVideoPlayerProps) {
  const controller = useVideoPlayerController({
    src,
    previewStreamUrl,
    isRemote,
    sizeBytes,
    durationSec,
    previewSizeBytes,
    active,
    autoPlay,
    compact,
    fetchMediaMeta,
    uiStateOverride,
    onStatusChange,
    onQualityChange,
  });

  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const [posterDims, setPosterDims] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  const posterFailed =
    uiStateOverride?.posterFailed ?? Boolean(posterUrl && failedPosterUrl === posterUrl);
  const showPosterImg = Boolean(posterUrl && !posterFailed);
  const showPosterLayer =
    controller.status === 'idle' || (controller.status === 'preparing' && showPosterImg);
  const aspectRatio = resolveVideoAspectRatio(
    controller.intrinsicDimensions,
    posterDims?.url === posterUrl ? posterDims : null,
  );
  const metaBadge = formatIdleMetaBadge(
    controller.duration > 0 ? controller.duration : durationSec,
    controller.originalSizeBytes,
  );
  const showControlBar = controller.status !== 'idle';
  const showSpinner = controller.status === 'preparing' || controller.status === 'loading';

  const containerStyle: CSSProperties | undefined = controller.isFullscreen
    ? undefined
    : fillHeight
      ? ({
          '--video-aspect': String(aspectRatio),
          width: 'min(100cqw, max(min(100cqw, 320px), calc(100cqh * var(--video-aspect))))',
          height: 'min(100cqh, calc(100cqw / var(--video-aspect)))',
        } as CSSProperties)
      : { aspectRatio: String(aspectRatio) };

  const playerNode = (
    <div
      ref={controller.setContainerNode}
      tabIndex={0}
      data-media-video-player="true"
      data-player-status={controller.status}
      data-player-quality={controller.quality}
      style={containerStyle}
      onPointerMove={controller.handleSurfacePointerMove}
      onPointerDown={controller.handleSurfacePointerDown}
      onFocusCapture={controller.revealControls}
      onKeyDown={controller.handleKeyDown}
      onClick={controller.handleSurfaceClick}
      className={cn(
        '@container group/player relative flex touch-manipulation items-center justify-center overflow-hidden outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
        controller.isFullscreen
          ? 'h-full w-full max-h-none max-w-none rounded-none border-0 bg-[var(--ds-player-fullscreen-bg)] shadow-none'
          : cn(
              fillHeight
                ? 'min-h-0 min-w-0 max-h-full max-w-full bg-[var(--ds-player-stage-bg)] rounded-xl border border-border shadow-card'
                : cn(
                    'w-full max-w-full bg-[var(--ds-player-stage-bg)]',
                    compact ? 'max-h-[320px]' : 'max-h-[520px]',
                  ),
              className,
            ),
      )}
    >
      <video
        ref={controller.videoRef}
        src={controller.videoSrc}
        poster={controller.status !== 'idle' && showPosterImg ? posterUrl : undefined}
        playsInline
        autoPlay={controller.shouldAutoPlay}
        preload={controller.preload}
        muted={controller.muted}
        width={compact ? 640 : undefined}
        height={compact ? 360 : undefined}
        onLoadedMetadata={controller.videoEvents.onLoadedMetadata}
        onDurationChange={controller.videoEvents.onDurationChange}
        onTimeUpdate={controller.videoEvents.onTimeUpdate}
        onSeeked={controller.videoEvents.onSeeked}
        onProgress={controller.videoEvents.onProgress}
        onPlay={controller.videoEvents.onPlay}
        onPause={controller.videoEvents.onPause}
        onWaiting={controller.videoEvents.onWaiting}
        onStalled={controller.videoEvents.onStalled}
        onCanPlay={controller.videoEvents.onCanPlay}
        onPlaying={controller.videoEvents.onPlaying}
        onEnded={controller.videoEvents.onEnded}
        onError={controller.videoEvents.onError}
        className={cn(
          'block h-full max-h-full w-full max-w-full min-h-0 min-w-0 object-contain',
          videoClassName,
        )}
      />

      {showPosterLayer ? (
        <div
          data-video-idle-overlay={controller.status === 'idle' ? 'true' : undefined}
          className={cn(
            'absolute inset-0 z-10 flex items-center justify-center bg-[var(--ds-player-stage-bg)]',
            controller.status === 'idle' && 'cursor-pointer',
          )}
        >
          {showPosterImg && posterUrl ? (
            <img
              src={posterUrl}
              alt={title ?? ''}
              loading="lazy"
              decoding="async"
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setPosterDims({
                    url: posterUrl,
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
              onError={() => setFailedPosterUrl(posterUrl)}
              className="pointer-events-none block h-full w-full object-contain select-none"
            />
          ) : null}
          {controller.status === 'idle' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-circle"
                aria-label="播放"
                data-video-idle-play="true"
                onClick={(e) => {
                  e.stopPropagation();
                  controller.play();
                }}
                className={cn(
                  GLASS_SURFACE,
                  'absolute size-12 touch-manipulation rounded-full transition-transform hover:scale-105 hover:bg-[var(--ds-player-glass-bg)] hover:text-[var(--ds-player-fg)] hover:brightness-105',
                )}
              >
                <Play className="ml-0.5 size-5 fill-current" />
              </Button>
              {metaBadge ? (
                <span
                  data-video-meta-badge="true"
                  className={cn(
                    'pointer-events-none absolute right-2.5 bottom-2.5 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums',
                    GLASS_SURFACE,
                  )}
                >
                  {metaBadge}
                </span>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {showSpinner ? (
        <div
          data-video-loading-overlay="true"
          data-loading-phase={controller.status}
          className="pointer-events-none absolute inset-0 z-15 flex items-center justify-center"
        >
          <span
            className={cn('flex size-10 items-center justify-center rounded-full', GLASS_SURFACE)}
          >
            <Loader2 className="size-4 text-[var(--ds-player-accent)] motion-safe:animate-spin" />
          </span>
        </div>
      ) : null}

      {controller.status === 'error' ? (
        <div
          data-video-error-overlay="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-15 flex items-center justify-center bg-[var(--ds-player-stage-bg)]/60 p-3 backdrop-blur-xs"
        >
          <div
            className={cn(
              'flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl px-3.5 py-2',
              GLASS_SURFACE,
            )}
          >
            <VideoOff className="size-4 shrink-0 text-destructive" />
            {title ? (
              <span className="max-w-[14rem] truncate text-[12px] font-medium">{title}</span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="重试"
              data-video-retry="true"
              onClick={(e) => {
                e.stopPropagation();
                controller.play();
              }}
              className="size-7 shrink-0 touch-manipulation rounded-full border border-[var(--ds-player-glass-border)] bg-[var(--ds-player-pill-bg)] text-[var(--ds-player-fg)] hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)]"
            >
              <RotateCw className="size-3.5" />
            </Button>
          </div>
        </div>
      ) : null}

      {controller.seekFeedback ? (
        <div
          key={controller.seekFeedback.nonce}
          data-video-seek-feedback={controller.seekFeedback.direction}
          className={cn(
            'pointer-events-none absolute top-1/2 z-20 flex -translate-y-1/2 items-center gap-1 rounded-full px-3 py-1.5 font-mono text-[12px] font-semibold tabular-nums',
            GLASS_SURFACE,
            controller.seekFeedback.direction === 'backward' ? 'left-[14%]' : 'right-[14%]',
          )}
        >
          {controller.seekFeedback.direction === 'backward' ? (
            <RotateCcw className="size-3.5 text-[var(--ds-player-accent)]" />
          ) : (
            <RotateCw className="size-3.5 text-[var(--ds-player-accent)]" />
          )}
          <span>{controller.seekFeedback.label}</span>
        </div>
      ) : null}

      {showControlBar ? (
        <VideoControlBar
          visible={controller.controlsVisible}
          isPlaying={controller.status === 'playing'}
          currentTime={controller.currentTime}
          duration={controller.duration}
          bufferedEnd={controller.bufferedEnd}
          muted={controller.muted}
          playbackRate={controller.playbackRate}
          quality={controller.quality}
          canSwitchQuality={controller.canSwitchQuality}
          previewSizeBytes={controller.previewSizeBytes}
          originalSizeBytes={controller.originalSizeBytes}
          isFullscreen={controller.isFullscreen}
          popoverContainer={controller.isFullscreen ? controller.containerEl : undefined}
          initialRateOpen={uiStateOverride?.rateMenuOpen}
          initialQualityOpen={uiStateOverride?.qualityMenuOpen}
          onTogglePlay={controller.togglePlay}
          onSeekBy={controller.seekBy}
          onSeekTo={controller.seekTo}
          onToggleMute={controller.toggleMute}
          onSelectPlaybackRate={controller.setPlaybackRate}
          onSelectQuality={controller.setQuality}
          onToggleFullscreen={controller.toggleFullscreen}
          onInteract={controller.revealControls}
          onMenuOpenChange={controller.setControlsPinned}
        />
      ) : null}
    </div>
  );

  if (!fillHeight) {
    return playerNode;
  }

  return (
    <div
      data-video-stage="true"
      className="flex h-full w-full min-h-0 min-w-0 items-center justify-center [container-type:size]"
    >
      {playerNode}
    </div>
  );
}
