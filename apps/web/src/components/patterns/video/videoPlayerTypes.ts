import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  SyntheticEvent,
} from 'react';
import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import { formatFileSize } from '@/lib/attachments';
import type { VideoDimensions } from './videoPlayerInteraction';

export type VideoPlayerStatus = 'idle' | 'preparing' | 'loading' | 'playing' | 'paused' | 'error';

export type VideoQuality = 'preview' | 'original';

export const VIDEO_PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;
export type VideoPlaybackRate = (typeof VIDEO_PLAYBACK_RATES)[number];

export interface VideoSeekFeedback {
  readonly direction: 'backward' | 'forward';
  readonly label: '-5s' | '+5s';
  readonly nonce: number;
}

/**
 * Optional display state overrides for SSR tests and isolated UI previews.
 */
export interface VideoPlayerUiStateOverride {
  readonly status?: VideoPlayerStatus;
  readonly currentTime?: number;
  readonly duration?: number;
  readonly bufferedEnd?: number;
  readonly muted?: boolean;
  readonly playbackRate?: VideoPlaybackRate;
  readonly quality?: VideoQuality;
  readonly canSwitchQuality?: boolean;
  readonly previewSizeBytes?: number | null;
  readonly originalSizeBytes?: number | null;
  readonly isFullscreen?: boolean;
  readonly controlsVisible?: boolean;
  readonly seekFeedback?: VideoSeekFeedback | null;
  readonly posterFailed?: boolean;
  readonly rateMenuOpen?: boolean;
  readonly qualityMenuOpen?: boolean;
}

export interface MediaVideoPlayerProps {
  readonly src: string;
  readonly title?: string;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly isRemote?: boolean;
  readonly sizeBytes?: number;
  readonly durationSec?: number;
  readonly previewSizeBytes?: number;
  readonly active?: boolean;
  readonly autoPlay?: boolean;
  readonly compact?: boolean;
  readonly fillHeight?: boolean;
  readonly className?: string;
  readonly videoClassName?: string;
  /**
   * Optional remote media-meta fetcher for duration and preview status negotiation.
   */
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly uiStateOverride?: VideoPlayerUiStateOverride;
  readonly onStatusChange?: (status: VideoPlayerStatus) => void;
  readonly onQualityChange?: (quality: VideoQuality) => void;
}

export type UseVideoPlayerControllerOptions = Pick<
  MediaVideoPlayerProps,
  | 'src'
  | 'previewStreamUrl'
  | 'isRemote'
  | 'sizeBytes'
  | 'durationSec'
  | 'previewSizeBytes'
  | 'active'
  | 'autoPlay'
  | 'compact'
  | 'fetchMediaMeta'
  | 'uiStateOverride'
  | 'onStatusChange'
  | 'onQualityChange'
>;

export interface VideoPlayerController {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly containerEl: HTMLDivElement | null;
  readonly setContainerNode: (node: HTMLDivElement | null) => void;
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly videoSrc: string | undefined;
  readonly preload: 'none' | 'metadata' | 'auto';
  readonly shouldAutoPlay: boolean;
  readonly status: VideoPlayerStatus;
  readonly currentTime: number;
  readonly duration: number;
  readonly bufferedEnd: number;
  readonly muted: boolean;
  readonly playbackRate: VideoPlaybackRate;
  readonly quality: VideoQuality;
  readonly canSwitchQuality: boolean;
  readonly previewSizeBytes: number | null;
  readonly originalSizeBytes: number | null;
  readonly isFullscreen: boolean;
  readonly controlsVisible: boolean;
  readonly seekFeedback: VideoSeekFeedback | null;
  readonly intrinsicDimensions: VideoDimensions | null;
  readonly play: () => void;
  readonly pause: () => void;
  readonly togglePlay: () => void;
  readonly seekTo: (timeSec: number) => void;
  readonly seekBy: (deltaSec: number) => void;
  readonly toggleMute: () => void;
  readonly setPlaybackRate: (rate: VideoPlaybackRate) => void;
  readonly setQuality: (quality: VideoQuality) => void;
  readonly toggleFullscreen: () => void;
  readonly revealControls: () => void;
  readonly setControlsPinned: (pinned: boolean) => void;
  readonly handleSurfacePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly handleSurfacePointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly handleSurfaceClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
  readonly handleKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  readonly videoEvents: {
    readonly onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onDurationChange: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onTimeUpdate: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onSeeked: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onProgress: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onPlay: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onPause: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onWaiting: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onStalled: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onCanPlay: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onPlaying: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onEnded: (e: SyntheticEvent<HTMLVideoElement>) => void;
    readonly onError: (e: SyntheticEvent<HTMLVideoElement>) => void;
  };
}

export function clampVideoTime(value: number, duration: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(value, duration);
  }
  return value;
}

export function formatVideoTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatQualityLabel(quality: VideoQuality, sizeBytes?: number | null): string {
  const base = quality === 'preview' ? '流畅' : '原画';
  if (
    sizeBytes !== undefined &&
    sizeBytes !== null &&
    Number.isFinite(sizeBytes) &&
    sizeBytes >= 0
  ) {
    return `${base} · ${formatFileSize(sizeBytes)}`;
  }
  return base;
}

export function formatIdleMetaBadge(
  durationSec?: number | null,
  sizeBytes?: number | null,
): string | null {
  const parts: string[] = [];
  if (
    durationSec !== undefined &&
    durationSec !== null &&
    Number.isFinite(durationSec) &&
    durationSec > 0
  ) {
    parts.push(formatVideoTime(durationSec));
  }
  if (
    sizeBytes !== undefined &&
    sizeBytes !== null &&
    Number.isFinite(sizeBytes) &&
    sizeBytes >= 0
  ) {
    parts.push(formatFileSize(sizeBytes));
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
