import {
  clampVideoTime,
  type VideoPlaybackRate,
  type VideoPlayerStatus,
  type VideoQuality,
} from './videoPlayerTypes';

export const DOUBLE_TAP_WINDOW_MS = 280;

export interface PendingPlaybackIntent {
  readonly targetSrc: string;
  readonly resumeTime: number | null;
  readonly shouldPlay: boolean;
  readonly playbackRate: VideoPlaybackRate;
  readonly muted: boolean;
}

export interface PlaybackResumeVideoElement {
  currentTime: number;
  readonly duration: number;
  readonly error?: { readonly code: number } | null;
  playbackRate: number;
  muted: boolean;
  play(): Promise<void> | void;
  pause(): void;
}

export interface FullscreenCapableContainer {
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export interface WebkitFullscreenVideoElement {
  readonly webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
}

export interface FullscreenCapableDocument {
  readonly fullscreenElement?: Element | null;
  readonly webkitFullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
}

export type ToggleFullscreenResult = 'container' | 'video' | 'exited' | 'unsupported';

export type PlayerKeyboardAction = 'seek_backward' | 'seek_forward' | 'toggle_play';

export interface SurfaceTapRecord {
  readonly time: number;
  readonly side: 'left' | 'right';
}

export type TapTransitionResult =
  | {
      readonly kind: 'double_tap';
      readonly deltaSec: -5 | 5;
      readonly nextRecord: SurfaceTapRecord;
    }
  | { readonly kind: 'single_pending'; readonly nextRecord: SurfaceTapRecord };

export type PlayRejectionOutcome = 'ignore' | 'error' | 'paused';

function getErrorName(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'name' in error && typeof error.name === 'string'
    ? error.name
    : undefined;
}

export function isAbortLikeError(error: unknown): boolean {
  return getErrorName(error) === 'AbortError';
}

export function classifyPlayRejection(
  error: unknown,
  video?: { readonly error?: { readonly code: number } | null } | null,
  currentStatus?: VideoPlayerStatus,
): PlayRejectionOutcome {
  const name = getErrorName(error);
  if (name === 'AbortError') return 'ignore';
  return name === 'NotSupportedError' || video?.error != null || currentStatus === 'error'
    ? 'error'
    : 'paused';
}

function invokeVideoPlay(
  video: { readonly error?: { readonly code: number } | null; play(): Promise<void> | void },
  onPlayBlocked: (nextStatus: 'paused' | 'error') => void,
  getStatus?: () => VideoPlayerStatus,
): boolean {
  const handleErr = (err: unknown) => {
    const outcome = classifyPlayRejection(err, video, getStatus?.());
    if (outcome !== 'ignore') onPlayBlocked(outcome);
  };
  try {
    const result = video.play();
    if (result && typeof result.catch === 'function') void result.catch(handleErr);
    return true;
  } catch (err) {
    handleErr(err);
    return false;
  }
}

export interface ResettableVideoElement {
  readonly currentSrc?: string;
  readonly readyState?: number;
  readonly paused?: boolean;
  getAttribute?(name: string): string | null;
  removeAttribute(name: string): void;
  pause(): void;
  load(): void;
}

export interface GesturePlayVideoElement {
  readonly error?: { readonly code: number } | null;
  playbackRate: number;
  muted: boolean;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  load(): void;
  play(): Promise<void> | void;
}

export function hasActiveVideoSource(
  video: { readonly getAttribute: (name: string) => string | null } | null,
  videoSrc: string | undefined,
): boolean {
  return Boolean(videoSrc || video?.getAttribute('src'));
}

export function resetVideoElementSource(video: ResettableVideoElement | null): boolean {
  if (!video) return false;
  const hasLoadedMedia =
    Boolean(video.currentSrc) ||
    Boolean(video.getAttribute?.('src')) ||
    (typeof video.readyState === 'number' && video.readyState > 0) ||
    video.paused === false;
  if (!hasLoadedMedia) return false;
  video.pause();
  video.removeAttribute('src');
  try {
    video.load();
  } catch {
    /* ignore environments without full HTMLMediaElement.load */
  }
  return true;
}

export function unlockVideoElementForGesture(video: { load(): void } | null): void {
  if (!video) return;
  try {
    video.load();
  } catch {
    /* ignore environments without full HTMLMediaElement.load */
  }
}

export function getVideoBufferedEnd(video: HTMLVideoElement): number {
  const ranges = video.buffered;
  if (ranges.length === 0) return 0;
  try {
    return ranges.end(ranges.length - 1);
  } catch {
    return 0;
  }
}

export interface VideoDimensions {
  readonly width: number;
  readonly height: number;
}

export function normalizePositiveNumber(value: number | undefined | null): number {
  return value !== undefined && value !== null && Number.isFinite(value) && value > 0 ? value : 0;
}

export type SetQualityAction =
  | 'noop'
  | 'switch_original_from_gesture'
  | 'set_idle_quality'
  | 'commit_original'
  | 'commit_preview'
  | 'start_preview_negotiation';

export function resolveSetQualityAction(opts: {
  readonly nextQuality: VideoQuality;
  readonly currentQuality: VideoQuality;
  readonly status: VideoPlayerStatus;
  readonly canSwitchQuality: boolean;
  readonly hasPreviewStreamUrl: boolean;
  readonly hasPreparingResume: boolean;
  readonly isNegotiating: boolean;
  readonly isPreviewReadyOrDirect: boolean;
}): SetQualityAction {
  if (
    opts.nextQuality === 'original' &&
    (opts.status === 'preparing' || opts.status === 'error' || opts.hasPreparingResume)
  ) {
    return 'switch_original_from_gesture';
  }
  if (opts.nextQuality === 'preview' && (opts.status === 'preparing' || opts.isNegotiating)) {
    return 'noop';
  }
  if (opts.nextQuality === opts.currentQuality && opts.status !== 'error') {
    return 'noop';
  }
  if (opts.nextQuality === 'preview' && (!opts.canSwitchQuality || !opts.hasPreviewStreamUrl)) {
    return 'noop';
  }
  if (opts.status === 'idle') {
    return 'set_idle_quality';
  }
  if (opts.nextQuality === 'original') {
    return 'commit_original';
  }
  return opts.isPreviewReadyOrDirect ? 'commit_preview' : 'start_preview_negotiation';
}

export function resolveVideoAspectRatio(
  ...candidates: ReadonlyArray<VideoDimensions | null | undefined>
): number {
  for (const c of candidates) {
    if (c && Number.isFinite(c.width) && Number.isFinite(c.height) && c.width > 0 && c.height > 0) {
      return c.width / c.height;
    }
  }
  return 16 / 9;
}

export function startVideoPlaybackFromGesture(
  video: GesturePlayVideoElement | null,
  opts: {
    readonly targetSrc: string;
    readonly playbackRate: VideoPlaybackRate;
    readonly muted: boolean;
    readonly reloadOnSameSrc?: boolean;
    readonly onPlayBlocked: (nextStatus: 'paused' | 'error') => void;
    readonly getStatus?: () => VideoPlayerStatus;
  },
): boolean {
  if (!video) return false;
  const currentAttr = video.getAttribute('src');
  if (currentAttr !== opts.targetSrc) {
    video.setAttribute('src', opts.targetSrc);
  } else if (opts.reloadOnSameSrc) {
    unlockVideoElementForGesture(video);
  }
  video.playbackRate = opts.playbackRate;
  video.muted = opts.muted;
  return invokeVideoPlay(video, opts.onPlayBlocked, opts.getStatus);
}

export function runGestureVideoPlay(opts: {
  readonly getVideo: () => GesturePlayVideoElement | null;
  readonly targetSrc: string;
  readonly playbackRate: VideoPlaybackRate;
  readonly muted: boolean;
  readonly isErrorStatus: boolean;
  readonly forceReload?: boolean;
  readonly commitSync: (alreadyStarted: boolean) => void;
  readonly onPlayBlocked: (nextStatus: 'paused' | 'error') => void;
  readonly getStatus?: () => VideoPlayerStatus;
  readonly onFallbackIntent: (intent: PendingPlaybackIntent) => void;
}): boolean {
  const video = opts.getVideo();
  if (!video) {
    opts.commitSync(false);
    opts.onFallbackIntent({
      targetSrc: opts.targetSrc,
      resumeTime: null,
      shouldPlay: true,
      playbackRate: opts.playbackRate,
      muted: opts.muted,
    });
    return false;
  }
  const hadSameSrc = video.getAttribute('src') === opts.targetSrc;
  const shouldReload =
    (opts.isErrorStatus || Boolean(opts.forceReload) || video.error != null) && hadSameSrc;
  opts.commitSync(true);
  return startVideoPlaybackFromGesture(opts.getVideo(), {
    targetSrc: opts.targetSrc,
    playbackRate: opts.playbackRate,
    muted: opts.muted,
    reloadOnSameSrc: shouldReload,
    onPlayBlocked: opts.onPlayBlocked,
    getStatus: opts.getStatus,
  });
}

export function shouldApplyPendingIntentImmediately(
  video: { readonly src?: string; readonly currentSrc?: string; readonly readyState: number },
  intent: PendingPlaybackIntent,
): boolean {
  if (intent.resumeTime === null) return true;
  return Boolean(video.currentSrc) && video.currentSrc === video.src && video.readyState >= 1;
}

export function accumulateSeekTarget(opts: {
  readonly pendingTarget: number | null;
  readonly currentTime: number;
  readonly duration: number;
  readonly deltaSec: number;
}): number {
  const base = opts.pendingTarget ?? opts.currentTime;
  return clampVideoTime(base + opts.deltaSec, opts.duration);
}

export function applyPendingPlaybackResume(
  video: PlaybackResumeVideoElement,
  intent: PendingPlaybackIntent,
  onTimeSync: (timeSec: number) => void,
  onPlayBlocked: (nextStatus: 'paused' | 'error') => void,
  getStatus?: () => VideoPlayerStatus,
): void {
  video.playbackRate = intent.playbackRate;
  video.muted = intent.muted;
  if (intent.resumeTime !== null) {
    const clamped = clampVideoTime(intent.resumeTime, video.duration);
    try {
      video.currentTime = clamped;
    } catch {
      /* ignore seek before metadata loaded */
    }
    onTimeSync(clamped);
  }
  if (intent.shouldPlay) {
    invokeVideoPlay(video, onPlayBlocked, getStatus);
  } else {
    video.pause();
    if (getStatus?.() !== 'error') onPlayBlocked('paused');
  }
}

export function isIphoneUserAgent(userAgent: string): boolean {
  return /iPhone|iPod/i.test(userAgent);
}

export function isPlayerInFullscreen(
  container: Element | null,
  video: WebkitFullscreenVideoElement | null,
  doc: FullscreenCapableDocument | null,
): boolean {
  const fsEl = doc?.fullscreenElement ?? doc?.webkitFullscreenElement;
  return Boolean((container && fsEl === container) || video?.webkitDisplayingFullscreen);
}

function swallowPromiseRejection(result: Promise<void> | void): void {
  if (result && typeof result.catch === 'function') void result.catch(() => {});
}

export function togglePlayerFullscreen(
  container: (Element & FullscreenCapableContainer) | null,
  video: WebkitFullscreenVideoElement | null,
  doc: FullscreenCapableDocument | null,
  userAgent: string,
): ToggleFullscreenResult {
  if (
    container &&
    doc &&
    (doc.fullscreenElement === container || doc.webkitFullscreenElement === container)
  ) {
    if (typeof doc.exitFullscreen === 'function') {
      swallowPromiseRejection(doc.exitFullscreen());
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      swallowPromiseRejection(doc.webkitExitFullscreen());
    }
    return 'exited';
  }
  if (video?.webkitDisplayingFullscreen) {
    try {
      video.webkitExitFullscreen?.();
    } catch {
      /* ignore WebKit exit errors */
    }
    return 'exited';
  }
  if (!isIphoneUserAgent(userAgent)) {
    if (container && typeof container.requestFullscreen === 'function') {
      swallowPromiseRejection(container.requestFullscreen());
      return 'container';
    }
    if (container && typeof container.webkitRequestFullscreen === 'function') {
      swallowPromiseRejection(container.webkitRequestFullscreen());
      return 'container';
    }
  }
  if (video && typeof video.webkitEnterFullscreen === 'function') {
    try {
      video.webkitEnterFullscreen();
      return 'video';
    } catch {
      return 'unsupported';
    }
  }
  return 'unsupported';
}

const KEYBOARD_EXCLUDED_SELECTOR =
  '[data-slot="popover-content"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="dialog"], input, textarea, select';

const SURFACE_IGNORE_SELECTOR =
  'button, a, [role="slider"], [role="menu"], [role="menuitem"], [data-slot="popover-content"], [data-video-control-bar="true"]';

function asClosestElement(target: EventTarget | null): {
  closest: (selector: string) => Element | null;
  isContentEditable?: boolean;
} | null {
  if (!target || typeof target !== 'object') return null;
  if ('closest' in target && typeof target.closest === 'function') {
    return target as {
      closest: (selector: string) => Element | null;
      isContentEditable?: boolean;
    };
  }
  return null;
}

export function resolvePlayerKeyboardAction(
  event: {
    readonly key: string;
    readonly code?: string;
    readonly metaKey?: boolean;
    readonly ctrlKey?: boolean;
    readonly altKey?: boolean;
    readonly target: EventTarget | null;
  },
  status: VideoPlayerStatus,
): PlayerKeyboardAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || status === 'preparing') {
    return null;
  }
  const el = asClosestElement(event.target);
  if (el?.isContentEditable || el?.closest(KEYBOARD_EXCLUDED_SELECTOR)) return null;
  const isSpace = event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space';
  if (isSpace) return el?.closest('button, a, [role="button"]') ? null : 'toggle_play';
  if (event.key === 'ArrowLeft') return status === 'idle' ? null : 'seek_backward';
  if (event.key === 'ArrowRight') return status === 'idle' ? null : 'seek_forward';
  return null;
}

export function shouldIgnoreSurfaceTap(target: EventTarget | null): boolean {
  const el = asClosestElement(target);
  return Boolean(el?.closest(SURFACE_IGNORE_SELECTOR));
}

export function resolveTapHalfZone(
  clientX: number,
  rect: Pick<DOMRect, 'left' | 'width'>,
): 'left' | 'right' {
  return clientX - rect.left < rect.width / 2 ? 'left' : 'right';
}

export function classifyTapTransition(
  lastTap: SurfaceTapRecord | null,
  nextTap: SurfaceTapRecord,
  windowMs = DOUBLE_TAP_WINDOW_MS,
): TapTransitionResult {
  if (lastTap && lastTap.side === nextTap.side && nextTap.time - lastTap.time <= windowMs) {
    return {
      kind: 'double_tap',
      deltaSec: nextTap.side === 'left' ? -5 : 5,
      nextRecord: nextTap,
    };
  }
  return { kind: 'single_pending', nextRecord: nextTap };
}

export type SurfaceSingleTapAction = 'play' | 'pause' | 'reveal_controls' | 'none';

export function resolveSurfaceSingleTapAction(opts: {
  readonly status: VideoPlayerStatus;
  readonly controlsVisible: boolean;
  readonly isTouch: boolean;
}): SurfaceSingleTapAction {
  if (opts.status === 'idle' || opts.status === 'paused') return 'play';
  if (opts.status === 'playing')
    return opts.isTouch && !opts.controlsVisible ? 'reveal_controls' : 'pause';
  return 'none';
}

export function shouldRevealControlsOnPointerMove(pointerType: string): boolean {
  return pointerType !== 'touch' && pointerType !== 'pen';
}
