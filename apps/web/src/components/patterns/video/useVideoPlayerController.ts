import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { flushSync } from 'react-dom';
import { useVideoQualityNegotiation } from './useVideoQualityNegotiation';
import {
  useVideoSurfaceGestures,
  type VideoGestureActionHandlers,
} from './useVideoSurfaceGestures';
import {
  accumulateSeekTarget,
  applyPendingPlaybackResume,
  getVideoBufferedEnd,
  hasActiveVideoSource,
  normalizePositiveNumber,
  resetVideoElementSource,
  runGestureVideoPlay,
  shouldApplyPendingIntentImmediately,
  unlockVideoElementForGesture,
  type PendingPlaybackIntent,
} from './videoPlayerInteraction';
import {
  clampVideoTime,
  type UseVideoPlayerControllerOptions,
  type VideoPlaybackRate,
  type VideoPlayerController,
  type VideoPlayerStatus,
} from './videoPlayerTypes';

export type { UseVideoPlayerControllerOptions, VideoPlayerController };

export function useVideoPlayerController(
  opts: UseVideoPlayerControllerOptions,
): VideoPlayerController {
  const {
    src,
    previewStreamUrl,
    isRemote = false,
    sizeBytes,
    durationSec,
    previewSizeBytes,
  } = opts;
  const { active, autoPlay = false, compact = false, fetchMediaMeta, uiStateOverride } = opts;
  const { onStatusChange, onQualityChange } = opts;
  const shouldAutoPlay = Boolean(autoPlay && active && !isRemote);
  const controlledStatus = uiStateOverride?.status;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastStatusRef = useRef<VideoPlayerStatus | null>(null);
  const pendingSeekTargetRef = useRef<number | null>(null);
  const pendingIntentRef = useRef<PendingPlaybackIntent | null>(null);
  const playbackRateRef = useRef<VideoPlaybackRate>(1);
  const mutedRef = useRef(false);
  const statusRef = useRef<VideoPlayerStatus>(shouldAutoPlay ? 'loading' : 'idle');
  const shouldAutoPlayRef = useRef(shouldAutoPlay);
  const gestureHandlersRef = useRef<VideoGestureActionHandlers>({
    play: () => {},
    pause: () => {},
    togglePlay: () => {},
    seekBy: () => {},
  });

  const setContainerNode = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
    setContainerEl(node);
  }, []);

  const [status, setStatus] = useState<VideoPlayerStatus>(() =>
    shouldAutoPlay ? 'loading' : 'idle',
  );
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() => normalizePositiveNumber(durationSec));
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState<VideoPlaybackRate>(1);
  const [videoDims, setVideoDims] = useState<{ src: string; width: number; height: number } | null>(
    null,
  );
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    if (active === false) {
      if (status === 'preparing') setStatus('idle');
      else if (status === 'playing' || status === 'loading') setStatus('paused');
    }
  }

  const [prevSrc, setPrevSrc] = useState(src);
  if (src !== prevSrc) {
    setPrevSrc(src);
    setStatus(shouldAutoPlay ? 'loading' : 'idle');
    setCurrentTime(0);
    setDuration(normalizePositiveNumber(durationSec));
    setBufferedEnd(0);
  }

  const effectiveStatus = controlledStatus ?? status;
  const effectiveCurrentTime = uiStateOverride?.currentTime ?? currentTime;
  const effectiveBufferedEnd = uiStateOverride?.bufferedEnd ?? bufferedEnd;
  const effectiveMuted = uiStateOverride?.muted ?? muted;
  const effectivePlaybackRate = uiStateOverride?.playbackRate ?? playbackRate;

  const notifyStatus = useCallback(
    (next: VideoPlayerStatus) => {
      if (controlledStatus === undefined) statusRef.current = next;
      setStatus(next);
      if (controlledStatus !== undefined && controlledStatus !== next) {
        lastStatusRef.current = next;
        onStatusChange?.(next);
      }
    },
    [controlledStatus, onStatusChange],
  );

  const gestures = useVideoSurfaceGestures({
    containerRef,
    videoRef,
    status: effectiveStatus,
    uiStateOverride,
    handlersRef: gestureHandlersRef,
  });
  const { wakeControls, revealControls, showSeekFeedback, clearSeekFeedback, clearPendingTap } =
    gestures;

  const qualityCtl = useVideoQualityNegotiation({
    src,
    previewStreamUrl,
    isRemote,
    sizeBytes,
    previewSizeBytes,
    active,
    fetchMediaMeta,
    uiStateOverride,
    status: effectiveStatus,
    currentTime: effectiveCurrentTime,
    videoRef,
    pendingIntentRef,
    pendingSeekTargetRef,
    playbackRateRef,
    mutedRef,
    statusRef,
    notifyStatus,
    wakeControls,
    revealControls,
    onQualityChange,
  });
  const { abortNegotiation, commitQualityIntent, startPreviewNegotiation, targetStreamUrl } =
    qualityCtl;

  const effectiveDuration =
    uiStateOverride?.duration ??
    (duration > 0 ? duration : qualityCtl.metaDurationSec || normalizePositiveNumber(durationSec));
  const preload: 'none' | 'metadata' | 'auto' = isRemote
    ? effectiveStatus === 'idle' || effectiveStatus === 'preparing'
      ? 'none'
      : 'auto'
    : shouldAutoPlay
      ? 'auto'
      : compact
        ? 'none'
        : 'metadata';
  const videoSrc =
    isRemote && (effectiveStatus === 'idle' || effectiveStatus === 'preparing')
      ? undefined
      : targetStreamUrl;

  const resetAsyncTransient = useCallback(() => {
    abortNegotiation();
    pendingIntentRef.current = null;
    pendingSeekTargetRef.current = null;
    clearPendingTap();
  }, [abortNegotiation, clearPendingTap]);
  useEffect(() => {
    playbackRateRef.current = effectivePlaybackRate;
    mutedRef.current = effectiveMuted;
    statusRef.current = effectiveStatus;
    shouldAutoPlayRef.current = shouldAutoPlay;
  }, [effectiveMuted, effectivePlaybackRate, effectiveStatus, shouldAutoPlay]);
  useEffect(() => {
    if (lastStatusRef.current !== effectiveStatus) {
      lastStatusRef.current = effectiveStatus;
      onStatusChange?.(effectiveStatus);
    }
  }, [effectiveStatus, onStatusChange]);
  useEffect(() => {
    if (active === false) {
      resetAsyncTransient();
      videoRef.current?.pause();
    }
  }, [active, resetAsyncTransient]);
  useEffect(() => {
    if (videoSrc === undefined) resetVideoElementSource(videoRef.current);
  }, [videoSrc]);
  useEffect(() => {
    resetAsyncTransient();
    clearSeekFeedback();
    const video = videoRef.current;
    if (!video) return;
    if (!video.getAttribute('src')) resetVideoElementSource(video);
    else if (!shouldAutoPlayRef.current) video.pause();
  }, [src, clearSeekFeedback, resetAsyncTransient]);

  const resumeFromIntent = useCallback(
    (video: HTMLVideoElement, intent: PendingPlaybackIntent) => {
      pendingIntentRef.current = null;
      applyPendingPlaybackResume(
        video,
        intent,
        setCurrentTime,
        notifyStatus,
        () => statusRef.current,
      );
    },
    [notifyStatus],
  );
  useEffect(() => {
    const intent = pendingIntentRef.current;
    const video = videoRef.current;
    if (!intent || !video || videoSrc !== intent.targetSrc) return;
    if (shouldApplyPendingIntentImmediately(video, intent)) resumeFromIntent(video, intent);
  }, [effectiveStatus, resumeFromIntent, videoSrc]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      resetAsyncTransient();
      video?.pause();
    };
  }, [resetAsyncTransient]);

  const play = useCallback(() => {
    clearPendingTap();
    if (effectiveStatus === 'preparing') return;
    const runPlay = (
      targetSrc: string,
      isErrorStatus: boolean,
      commitSync: (alreadyStarted: boolean) => void,
    ) =>
      runGestureVideoPlay({
        getVideo: () => videoRef.current,
        targetSrc,
        playbackRate: effectivePlaybackRate,
        muted: effectiveMuted,
        isErrorStatus,
        commitSync,
        onPlayBlocked: notifyStatus,
        getStatus: () => statusRef.current,
        onFallbackIntent: (intent) => {
          pendingIntentRef.current = intent;
        },
      });
    if (
      isRemote &&
      effectiveStatus === 'idle' &&
      qualityCtl.canSwitchQuality &&
      previewStreamUrl &&
      qualityCtl.quality === 'preview'
    ) {
      if (qualityCtl.currentMeta?.previewStatus === 'ready') {
        runPlay(previewStreamUrl, false, (alreadyStarted) =>
          flushSync(() =>
            commitQualityIntent('preview', previewStreamUrl, null, true, { alreadyStarted }),
          ),
        );
        return;
      }
      unlockVideoElementForGesture(videoRef.current);
      startPreviewNegotiation({ resumeTime: null, shouldPlay: true, forceRefreshMeta: false });
      return;
    }
    runPlay(targetStreamUrl, effectiveStatus === 'error' || statusRef.current === 'error', (ok) => {
      const apply = () => {
        wakeControls();
        notifyStatus('loading');
        if (ok) pendingIntentRef.current = null;
      };
      if (videoSrc !== targetStreamUrl) flushSync(apply);
      else apply();
    });
  }, [
    clearPendingTap,
    commitQualityIntent,
    effectiveMuted,
    effectivePlaybackRate,
    effectiveStatus,
    isRemote,
    notifyStatus,
    previewStreamUrl,
    qualityCtl.canSwitchQuality,
    qualityCtl.currentMeta?.previewStatus,
    qualityCtl.quality,
    startPreviewNegotiation,
    targetStreamUrl,
    videoSrc,
    wakeControls,
  ]);

  const pause = useCallback(() => {
    videoRef.current?.pause();
    notifyStatus('paused');
    wakeControls();
  }, [notifyStatus, wakeControls]);

  const togglePlay = useCallback(() => {
    if (effectiveStatus === 'playing') pause();
    else play();
  }, [effectiveStatus, pause, play]);

  const applySeek = useCallback(
    (nextTime: number) => {
      if (effectiveStatus === 'preparing') return;
      const video = videoRef.current;
      pendingSeekTargetRef.current =
        video && Math.abs(nextTime - video.currentTime) < 0.01 ? null : nextTime;
      setCurrentTime(nextTime);
      if (video && Number.isFinite(nextTime)) {
        try {
          video.currentTime = nextTime;
        } catch {
          /* ignore seek before metadata loaded */
        }
      }
      revealControls();
    },
    [effectiveStatus, revealControls],
  );

  const seekTo = useCallback(
    (timeSec: number) => applySeek(clampVideoTime(timeSec, effectiveDuration)),
    [applySeek, effectiveDuration],
  );

  const seekBy = useCallback(
    (deltaSec: number) => {
      const video = videoRef.current;
      const base =
        video && Number.isFinite(video.currentTime) ? video.currentTime : effectiveCurrentTime;
      const pendingTarget = pendingSeekTargetRef.current;
      applySeek(
        accumulateSeekTarget({
          pendingTarget,
          currentTime: base,
          duration: effectiveDuration,
          deltaSec,
        }),
      );
      showSeekFeedback(deltaSec);
    },
    [applySeek, effectiveCurrentTime, effectiveDuration, showSeekFeedback],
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

  useEffect(() => {
    gestureHandlersRef.current = { play, pause, togglePlay, seekBy };
  }, [pause, play, seekBy, togglePlay]);

  const syncMetrics = useCallback((video: HTMLVideoElement, includeTime = true) => {
    if (Number.isFinite(video.duration) && video.duration > 0) setDuration(video.duration);
    if (includeTime && Number.isFinite(video.currentTime)) setCurrentTime(video.currentTime);
    setBufferedEnd(getVideoBufferedEnd(video));
  }, []);

  const isCurrentEventActive = (e: SyntheticEvent<HTMLVideoElement>) =>
    hasActiveVideoSource(e.currentTarget, videoSrc);

  const videoEvents = {
    onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (!isCurrentEventActive(e)) return;
      const video = e.currentTarget;
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDims({ src, width: video.videoWidth, height: video.videoHeight });
      }
      video.playbackRate = effectivePlaybackRate;
      video.muted = effectiveMuted;
      const intent = pendingIntentRef.current;
      if (intent && intent.targetSrc === targetStreamUrl && intent.resumeTime !== null) {
        resumeFromIntent(video, intent);
        syncMetrics(video, false);
        return;
      }
      syncMetrics(video, pendingSeekTargetRef.current === null);
    },
    onDurationChange: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) &&
      syncMetrics(e.currentTarget, pendingSeekTargetRef.current === null),
    onTimeUpdate: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) &&
      syncMetrics(e.currentTarget, pendingSeekTargetRef.current === null),
    onSeeked: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (!isCurrentEventActive(e)) return;
      pendingSeekTargetRef.current = null;
      syncMetrics(e.currentTarget, true);
    },
    onProgress: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) && setBufferedEnd(getVideoBufferedEnd(e.currentTarget)),
    onPlay: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) && notifyStatus('playing'),
    onPause: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (
        isCurrentEventActive(e) &&
        !pendingIntentRef.current &&
        statusRef.current !== 'idle' &&
        statusRef.current !== 'preparing' &&
        statusRef.current !== 'error'
      ) {
        notifyStatus('paused');
      }
    },
    onWaiting: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) &&
      effectiveStatus !== 'idle' &&
      effectiveStatus !== 'preparing' &&
      statusRef.current !== 'error' &&
      notifyStatus('loading'),
    onCanPlay: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (isCurrentEventActive(e) && effectiveStatus === 'loading' && !pendingIntentRef.current) {
        notifyStatus(videoRef.current?.paused ? 'paused' : 'playing');
      }
    },
    onPlaying: (e: SyntheticEvent<HTMLVideoElement>) =>
      isCurrentEventActive(e) && notifyStatus('playing'),
    onEnded: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (!isCurrentEventActive(e)) return;
      pendingSeekTargetRef.current = null;
      notifyStatus('paused');
    },
    onError: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (!isCurrentEventActive(e)) return;
      pendingIntentRef.current = pendingSeekTargetRef.current = null;
      notifyStatus('error');
    },
  };

  const intrinsicDimensions =
    qualityCtl.metaDimensions ?? (videoDims?.src === src ? videoDims : null);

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
    quality: qualityCtl.quality,
    canSwitchQuality: qualityCtl.canSwitchQuality,
    previewSizeBytes: qualityCtl.previewSizeBytes,
    originalSizeBytes: qualityCtl.originalSizeBytes,
    isFullscreen: gestures.isFullscreen,
    controlsVisible: gestures.controlsVisible,
    seekFeedback: gestures.seekFeedback,
    intrinsicDimensions,
    play,
    pause,
    togglePlay,
    seekTo,
    seekBy,
    toggleMute,
    setPlaybackRate,
    setQuality: qualityCtl.setQuality,
    toggleFullscreen: gestures.toggleFullscreen,
    revealControls,
    setControlsPinned: gestures.setControlsPinned,
    handleSurfacePointerDown: gestures.handleSurfacePointerDown,
    handleSurfacePointerMove: gestures.handleSurfacePointerMove,
    handleSurfaceClick: gestures.handleSurfaceClick,
    handleKeyDown: gestures.handleKeyDown,
    videoEvents,
  };
}
