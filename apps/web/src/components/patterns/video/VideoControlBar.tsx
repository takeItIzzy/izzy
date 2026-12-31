import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
} from 'react';
import { Check, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import {
  formatQualityLabel,
  formatVideoTime,
  VIDEO_PLAYBACK_RATES,
  type VideoPlaybackRate,
  type VideoQuality,
} from './videoPlayerTypes';

export interface VideoControlBarProps {
  readonly visible: boolean;
  readonly isPlaying: boolean;
  readonly currentTime: number;
  readonly duration: number;
  readonly bufferedEnd: number;
  readonly muted: boolean;
  readonly playbackRate: VideoPlaybackRate;
  readonly quality: VideoQuality;
  readonly canSwitchQuality: boolean;
  readonly previewSizeBytes?: number | null;
  readonly originalSizeBytes?: number | null;
  readonly isFullscreen: boolean;
  readonly popoverContainer?: HTMLElement | null;
  readonly initialRateOpen?: boolean;
  readonly initialQualityOpen?: boolean;
  readonly onTogglePlay: () => void;
  readonly onSeekBy: (deltaSec: number) => void;
  readonly onSeekTo: (timeSec: number) => void;
  readonly onToggleMute: () => void;
  readonly onSelectPlaybackRate: (rate: VideoPlaybackRate) => void;
  readonly onSelectQuality: (quality: VideoQuality) => void;
  readonly onToggleFullscreen: () => void;
  readonly onInteract: () => void;
  readonly onMenuOpenChange?: (open: boolean) => void;
}

function clampPct(value: number, total: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, (value / total) * 100));
}

function computeTimeFromPointer(rect: DOMRect, clientX: number, duration: number): number {
  if (rect.width <= 0 || !Number.isFinite(duration) || duration <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return ratio * duration;
}

export function VideoControlBar({
  visible,
  isPlaying,
  currentTime,
  duration,
  bufferedEnd,
  muted,
  playbackRate,
  quality,
  canSwitchQuality,
  previewSizeBytes,
  originalSizeBytes,
  isFullscreen,
  popoverContainer,
  initialRateOpen = false,
  initialQualityOpen = false,
  onTogglePlay,
  onSeekBy,
  onSeekTo,
  onToggleMute,
  onSelectPlaybackRate,
  onSelectQuality,
  onToggleFullscreen,
  onInteract,
  onMenuOpenChange,
}: VideoControlBarProps) {
  const scrubberRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [rateOpen, setRateOpen] = useState(initialRateOpen);
  const [qualityOpen, setQualityOpen] = useState(initialQualityOpen);

  const isScrubbing = scrubTime !== null;
  const displayTime = scrubTime ?? currentTime;
  const playedPct = clampPct(displayTime, duration);
  const bufferedPct = clampPct(bufferedEnd, duration);
  const currentTimeLabel = formatVideoTime(displayTime);
  const durationLabel = formatVideoTime(duration);

  const handleRateOpenChange = (open: boolean) => {
    const nextQualityOpen = open ? false : qualityOpen;
    setRateOpen(open);
    if (open) setQualityOpen(false);
    onMenuOpenChange?.(open || nextQualityOpen);
    onInteract();
  };

  const handleQualityOpenChange = (open: boolean) => {
    const nextRateOpen = open ? false : rateOpen;
    setQualityOpen(open);
    if (open) setRateOpen(false);
    onMenuOpenChange?.(nextRateOpen || open);
    onInteract();
  };

  const handleScrubberPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    draggingRef.current = true;
    const target = e.currentTarget;
    if (typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        /* ignore synthetic pointer events without active capture */
      }
    }
    const next = computeTimeFromPointer(target.getBoundingClientRect(), e.clientX, duration);
    setScrubTime(next);
    onInteract();
  };

  const handleScrubberPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    const target = scrubberRef.current ?? e.currentTarget;
    const next = computeTimeFromPointer(target.getBoundingClientRect(), e.clientX, duration);
    setScrubTime(next);
  };

  const finishScrub = (e: PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    const target = e.currentTarget;
    if (typeof target.releasePointerCapture === 'function') {
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore if capture was already lost */
      }
    }
    const next = computeTimeFromPointer(target.getBoundingClientRect(), e.clientX, duration);
    setScrubTime(null);
    if (commit) {
      onSeekTo(next);
    }
  };

  const handleScrubberKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      onSeekBy(-5);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      onSeekBy(5);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      onSeekTo(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      onSeekTo(duration);
    }
  };

  return (
    <div
      data-video-control-bar="true"
      data-visible={visible ? 'true' : 'false'}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onPointerMove={onInteract}
      onFocusCapture={onInteract}
      className={cn(
        'absolute inset-x-0 bottom-0 z-20 px-1.5 pb-1.5 text-[var(--ds-player-fg)] motion-safe:transition-[opacity,transform] motion-safe:duration-[var(--ds-duration-base)] motion-safe:ease-[var(--ds-ease-standard)] @[400px]:px-2.5 @[400px]:pb-2.5',
        visible ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-1 opacity-0',
      )}
    >
      <div
        data-video-control-surface="true"
        className="flex flex-col rounded-xl border border-[var(--ds-player-glass-border)] bg-[var(--ds-player-bar-bg)] px-1 pt-0.5 pb-0.5 shadow-[var(--ds-player-glass-shadow)] backdrop-blur-md @[400px]:px-2 @[400px]:pt-1 @[400px]:pb-1"
      >
        <div className="px-1">
          <div
            ref={scrubberRef}
            role="slider"
            tabIndex={0}
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(Math.round(duration), 0)}
            aria-valuenow={Math.round(displayTime)}
            aria-valuetext={`${currentTimeLabel} / ${durationLabel}`}
            data-video-scrubber="true"
            data-scrubbing={isScrubbing ? 'true' : 'false'}
            onPointerDown={handleScrubberPointerDown}
            onPointerMove={handleScrubberPointerMove}
            onPointerUp={(e) => finishScrub(e, true)}
            onPointerCancel={(e) => finishScrub(e, false)}
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onKeyDown={handleScrubberKeyDown}
            className="group/scrubber relative flex h-4 w-full cursor-pointer touch-none items-center rounded-sm select-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-[var(--ds-player-track-bg)] motion-safe:transition-[height] motion-safe:duration-[var(--ds-duration-fast)] group-hover/scrubber:h-[5px] group-focus-visible/scrubber:h-[5px] group-data-[scrubbing=true]/scrubber:h-[5px]">
              <div
                data-video-buffered="true"
                className="absolute inset-y-0 left-0 rounded-full bg-[var(--ds-player-buffer-bg)]"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                data-video-played="true"
                className="absolute inset-y-0 left-0 rounded-full bg-[var(--ds-player-accent)]"
                style={{ width: `${playedPct}%` }}
              />
            </div>
            <span
              aria-hidden="true"
              data-video-thumb="true"
              className="pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 scale-50 rounded-full bg-[var(--ds-player-accent)] opacity-0 shadow-xs ring-2 ring-[var(--ds-player-glass-bg)] motion-safe:transition-[opacity,transform] motion-safe:duration-[var(--ds-duration-fast)] group-hover/scrubber:scale-100 group-hover/scrubber:opacity-100 group-focus-visible/scrubber:scale-100 group-focus-visible/scrubber:opacity-100 group-data-[scrubbing=true]/scrubber:scale-110 group-data-[scrubbing=true]/scrubber:opacity-100"
              style={{ left: `${playedPct}%` }}
            />
          </div>
        </div>

        <div className="flex min-w-0 items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-0 @[400px]:gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={isPlaying ? '暂停' : '播放'}
              data-video-control="play-toggle"
              onClick={onTogglePlay}
              className="size-6 shrink-0 touch-manipulation rounded-lg text-[var(--ds-player-fg)] hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:size-7"
            >
              {isPlaying ? (
                <Pause className="size-3.5 fill-current" />
              ) : (
                <Play className="ml-0.5 size-3.5 fill-current" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label="快退 5 秒"
              data-video-control="seek-backward"
              onClick={() => onSeekBy(-5)}
              className="h-6 shrink-0 touch-manipulation rounded-lg px-0.5 font-mono text-[9.5px] font-medium text-[var(--ds-player-fg-soft)] tabular-nums hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:h-7 @[400px]:px-1.5 @[400px]:text-[11px]"
            >
              -5s
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label="快进 5 秒"
              data-video-control="seek-forward"
              onClick={() => onSeekBy(5)}
              className="h-6 shrink-0 touch-manipulation rounded-lg px-0.5 font-mono text-[9.5px] font-medium text-[var(--ds-player-fg-soft)] tabular-nums hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:h-7 @[400px]:px-1.5 @[400px]:text-[11px]"
            >
              +5s
            </Button>
            <span
              data-video-time="true"
              className="ml-0.5 shrink-0 border-l border-[var(--ds-player-glass-border)] pl-1 font-mono text-[9.5px] leading-none tabular-nums whitespace-nowrap @[400px]:ml-1 @[400px]:pl-2 @[400px]:text-[11px]"
            >
              <span className="font-medium text-[var(--ds-player-fg)]">{currentTimeLabel}</span>
              <span className="text-[var(--ds-player-fg-muted)]"> / {durationLabel}</span>
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0 @[400px]:gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={muted ? '取消静音' : '静音'}
              aria-pressed={muted}
              data-video-control="mute"
              onClick={onToggleMute}
              className="size-5.5 shrink-0 touch-manipulation rounded-lg text-[var(--ds-player-fg-soft)] hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:size-7"
            >
              {muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
            </Button>

            <Popover open={rateOpen} onOpenChange={handleRateOpenChange}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label="倍速"
                  data-video-control="rate"
                  className="h-5.5 shrink-0 touch-manipulation rounded-full bg-[var(--ds-player-pill-bg)] px-1 font-mono text-[9.5px] font-medium text-[var(--ds-player-fg-soft)] tabular-nums hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:h-6 @[400px]:px-2 @[400px]:text-[11px]"
                >
                  {playbackRate}x
                </Button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="end"
                sideOffset={8}
                container={popoverContainer}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-28 gap-0.5 p-1.5"
              >
                {VIDEO_PLAYBACK_RATES.map((rate) => {
                  const selected = rate === playbackRate;
                  return (
                    <Button
                      key={rate}
                      type="button"
                      variant="ghost"
                      size="xs"
                      data-video-rate-option={`${rate}x`}
                      onClick={() => {
                        onSelectPlaybackRate(rate);
                        handleRateOpenChange(false);
                      }}
                      className={cn(
                        'h-7 w-full justify-between rounded-lg px-2 font-mono text-[11.5px] font-medium tabular-nums',
                        selected
                          ? 'bg-surface-active text-foreground'
                          : 'text-secondary-foreground hover:text-foreground',
                      )}
                    >
                      <span>{rate}x</span>
                      {selected ? <Check className="size-3.5 text-primary" /> : null}
                    </Button>
                  );
                })}
              </PopoverContent>
            </Popover>

            {canSwitchQuality ? (
              <Popover open={qualityOpen} onOpenChange={handleQualityOpenChange}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label="画质"
                    data-video-control="quality"
                    className="ml-0.5 h-5.5 shrink-0 touch-manipulation rounded-full bg-[var(--ds-player-pill-bg)] px-1.5 text-[10px] font-medium text-[var(--ds-player-fg-soft)] hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:ml-0 @[400px]:h-6 @[400px]:px-2 @[400px]:text-[11px]"
                  >
                    {quality === 'preview' ? '流畅' : '原画'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="end"
                  sideOffset={8}
                  container={popoverContainer}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="w-36 gap-0.5 p-1.5"
                >
                  {(['preview', 'original'] as const).map((option) => {
                    const selected = option === quality;
                    const optionSize = option === 'preview' ? previewSizeBytes : originalSizeBytes;
                    return (
                      <Button
                        key={option}
                        type="button"
                        variant="ghost"
                        size="xs"
                        data-video-quality-option={option}
                        onClick={() => {
                          onSelectQuality(option);
                          handleQualityOpenChange(false);
                        }}
                        className={cn(
                          'h-7 w-full justify-between rounded-lg px-2 text-[11.5px] font-medium tabular-nums',
                          selected
                            ? 'bg-surface-active text-foreground'
                            : 'text-secondary-foreground hover:text-foreground',
                        )}
                      >
                        <span className="truncate">{formatQualityLabel(option, optionSize)}</span>
                        {selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                      </Button>
                    );
                  })}
                </PopoverContent>
              </Popover>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={isFullscreen ? '退出全屏' : '全屏'}
              aria-pressed={isFullscreen}
              data-video-control="fullscreen"
              onClick={onToggleFullscreen}
              className="size-5.5 shrink-0 touch-manipulation rounded-lg text-[var(--ds-player-fg-soft)] hover:bg-[var(--ds-player-hover-bg)] hover:text-[var(--ds-player-fg)] @[400px]:size-7"
            >
              {isFullscreen ? <Minimize className="size-3.5" /> : <Maximize className="size-3.5" />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
