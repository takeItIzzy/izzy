import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  classifyTapTransition,
  DOUBLE_TAP_WINDOW_MS,
  isPlayerInFullscreen,
  resolvePlayerKeyboardAction,
  resolveSurfaceSingleTapAction,
  resolveTapHalfZone,
  shouldIgnoreSurfaceTap,
  shouldRevealControlsOnPointerMove,
  togglePlayerFullscreen,
  type FullscreenCapableDocument,
  type SurfaceTapRecord,
  type WebkitFullscreenVideoElement,
} from './videoPlayerInteraction';
import type {
  VideoPlayerStatus,
  VideoPlayerUiStateOverride,
  VideoSeekFeedback,
} from './videoPlayerTypes';

const AUTO_HIDE_DELAY_MS = 2500;
const SEEK_FEEDBACK_DURATION_MS = 700;

export interface VideoGestureActionHandlers {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekBy: (deltaSec: number) => void;
}

export function useVideoSurfaceGestures(opts: {
  readonly containerRef: RefObject<HTMLDivElement | null>;
  readonly videoRef: RefObject<HTMLVideoElement | null>;
  readonly status: VideoPlayerStatus;
  readonly uiStateOverride?: VideoPlayerUiStateOverride;
  readonly handlersRef: RefObject<VideoGestureActionHandlers>;
}) {
  const { containerRef, videoRef, status, uiStateOverride, handlersRef } = opts;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsPinned, setControlsPinned] = useState(false);
  const [controlsAwake, setControlsAwake] = useState(true);
  const [seekFeedback, setSeekFeedback] = useState<VideoSeekFeedback | null>(null);

  const hideTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const feedbackNonceRef = useRef(0);
  const lastPointerTypeRef = useRef('');
  const controlsVisibleOnPointerDownRef = useRef<boolean | null>(null);
  const lastTapRef = useRef<SurfaceTapRecord | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);

  const computedControlsVisible =
    status === 'idle'
      ? false
      : status === 'preparing' ||
        status === 'paused' ||
        status === 'loading' ||
        status === 'error' ||
        controlsPinned ||
        controlsAwake;
  const controlsVisible = uiStateOverride?.controlsVisible ?? computedControlsVisible;
  const effectiveIsFullscreen = uiStateOverride?.isFullscreen ?? isFullscreen;
  const effectiveSeekFeedback =
    uiStateOverride?.seekFeedback !== undefined ? uiStateOverride.seekFeedback : seekFeedback;

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const clearPendingTap = useCallback(() => {
    lastTapRef.current = null;
    controlsVisibleOnPointerDownRef.current = null;
    if (singleTapTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  const clearSeekFeedback = useCallback(() => {
    if (feedbackTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
    setSeekFeedback(null);
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (typeof window === 'undefined') return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setControlsAwake(false);
    }, AUTO_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  const wakeControls = useCallback(() => setControlsAwake(true), []);

  const revealControls = useCallback(() => {
    setControlsAwake(true);
    if (status === 'playing' && !controlsPinned) scheduleAutoHide();
    else clearHideTimer();
  }, [clearHideTimer, controlsPinned, scheduleAutoHide, status]);

  const showSeekFeedback = useCallback((deltaSec: number) => {
    feedbackNonceRef.current += 1;
    setSeekFeedback({
      direction: deltaSec < 0 ? 'backward' : 'forward',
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

  useEffect(() => {
    if (status === 'playing' && !controlsPinned) {
      scheduleAutoHide();
      return clearHideTimer;
    }
    clearHideTimer();
    return undefined;
  }, [clearHideTimer, controlsPinned, scheduleAutoHide, status]);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const doc = document as Document & FullscreenCapableDocument;
    const video = videoRef.current as (HTMLVideoElement & WebkitFullscreenVideoElement) | null;
    const syncFs = () => setIsFullscreen(isPlayerInFullscreen(containerRef.current, video, doc));
    const onWebkitBegin = () => setIsFullscreen(true);
    const onWebkitEnd = () => setIsFullscreen(false);
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    video?.addEventListener('webkitbeginfullscreen', onWebkitBegin);
    video?.addEventListener('webkitendfullscreen', onWebkitEnd);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      video?.removeEventListener('webkitbeginfullscreen', onWebkitBegin);
      video?.removeEventListener('webkitendfullscreen', onWebkitEnd);
    };
  }, [containerRef, videoRef]);

  useEffect(
    () => () => {
      clearHideTimer();
      clearPendingTap();
      if (feedbackTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = null;
      }
    },
    [clearHideTimer, clearPendingTap],
  );

  const toggleFullscreen = useCallback(() => {
    const doc =
      typeof document !== 'undefined' ? (document as Document & FullscreenCapableDocument) : null;
    const video = videoRef.current as (HTMLVideoElement & WebkitFullscreenVideoElement) | null;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    togglePlayerFullscreen(containerRef.current, video, doc, ua);
    revealControls();
  }, [containerRef, revealControls, videoRef]);

  const runSingleSurfaceTap = useCallback(
    (isTouch: boolean, tapControlsVisible: boolean) => {
      const action = resolveSurfaceSingleTapAction({
        status,
        controlsVisible: tapControlsVisible,
        isTouch,
      });
      if (action === 'play') handlersRef.current.play();
      else if (action === 'pause') handlersRef.current.pause();
      else if (action === 'reveal_controls') revealControls();
    },
    [handlersRef, revealControls, status],
  );

  const handleSurfacePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      lastPointerTypeRef.current = event.pointerType;
      controlsVisibleOnPointerDownRef.current = controlsVisible;
    },
    [controlsVisible],
  );

  const handleSurfacePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (shouldRevealControlsOnPointerMove(event.pointerType)) {
        revealControls();
      }
    },
    [revealControls],
  );

  const handleSurfaceClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const tapControlsVisible = controlsVisibleOnPointerDownRef.current ?? controlsVisible;
      controlsVisibleOnPointerDownRef.current = null;
      if (shouldIgnoreSurfaceTap(event.target) || status === 'preparing' || status === 'error') {
        return;
      }
      if (status === 'idle') {
        clearPendingTap();
        handlersRef.current.play();
        return;
      }
      const pt = lastPointerTypeRef.current;
      const isTouch =
        pt === 'touch' ||
        pt === 'pen' ||
        (!pt &&
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(pointer: coarse)').matches);
      if (!isTouch) {
        runSingleSurfaceTap(false, tapControlsVisible);
        return;
      }
      const transition = classifyTapTransition(lastTapRef.current, {
        time: Date.now(),
        side: resolveTapHalfZone(event.clientX, event.currentTarget.getBoundingClientRect()),
      });
      lastTapRef.current = transition.nextRecord;
      if (transition.kind === 'double_tap') {
        if (singleTapTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        handlersRef.current.seekBy(transition.deltaSec);
        return;
      }
      if (singleTapTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (typeof window !== 'undefined') {
        singleTapTimerRef.current = window.setTimeout(() => {
          singleTapTimerRef.current = null;
          runSingleSurfaceTap(true, tapControlsVisible);
        }, DOUBLE_TAP_WINDOW_MS);
      }
    },
    [clearPendingTap, controlsVisible, handlersRef, runSingleSurfaceTap, status],
  );

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const action = resolvePlayerKeyboardAction(event, status);
      if (!action) return;
      event.preventDefault();
      if (action === 'seek_backward') handlersRef.current.seekBy(-5);
      else if (action === 'seek_forward') handlersRef.current.seekBy(5);
      else handlersRef.current.togglePlay();
    },
    [handlersRef, status],
  );

  return {
    isFullscreen: effectiveIsFullscreen,
    controlsVisible,
    seekFeedback: effectiveSeekFeedback,
    wakeControls,
    revealControls,
    setControlsPinned,
    showSeekFeedback,
    clearSeekFeedback,
    clearPendingTap,
    toggleFullscreen,
    handleSurfacePointerDown,
    handleSurfacePointerMove,
    handleSurfaceClick,
    handleKeyDown,
  };
}
