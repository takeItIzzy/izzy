import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import {
  startVideoPlaybackFromGesture,
  unlockVideoElementForGesture,
  type PendingPlaybackIntent,
} from './videoPlayerInteraction';
import type {
  VideoPlaybackRate,
  VideoPlayerStatus,
  VideoPlayerUiStateOverride,
  VideoQuality,
} from './videoPlayerTypes';
import { negotiateRemotePreview } from './videoPreviewNegotiation';

function normalizePositive(value: number | undefined | null): number {
  return value !== undefined && value !== null && Number.isFinite(value) && value > 0 ? value : 0;
}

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
  const metaDurationSec = normalizePositive(currentMeta?.durationSec);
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
    [commitQualityIntent, currentMeta, notifyStatus, previewStreamUrl, src, wakeControls],
  );

  const setQuality = useCallback(
    (nextQuality: VideoQuality) => {
      if (nextQuality === quality && status !== 'error') {
        revealControls();
        return;
      }
      if (nextQuality === 'preview' && (!canSwitchQuality || !previewStreamUrl)) return;
      negotiateAbortRef.current?.abort();
      negotiateAbortRef.current = null;
      if (status === 'idle') {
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
      if (nextQuality === 'original') {
        commitQualityIntent('original', src, resumeTime, shouldPlay);
        return;
      }
      if (currentMeta?.previewStatus === 'ready' || !fetchMediaMetaRef.current) {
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
      videoRef,
    ],
  );

  const playOriginalNow = useCallback(() => {
    negotiateAbortRef.current?.abort();
    negotiateAbortRef.current = null;
    const saved = preparingResumeRef.current;
    preparingResumeRef.current = null;
    const resumeTime = saved?.resumeTime ?? null;
    const shouldPlay = saved?.shouldPlay ?? true;
    if (resumeTime === null && shouldPlay) {
      const started = startVideoPlaybackFromGesture(videoRef.current, {
        targetSrc: src,
        playbackRate: playbackRateRef.current,
        muted: mutedRef.current,
        reloadOnSameSrc: statusRef.current === 'error',
        onPlayBlocked: () => notifyStatus('paused'),
      });
      commitQualityIntent('original', src, null, true, { alreadyStarted: started });
      return;
    }
    if (videoRef.current) {
      if (videoRef.current.getAttribute('src') !== src) {
        videoRef.current.setAttribute('src', src);
      }
      unlockVideoElementForGesture(videoRef.current);
    }
    commitQualityIntent('original', src, resumeTime, shouldPlay);
  }, [commitQualityIntent, mutedRef, notifyStatus, playbackRateRef, src, statusRef, videoRef]);

  return {
    currentMeta,
    quality,
    canSwitchQuality,
    previewSizeBytes: effectivePreviewSizeBytes,
    originalSizeBytes: effectiveOriginalSizeBytes,
    metaDurationSec,
    targetStreamUrl,
    abortNegotiation,
    commitQualityIntent,
    startPreviewNegotiation,
    setQuality,
    playOriginalNow,
  };
}
