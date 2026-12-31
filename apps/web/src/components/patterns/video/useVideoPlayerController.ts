import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type SyntheticEvent,
} from 'react';
import {
  clampVideoTime,
  type UseVideoPlayerControllerOptions,
  type VideoPlaybackRate,
  type VideoPlayerController,
  type VideoPlayerStatus,
  type VideoQuality,
  type VideoSeekFeedback,
} from './videoPlayerTypes';

export type { UseVideoPlayerControllerOptions, VideoPlayerController };

const AUTO_HIDE_DELAY_MS = 2500;
const SEEK_FEEDBACK_DURATION_MS = 700;

function getBufferedEnd(video: HTMLVideoElement): number {
  const ranges = video.buffered;
  if (ranges.length === 0) return 0;
  try {
    return ranges.end(ranges.length - 1);
  } catch {
    return 0;
  }
}

/**
 * Pure UI/DOM state controller for `MediaVideoPlayer`.
 *
 * Step 2 (`n_fe_logic`) will extend this hook with:
 * - `fetchMediaMeta` invocation, transcode wait/polling, and `AbortController` cancel;
 * - `pendingSeekTargetRef` rapid-tap seek accumulation cleared on `seeked`;
 * - seamless `loadedmetadata` resume when switching quality;
 * - iPhone Safari `webkitEnterFullscreen()` fallback;
 * - desktop keyboard shortcuts (`ArrowLeft`/`ArrowRight`/`Space`) and mobile double-tap gestures.
 */
export function useVideoPlayerController({
  src,
  previewStreamUrl,
  isRemote = false,
  sizeBytes,
  durationSec,
  previewSizeBytes,
  active,
  autoPlay = false,
  compact = false,
  fetchMediaMeta: _fetchMediaMeta,
  uiStateOverride,
  onStatusChange,
  onQualityChange,
}: UseVideoPlayerControllerOptions): VideoPlayerController {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const feedbackNonceRef = useRef(0);
  const lastStatusRef = useRef<VideoPlayerStatus | null>(null);

  const setContainerNode = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
    setContainerEl(node);
  }, []);

  const hasDistinctPreview = Boolean(isRemote && previewStreamUrl && previewStreamUrl !== src);
  const shouldAutoPlay = Boolean(autoPlay && active && !isRemote);

  const [status, setStatus] = useState<VideoPlayerStatus>(() =>
    shouldAutoPlay ? 'loading' : 'idle',
  );
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() =>
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
  );
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState<VideoPlaybackRate>(1);
  const [quality, setQualityState] = useState<VideoQuality>(() =>
    hasDistinctPreview ? 'preview' : 'original',
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [controlsAwake, setControlsAwake] = useState(true);
  const [seekFeedback, setSeekFeedback] = useState<VideoSeekFeedback | null>(null);

  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (active === false && status === 'playing') {
      setStatus('paused');
    }
  }

  const [prevSrc, setPrevSrc] = useState(src);
  if (src !== prevSrc) {
    setPrevSrc(src);
    setStatus(shouldAutoPlay ? 'loading' : 'idle');
    setCurrentTime(0);
    setDuration(
      durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
        ? durationSec
        : 0,
    );
    setBufferedEnd(0);
    setQualityState(hasDistinctPreview ? 'preview' : 'original');
    setSeekFeedback(null);
  }

  const controlledStatus = uiStateOverride?.status;
  const effectiveStatus = controlledStatus ?? status;
  const effectiveCurrentTime = uiStateOverride?.currentTime ?? currentTime;
  const effectiveDuration =
    uiStateOverride?.duration ??
    (duration > 0
      ? duration
      : durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
        ? durationSec
        : 0);
  const effectiveBufferedEnd = uiStateOverride?.bufferedEnd ?? bufferedEnd;
  const effectiveMuted = uiStateOverride?.muted ?? muted;
  const effectivePlaybackRate = uiStateOverride?.playbackRate ?? playbackRate;
  const effectiveQuality = uiStateOverride?.quality ?? quality;
  const effectiveCanSwitchQuality = uiStateOverride?.canSwitchQuality ?? hasDistinctPreview;
  const effectivePreviewSizeBytes = uiStateOverride?.previewSizeBytes ?? previewSizeBytes ?? null;
  const effectiveOriginalSizeBytes = uiStateOverride?.originalSizeBytes ?? sizeBytes ?? null;
  const effectiveIsFullscreen = uiStateOverride?.isFullscreen ?? isFullscreen;
  const effectiveSeekFeedback =
    uiStateOverride?.seekFeedback !== undefined ? uiStateOverride.seekFeedback : seekFeedback;

  const notifyStatus = useCallback(
    (next: VideoPlayerStatus) => {
      setStatus(next);
      if (controlledStatus !== undefined && controlledStatus !== next) {
        lastStatusRef.current = next;
        onStatusChange?.(next);
      }
    },
    [controlledStatus, onStatusChange],
  );

  const computedControlsVisible =
    effectiveStatus === 'idle' || effectiveStatus === 'preparing'
      ? false
      : effectiveStatus === 'paused' ||
        effectiveStatus === 'loading' ||
        effectiveStatus === 'error' ||
        controlsPinned ||
        controlsAwake;
  const effectiveControlsVisible = uiStateOverride?.controlsVisible ?? computedControlsVisible;

  const preload: 'none' | 'metadata' | 'auto' = isRemote
    ? effectiveStatus === 'idle' || effectiveStatus === 'preparing'
      ? 'none'
      : 'auto'
    : shouldAutoPlay
      ? 'auto'
      : compact
        ? 'none'
        : 'metadata';

  const targetStreamUrl =
    effectiveQuality === 'preview' && previewStreamUrl ? previewStreamUrl : src;
  const videoSrc =
    isRemote && (effectiveStatus === 'idle' || effectiveStatus === 'preparing')
      ? undefined
      : targetStreamUrl;

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (typeof window === 'undefined') return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setControlsAwake(false);
    }, AUTO_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  const revealControls = useCallback(() => {
    setControlsAwake(true);
    if (effectiveStatus === 'playing' && !controlsPinned) {
      scheduleAutoHide();
    } else {
      clearHideTimer();
    }
  }, [clearHideTimer, controlsPinned, effectiveStatus, scheduleAutoHide]);

  useEffect(() => {
    if (lastStatusRef.current !== effectiveStatus) {
      lastStatusRef.current = effectiveStatus;
      onStatusChange?.(effectiveStatus);
    }
  }, [effectiveStatus, onStatusChange]);

  useEffect(() => {
    if (effectiveStatus === 'playing' && !controlsPinned) {
      scheduleAutoHide();
      return clearHideTimer;
    }
    clearHideTimer();
    return undefined;
  }, [clearHideTimer, controlsPinned, effectiveStatus, scheduleAutoHide]);

  useEffect(() => {
    if (active === false) {
      videoRef.current?.pause();
    }
  }, [active]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onFullscreenChange = () => {
      setIsFullscreen(
        Boolean(containerRef.current && document.fullscreenElement === containerRef.current),
      );
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      clearHideTimer();
      if (feedbackTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
      video?.pause();
    };
  }, [clearHideTimer]);

  const showSeekFeedback = useCallback((deltaSec: number) => {
    const direction = deltaSec < 0 ? 'backward' : 'forward';
    feedbackNonceRef.current += 1;
    setSeekFeedback({
      direction,
      label: deltaSec < 0 ? '-5s' : '+5s',
      nonce: feedbackNonceRef.current,
    });
    if (feedbackTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(feedbackTimerRef.current);
    }
    if (typeof window !== 'undefined') {
      feedbackTimerRef.current = window.setTimeout(() => {
        feedbackTimerRef.current = null;
        setSeekFeedback(null);
      }, SEEK_FEEDBACK_DURATION_MS);
    }
  }, []);

  const play = useCallback(() => {
    setControlsAwake(true);
    notifyStatus('loading');
    const video = videoRef.current;
    if (!video || !video.getAttribute('src')) return;
    const result = video.play();
    if (result && typeof result.catch === 'function') {
      result.catch(() => notifyStatus('paused'));
    }
  }, [notifyStatus]);

  const pause = useCallback(() => {
    videoRef.current?.pause();
    notifyStatus('paused');
    setControlsAwake(true);
  }, [notifyStatus]);

  const togglePlay = useCallback(() => {
    if (effectiveStatus === 'playing') {
      pause();
    } else {
      play();
    }
  }, [effectiveStatus, pause, play]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const nextTime = clampVideoTime(timeSec, effectiveDuration);
      setCurrentTime(nextTime);
      const video = videoRef.current;
      if (video && Number.isFinite(nextTime)) {
        try {
          video.currentTime = nextTime;
        } catch {
          /* ignore seek before metadata loaded */
        }
      }
      revealControls();
    },
    [effectiveDuration, revealControls],
  );

  const seekBy = useCallback(
    (deltaSec: number) => {
      const baseTime = videoRef.current ? videoRef.current.currentTime : effectiveCurrentTime;
      const nextTime = clampVideoTime(baseTime + deltaSec, effectiveDuration);
      setCurrentTime(nextTime);
      if (videoRef.current && Number.isFinite(nextTime)) {
        try {
          videoRef.current.currentTime = nextTime;
        } catch {
          /* ignore seek before metadata loaded */
        }
      }
      showSeekFeedback(deltaSec);
      revealControls();
    },
    [effectiveCurrentTime, effectiveDuration, revealControls, showSeekFeedback],
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
    revealControls();
  }, [revealControls]);

  const setPlaybackRate = useCallback(
    (rate: VideoPlaybackRate) => {
      setPlaybackRateState(rate);
      if (videoRef.current) videoRef.current.playbackRate = rate;
      revealControls();
    },
    [revealControls],
  );

  const setQuality = useCallback(
    (nextQuality: VideoQuality) => {
      setQualityState(nextQuality);
      onQualityChange?.(nextQuality);
      revealControls();
    },
    [onQualityChange, revealControls],
  );

  const playOriginalNow = useCallback(() => {
    setQualityState('original');
    onQualityChange?.('original');
    notifyStatus('loading');
    setControlsAwake(true);
  }, [notifyStatus, onQualityChange]);

  const toggleFullscreen = useCallback(() => {
    const container = containerRef.current;
    if (!container || typeof document === 'undefined') return;
    if (document.fullscreenElement === container) {
      void document.exitFullscreen?.().catch(() => {});
    } else if (typeof container.requestFullscreen === 'function') {
      void container.requestFullscreen().catch(() => {});
    }
    revealControls();
  }, [revealControls]);

  const handleSurfaceClick = useCallback(() => {
    if (effectiveStatus === 'playing') {
      if (!effectiveControlsVisible) {
        revealControls();
        return;
      }
      pause();
      return;
    }
    if (effectiveStatus === 'paused') {
      play();
    }
  }, [effectiveControlsVisible, effectiveStatus, pause, play, revealControls]);

  const handleKeyDown = useCallback((_event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Reserved for Step 2 keyboard shortcut bindings (ArrowLeft/ArrowRight/Space).
  }, []);

  const syncMetrics = useCallback((video: HTMLVideoElement) => {
    if (Number.isFinite(video.duration) && video.duration > 0) setDuration(video.duration);
    if (Number.isFinite(video.currentTime)) setCurrentTime(video.currentTime);
    setBufferedEnd(getBufferedEnd(video));
  }, []);

  const videoEvents = {
    onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => {
      const video = e.currentTarget;
      video.playbackRate = effectivePlaybackRate;
      video.muted = effectiveMuted;
      syncMetrics(video);
    },
    onDurationChange: (e: SyntheticEvent<HTMLVideoElement>) => syncMetrics(e.currentTarget),
    onTimeUpdate: (e: SyntheticEvent<HTMLVideoElement>) => syncMetrics(e.currentTarget),
    onProgress: (e: SyntheticEvent<HTMLVideoElement>) =>
      setBufferedEnd(getBufferedEnd(e.currentTarget)),
    onPlay: () => notifyStatus('playing'),
    onPause: () => {
      if (effectiveStatus !== 'idle' && effectiveStatus !== 'error') {
        notifyStatus('paused');
      }
    },
    onWaiting: () => notifyStatus('loading'),
    onCanPlay: () => {
      if (effectiveStatus === 'loading') {
        notifyStatus(videoRef.current?.paused ? 'paused' : 'playing');
      }
    },
    onPlaying: () => notifyStatus('playing'),
    onEnded: () => notifyStatus('paused'),
    onError: () => notifyStatus('error'),
  };

  return {
    containerRef,
    containerEl,
    setContainerNode,
    videoRef,
    videoSrc,
    preload,
    shouldAutoPlay,
    status: effectiveStatus,
    currentTime: effectiveCurrentTime,
    duration: effectiveDuration,
    bufferedEnd: effectiveBufferedEnd,
    muted: effectiveMuted,
    playbackRate: effectivePlaybackRate,
    quality: effectiveQuality,
    canSwitchQuality: effectiveCanSwitchQuality,
    previewSizeBytes: effectivePreviewSizeBytes,
    originalSizeBytes: effectiveOriginalSizeBytes,
    isFullscreen: effectiveIsFullscreen,
    controlsVisible: effectiveControlsVisible,
    seekFeedback: effectiveSeekFeedback,
    play,
    pause,
    togglePlay,
    seekTo,
    seekBy,
    toggleMute,
    setPlaybackRate,
    setQuality,
    playOriginalNow,
    toggleFullscreen,
    revealControls,
    setControlsPinned,
    handleSurfaceClick,
    handleKeyDown,
    videoEvents,
  };
}
