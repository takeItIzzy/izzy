import { useState } from 'react';
import { Loader2, Play, RotateCcw, RotateCw, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useVideoPlayerController } from './useVideoPlayerController';
import { VideoControlBar } from './VideoControlBar';
import { formatIdleMetaBadge, type MediaVideoPlayerProps } from './videoPlayerTypes';

/**
 * Custom L2 video player with zero native `controls`, poster idle state,
 * remote transcode waiting escape hatch (`播原画`), double-tap feedback overlay,
 * and frosted floating `VideoControlBar`.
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
  const posterFailed =
    uiStateOverride?.posterFailed ?? Boolean(posterUrl && failedPosterUrl === posterUrl);
  const showPosterImg = Boolean(posterUrl && !posterFailed);
  const metaBadge = formatIdleMetaBadge(
    controller.duration > 0 ? controller.duration : durationSec,
    controller.originalSizeBytes,
  );
  const showControlBar = controller.status !== 'idle' && controller.status !== 'preparing';

  return (
    <div
      ref={controller.setContainerNode}
      tabIndex={0}
      data-media-video-player="true"
      data-player-status={controller.status}
      data-player-quality={controller.quality}
      onPointerMove={controller.revealControls}
      onPointerDown={controller.handleSurfacePointerDown}
      onFocusCapture={controller.revealControls}
      onKeyDown={controller.handleKeyDown}
      onClick={controller.handleSurfaceClick}
      className={cn(
        '@container group/player relative flex touch-manipulation items-center justify-center overflow-hidden bg-media-scrim outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
        fillHeight
          ? 'h-full max-h-full w-full max-w-full min-h-0 min-w-0 rounded-lg'
          : cn('aspect-video w-full', compact ? 'max-h-[320px]' : 'max-h-[520px]'),
        className,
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
        onCanPlay={controller.videoEvents.onCanPlay}
        onPlaying={controller.videoEvents.onPlaying}
        onEnded={controller.videoEvents.onEnded}
        onError={controller.videoEvents.onError}
        className={cn(
          'block h-full max-h-full w-full max-w-full min-h-0 min-w-0 object-contain',
          videoClassName,
        )}
      />

      {controller.status === 'idle' ? (
        <div
          data-video-idle-overlay="true"
          className="absolute inset-0 z-10 flex items-center justify-center bg-media-scrim"
        >
          {showPosterImg && posterUrl ? (
            <img
              src={posterUrl}
              alt={title ?? ''}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setFailedPosterUrl(posterUrl)}
              className="pointer-events-none block h-full w-full object-contain select-none"
            />
          ) : null}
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
            className="absolute size-12 touch-manipulation rounded-full border border-border-strong/60 bg-popover/90 text-popover-foreground shadow-popover backdrop-blur-md hover:bg-popover"
          >
            <Play className="ml-0.5 size-5 fill-current" />
          </Button>
          {metaBadge ? (
            <span
              data-video-meta-badge="true"
              className="pointer-events-none absolute right-2.5 bottom-2.5 rounded-full border border-border/80 bg-popover/90 px-2 py-0.5 font-mono text-[11px] font-medium text-popover-foreground shadow-popover backdrop-blur-md tabular-nums"
            >
              {metaBadge}
            </span>
          ) : null}
        </div>
      ) : null}

      {controller.status === 'preparing' ? (
        <div
          data-video-preparing-overlay="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-20 flex items-center justify-center bg-media-scrim/75 p-3 backdrop-blur-xs"
        >
          <div className="flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-border bg-popover/95 px-3.5 py-2.5 text-popover-foreground shadow-popover backdrop-blur-md">
            <div className="flex items-center gap-2 text-[12.5px] font-medium">
              <Loader2 className="size-4 shrink-0 text-primary motion-safe:animate-spin" />
              <span>正在优化流畅版…</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-video-play-original="true"
              onClick={(e) => {
                e.stopPropagation();
                controller.playOriginalNow();
              }}
              className="h-7 shrink-0 touch-manipulation rounded-full px-2.5 text-[11.5px] font-medium text-foreground"
            >
              播原画
            </Button>
          </div>
        </div>
      ) : null}

      {controller.status === 'loading' ? (
        <div
          data-video-loading-overlay="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
        >
          <span className="flex size-10 items-center justify-center rounded-full border border-border/80 bg-popover/90 text-popover-foreground shadow-popover backdrop-blur-md">
            <Loader2 className="size-4 text-primary motion-safe:animate-spin" />
          </span>
        </div>
      ) : null}

      {controller.status === 'error' ? (
        <div
          data-video-error-overlay="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-15 flex items-center justify-center bg-media-scrim/75 p-3 backdrop-blur-xs"
        >
          <div className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border border-border bg-popover/95 px-3.5 py-2.5 text-popover-foreground shadow-popover backdrop-blur-md">
            <VideoOff className="size-4 shrink-0 text-destructive" />
            {title ? (
              <span className="max-w-[14rem] truncate text-[12px] font-medium">{title}</span>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="icon-xs"
              aria-label="重试"
              data-video-retry="true"
              onClick={(e) => {
                e.stopPropagation();
                controller.play();
              }}
              className="size-7 shrink-0 touch-manipulation rounded-full"
            >
              <RotateCw className="size-3.5" />
            </Button>
            {controller.quality === 'preview' && controller.canSwitchQuality ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-video-play-original="true"
                onClick={(e) => {
                  e.stopPropagation();
                  controller.playOriginalNow();
                }}
                className="h-7 shrink-0 touch-manipulation rounded-full px-2.5 text-[11.5px] font-medium"
              >
                播原画
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {controller.seekFeedback ? (
        <div
          key={controller.seekFeedback.nonce}
          data-video-seek-feedback={controller.seekFeedback.direction}
          className={cn(
            'pointer-events-none absolute top-1/2 z-20 flex -translate-y-1/2 items-center gap-1 rounded-full border border-border/80 bg-popover/90 px-3 py-1.5 font-mono text-[12px] font-semibold text-popover-foreground shadow-popover backdrop-blur-md tabular-nums',
            controller.seekFeedback.direction === 'backward' ? 'left-[14%]' : 'right-[14%]',
          )}
        >
          {controller.seekFeedback.direction === 'backward' ? (
            <RotateCcw className="size-3.5 text-primary" />
          ) : (
            <RotateCw className="size-3.5 text-primary" />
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
}
