import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import {
  normalizePositiveNumber,
  resolveSetQualityAction,
  runGestureVideoPlay,
  unlockVideoElementForGesture,
  type PendingPlaybackIntent,
  type VideoDimensions,
} from './videoPlayerInteraction';
import type {
  VideoPlaybackRate,
  VideoPlayerStatus,
  VideoPlayerUiStateOverride,
  VideoQuality,
} from './videoPlayerTypes';
import { negotiateRemotePreview } from './videoPreviewNegotiation';

export interface UseVideoQualityNegotiationOptions {
  readonly src: string;
  readonly previewStreamUrl?: string;
  readonly isRemote: boolean;
  readonly sizeBytes?: number;
  readonly previewSizeBytes?: number;
  readonly active?: boolean;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly uiStateOverride?: VideoPlayerUiStateOverride;
  readonly status: VideoPlayerStatus;
  readonly currentTime: number;
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly pendingIntentRef: RefObject<PendingPlaybackIntent | null>;
  readonly pendingSeekTargetRef: RefObject<number | null>;
  readonly playbackRateRef: RefObject<VideoPlaybackRate>;
  readonly mutedRef: RefObject<boolean>;
  readonly statusRef: RefObject<VideoPlayerStatus>;
  readonly notifyStatus: (next: VideoPlayerStatus) => void;
  readonly wakeControls: () => void;
  readonly revealControls: () => void;
  readonly onQualityChange?: (quality: VideoQuality) => void;
}

export function useVideoQualityNegotiation({
  src,
  previewStreamUrl,
  isRemote,
  sizeBytes,
  previewSizeBytes,
  active,
  fetchMediaMeta,
  uiStateOverride,
  status,
  currentTime,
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
}: UseVideoQualityNegotiationOptions) {
  const hasDistinctPreview = Boolean(isRemote && previewStreamUrl && previewStreamUrl !== src);
  const hasFetchMediaMeta = Boolean(fetchMediaMeta);
  const hasControlledStatus = uiStateOverride?.status !== undefined;

  const [qualityState, setQualityState] = useState<VideoQuality>(() =>
    hasDistinctPreview ? 'preview' : 'original',
  );
  const [mediaMetaEntry, setMediaMetaEntry] = useState<{
    src: string;
    meta: ArtifactMediaMetaResponse;
  } | null>(null);
  const [previewSizeOverride, setPreviewSizeOverride] = useState<{
    src: string;
    bytes: number;
  } | null>(null);
  const [previewUnavailableSrc, setPreviewUnavailableSrc] = useState<string | null>(null);

  const negotiateAbortRef = useRef<AbortController | null>(null);
  const preparingResumeRef = useRef<{ resumeTime: number | null; shouldPlay: boolean } | null>(
    null,
  );
  const fetchMediaMetaRef = useRef(fetchMediaMeta);

  const [prevSrc, setPrevSrc] = useState(src);
  if (src !== prevSrc) {
    setPrevSrc(src);
    setQualityState(hasDistinctPreview ? 'preview' : 'original');
  }

  useEffect(() => {
    fetchMediaMetaRef.current = fetchMediaMeta;
  }, [fetchMediaMeta]);

  useEffect(() => {
    if (!isRemote || active !== true || !hasFetchMediaMeta || hasControlledStatus) return undefined;
    const ac = new AbortController();
    const fetcher = fetchMediaMetaRef.current;
    if (!fetcher) return undefined;
    void fetcher(ac.signal)
      .then((meta) => {
        if (ac.signal.aborted || !meta) return;
        setMediaMetaEntry({ src, meta });
        if (meta.previewStatus === 'passthrough' || meta.previewStatus === 'unavailable') {
          setPreviewUnavailableSrc(src);
          if (statusRef.current === 'idle') setQualityState('original');
        }
      })
      .catch(() => {});
    return () => ac.abort();
  }, [active, hasControlledStatus, hasFetchMediaMeta, isRemote, src, statusRef]);

  const currentMeta = mediaMetaEntry?.src === src ? mediaMetaEntry.meta : null;
  const isPreviewDisabled =
    previewUnavailableSrc === src ||
    currentMeta?.previewStatus === 'passthrough' ||
    currentMeta?.previewStatus === 'unavailable';
  const canSwitchQuality =
    uiStateOverride?.canSwitchQuality ?? Boolean(hasDistinctPreview && !isPreviewDisabled);
  const quality: VideoQuality =
    uiStateOverride?.quality ?? (canSwitchQuality ? qualityState : 'original');
  const effectivePreviewSizeBytes =
    uiStateOverride?.previewSizeBytes ??
    (previewSizeOverride?.src === src ? previewSizeOverride.bytes : null) ??
    currentMeta?.previewSizeBytes ??
    previewSizeBytes ??
    null;
  const effectiveOriginalSizeBytes =
    uiStateOverride?.originalSizeBytes ?? currentMeta?.sizeBytes ?? sizeBytes ?? null;
  const metaDurationSec = normalizePositiveNumber(currentMeta?.durationSec);
  const metaDimensions: VideoDimensions | null =
    currentMeta?.width && currentMeta.width > 0 && currentMeta.height && currentMeta.height > 0
      ? { width: currentMeta.width, height: currentMeta.height }
      : null;
  const targetStreamUrl = quality === 'preview' && previewStreamUrl ? previewStreamUrl : src;

  const abortNegotiation = useCallback(() => {
    negotiateAbortRef.current?.abort();
    negotiateAbortRef.current = null;
    preparingResumeRef.current = null;
  }, []);

  const commitQualityIntent = useCallback(
    (
      nextQuality: VideoQuality,
      targetSrc: string,
      resumeTime: number | null,
      shouldPlay: boolean,
      commitOpts?: { readonly alreadyStarted?: boolean },
    ) => {
      pendingIntentRef.current = commitOpts?.alreadyStarted
        ? null
        : {
            targetSrc,
            resumeTime,
            shouldPlay,
            playbackRate: playbackRateRef.current,
            muted: mutedRef.current,
          };
      setQualityState(nextQuality);
      onQualityChange?.(nextQuality);
      notifyStatus('loading');
      wakeControls();
    },
    [mutedRef, notifyStatus, onQualityChange, pendingIntentRef, playbackRateRef, wakeControls],
  );

  const startPreviewNegotiation = useCallback(
    (opts: { resumeTime: number | null; shouldPlay: boolean; forceRefreshMeta: boolean }) => {
      if (!previewStreamUrl) return;
      negotiateAbortRef.current?.abort();
      const ac = new AbortController();
      negotiateAbortRef.current = ac;
      preparingResumeRef.current = { resumeTime: opts.resumeTime, shouldPlay: opts.shouldPlay };
      void negotiateRemotePreview({
        previewStreamUrl,
        fetchMediaMeta: fetchMediaMetaRef.current,
        cachedMeta: opts.forceRefreshMeta ? undefined : currentMeta,
        signal: ac.signal,
        onMetaUpdate: (meta) => setMediaMetaEntry({ src, meta }),
        onPreparing: () => {
          setQualityState('preview');
          onQualityChange?.('preview');
          notifyStatus('preparing');
          wakeControls();
        },
      }).then((res) => {
        if (ac.signal.aborted || res.outcome === 'aborted') return;
        if (negotiateAbortRef.current === ac) negotiateAbortRef.current = null;
        preparingResumeRef.current = null;
        const nextQuality: VideoQuality = res.outcome === 'ready' ? 'preview' : 'original';
        if (res.outcome === 'ready' && res.previewSizeBytes !== null) {
          setPreviewSizeOverride({ src, bytes: res.previewSizeBytes });
        } else if (res.outcome === 'passthrough' || res.outcome === 'unavailable') {
          setPreviewUnavailableSrc(src);
        }
        commitQualityIntent(
          nextQuality,
          nextQuality === 'preview' ? previewStreamUrl : src,
          opts.resumeTime,
          opts.shouldPlay,
        );
      });
    },
    [
      commitQualityIntent,
      currentMeta,
      notifyStatus,
      onQualityChange,
      previewStreamUrl,
      src,
      wakeControls,
    ],
  );

  const switchToOriginalFromGesture = useCallback(() => {
    negotiateAbortRef.current?.abort();
    negotiateAbortRef.current = null;
    const saved = preparingResumeRef.current;
    preparingResumeRef.current = null;
    const fallbackResumeTime =
      statusRef.current === 'error' &&
      videoRef.current &&
      Number.isFinite(videoRef.current.currentTime) &&
      videoRef.current.currentTime > 0.5
        ? videoRef.current.currentTime
        : null;
    const resumeTime = saved?.resumeTime ?? fallbackResumeTime;
    const shouldPlay = saved?.shouldPlay ?? true;
    if (resumeTime === null && shouldPlay) {
      runGestureVideoPlay({
        getVideo: () => videoRef.current,
        targetSrc: src,
        playbackRate: playbackRateRef.current,
        muted: mutedRef.current,
        isErrorStatus: statusRef.current === 'error',
        commitSync: (alreadyStarted) =>
          flushSync(() => commitQualityIntent('original', src, null, true, { alreadyStarted })),
        onPlayBlocked: notifyStatus,
        getStatus: () => statusRef.current,
        onFallbackIntent: (intent) => {
          pendingIntentRef.current = intent;
        },
      });
      return;
    }
    const hadSameSrc = videoRef.current?.getAttribute('src') === src;
    flushSync(() => {
      commitQualityIntent('original', src, resumeTime, shouldPlay);
    });
    if (hadSameSrc) {
      unlockVideoElementForGesture(videoRef.current);
    }
  }, [
    commitQualityIntent,
    mutedRef,
    notifyStatus,
    pendingIntentRef,
    playbackRateRef,
    src,
    statusRef,
    videoRef,
  ]);

  const setQuality = useCallback(
    (nextQuality: VideoQuality) => {
      const action = resolveSetQualityAction({
        nextQuality,
        currentQuality: quality,
        status,
        canSwitchQuality,
        hasPreviewStreamUrl: Boolean(previewStreamUrl),
        hasPreparingResume: preparingResumeRef.current !== null,
        isNegotiating: negotiateAbortRef.current !== null,
        isPreviewReadyOrDirect:
          currentMeta?.previewStatus === 'ready' || !fetchMediaMetaRef.current,
      });
      if (action === 'noop') {
        revealControls();
        return;
      }
      if (action === 'switch_original_from_gesture') {
        switchToOriginalFromGesture();
        return;
      }
      if (action === 'set_idle_quality') {
        negotiateAbortRef.current?.abort();
        negotiateAbortRef.current = null;
        setQualityState(nextQuality);
        onQualityChange?.(nextQuality);
        revealControls();
        return;
      }
      const video = videoRef.current;
      const resumeTime =
        pendingSeekTargetRef.current ??
        (video && Number.isFinite(video.currentTime) ? video.currentTime : currentTime);
      const shouldPlay =
        status === 'playing' ||
        status === 'loading' ||
        Boolean(video && !video.paused && !video.ended);
      pendingSeekTargetRef.current = null;
      if (action === 'commit_original') {
        commitQualityIntent('original', src, resumeTime, shouldPlay);
        return;
      }
      if (action === 'commit_preview') {
        commitQualityIntent('preview', previewStreamUrl!, resumeTime, shouldPlay);
        return;
      }
      video?.pause();
      startPreviewNegotiation({ resumeTime, shouldPlay, forceRefreshMeta: true });
    },
    [
      canSwitchQuality,
      commitQualityIntent,
      currentMeta?.previewStatus,
      currentTime,
      onQualityChange,
      pendingSeekTargetRef,
      previewStreamUrl,
      quality,
      revealControls,
      src,
      startPreviewNegotiation,
      status,
      switchToOriginalFromGesture,
      videoRef,
    ],
  );

  return {
    currentMeta,
    quality,
    canSwitchQuality,
    previewSizeBytes: effectivePreviewSizeBytes,
    originalSizeBytes: effectiveOriginalSizeBytes,
    metaDurationSec,
    metaDimensions,
    targetStreamUrl,
    abortNegotiation,
    commitQualityIntent,
    startPreviewNegotiation,
    setQuality,
  };
}
