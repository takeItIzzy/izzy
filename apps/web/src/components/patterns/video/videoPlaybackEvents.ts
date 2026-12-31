import type { RefObject, SyntheticEvent } from 'react';
import {
  getVideoBufferedEnd,
  hasActiveVideoSource,
  type PendingPlaybackIntent,
} from './videoPlayerInteraction';
import type {
  VideoPlaybackRate,
  VideoPlayerController,
  VideoPlayerStatus,
} from './videoPlayerTypes';

export const MEDIA_READY_FUTURE_DATA = 3;

export function resolvePlayEventStatus(media: {
  readonly readyState: number;
}): 'playing' | 'loading' {
  return media.readyState >= MEDIA_READY_FUTURE_DATA ? 'playing' : 'loading';
}

export function shouldTransitionToLoadingOnWaiting(status: VideoPlayerStatus): boolean {
  return status !== 'idle' && status !== 'preparing' && status !== 'error';
}

export function shouldTransitionToLoadingOnStalled(
  status: VideoPlayerStatus,
  media: { readonly readyState: number; readonly paused: boolean; readonly ended: boolean },
): boolean {
  if (status === 'idle' || status === 'preparing' || status === 'paused' || status === 'error') {
    return false;
  }
  return !media.paused && !media.ended && media.readyState < MEDIA_READY_FUTURE_DATA;
}

export function resolveCanPlayEventStatus(
  status: VideoPlayerStatus,
  hasPendingIntent: boolean,
  media: { readonly paused: boolean },
): 'playing' | 'paused' | null {
  if (status !== 'loading' || hasPendingIntent) {
    return null;
  }
  return media.paused ? 'paused' : 'playing';
}

export function shouldRecoverPlayingOnTimeUpdate(
  status: VideoPlayerStatus,
  hasPendingIntent: boolean,
  media: { readonly readyState: number; readonly paused: boolean; readonly ended: boolean },
): boolean {
  return (
    status === 'loading' &&
    !hasPendingIntent &&
    !media.paused &&
    !media.ended &&
    media.readyState >= MEDIA_READY_FUTURE_DATA
  );
}

export interface UseVideoElementEventHandlersOptions {
  readonly src: string;
  readonly videoSrc: string | undefined;
  readonly targetStreamUrl: string;
  readonly effectivePlaybackRate: VideoPlaybackRate;
  readonly effectiveMuted: boolean;
  readonly statusRef: RefObject<VideoPlayerStatus>;
  readonly stalledRef: RefObject<boolean>;
  readonly pendingIntentRef: RefObject<PendingPlaybackIntent | null>;
  readonly pendingSeekTargetRef: RefObject<number | null>;
  readonly setVideoDims: (dims: { src: string; width: number; height: number }) => void;
  readonly setBufferedEnd: (value: number) => void;
  readonly syncMetrics: (video: HTMLVideoElement, includeTime?: boolean) => void;
  readonly resumeFromIntent: (video: HTMLVideoElement, intent: PendingPlaybackIntent) => void;
  readonly notifyStatus: (next: VideoPlayerStatus) => void;
}

export function useVideoElementEventHandlers({
  src,
  videoSrc,
  targetStreamUrl,
  effectivePlaybackRate,
  effectiveMuted,
  statusRef,
  stalledRef,
  pendingIntentRef,
  pendingSeekTargetRef,
  setVideoDims,
  setBufferedEnd,
  syncMetrics,
  resumeFromIntent,
  notifyStatus,
}: UseVideoElementEventHandlersOptions): VideoPlayerController['videoEvents'] {
  const isCurrentEventActive = (e: SyntheticEvent<HTMLVideoElement>) =>
    hasActiveVideoSource(e.currentTarget, videoSrc);

  return {
    onLoadedMetadata: (e) => {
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
    onDurationChange: (e) => {
      if (isCurrentEventActive(e)) {
        syncMetrics(e.currentTarget, pendingSeekTargetRef.current === null);
      }
    },
    onTimeUpdate: (e) => {
      if (!isCurrentEventActive(e)) return;
      const video = e.currentTarget;
      syncMetrics(video, pendingSeekTargetRef.current === null);
      if (
        shouldRecoverPlayingOnTimeUpdate(
          statusRef.current,
          pendingIntentRef.current !== null,
          video,
        )
      ) {
        stalledRef.current = false;
        notifyStatus('playing');
      }
    },
    onSeeked: (e) => {
      if (!isCurrentEventActive(e)) return;
      pendingSeekTargetRef.current = null;
      syncMetrics(e.currentTarget, true);
    },
    onProgress: (e) => {
      if (!isCurrentEventActive(e)) return;
      stalledRef.current = false;
      setBufferedEnd(getVideoBufferedEnd(e.currentTarget));
    },
    onPlay: (e) => {
      if (!isCurrentEventActive(e)) return;
      notifyStatus(resolvePlayEventStatus(e.currentTarget));
    },
    onPause: (e) => {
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
    onWaiting: (e) => {
      if (isCurrentEventActive(e) && shouldTransitionToLoadingOnWaiting(statusRef.current)) {
        notifyStatus('loading');
      }
    },
    onStalled: (e) => {
      if (
        isCurrentEventActive(e) &&
        shouldTransitionToLoadingOnStalled(statusRef.current, e.currentTarget)
      ) {
        stalledRef.current = true;
        notifyStatus('loading');
      }
    },
    onCanPlay: (e) => {
      if (!isCurrentEventActive(e)) return;
      stalledRef.current = false;
      const next = resolveCanPlayEventStatus(
        statusRef.current,
        pendingIntentRef.current !== null,
        e.currentTarget,
      );
      if (next) {
        notifyStatus(next);
      }
    },
    onPlaying: (e) => {
      if (!isCurrentEventActive(e)) return;
      stalledRef.current = false;
      notifyStatus('playing');
    },
    onEnded: (e) => {
      if (!isCurrentEventActive(e)) return;
      pendingSeekTargetRef.current = null;
      notifyStatus('paused');
    },
    onError: (e) => {
      if (!isCurrentEventActive(e)) return;
      stalledRef.current = false;
      pendingIntentRef.current = pendingSeekTargetRef.current = null;
      notifyStatus('error');
    },
  };
}
