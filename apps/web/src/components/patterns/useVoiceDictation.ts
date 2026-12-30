import { useCallback, useEffect, useRef, useState } from 'react';
import { SpeechStreamClient } from '@/api/speechStreamClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { AudioPcmCapture, getSpeechCaptureAvailability } from '@/lib/audioPcmCapture';
import {
  HOLD_THRESHOLD_MS,
  PERMISSION_ABORT_MS,
  VOICE_TOAST_FAILED,
  VOICE_TOAST_HTTPS,
  VOICE_TOAST_PERMISSION,
  ZERO_BARS,
  composeDictationText,
  isPermissionDeniedError,
  type UseVoiceDictationOptions,
  type VoiceDictationController,
  type VoiceDictationPhase,
} from './voiceDictationHelpers';
import { useVoiceHoldGesture, type VoicePointerTrack } from './useVoiceHoldGesture';

export {
  HOLD_THRESHOLD_MS,
  PERMISSION_ABORT_MS,
  SLIDE_UP_KEEP_PX,
  SLIDE_UP_RESET_PX,
  VOICE_TOAST_FAILED,
  VOICE_TOAST_HTTPS,
  VOICE_TOAST_PERMISSION,
  composeDictationText,
  computeSlideUpState,
  type SlideUpState,
  type UseVoiceDictationOptions,
  type VoiceDictationController,
  type VoiceDictationPhase,
  type VoiceHoldIntent,
  type VoiceShellAura,
} from './voiceDictationHelpers';

export function useVoiceDictation(opts: UseVoiceDictationOptions): VoiceDictationController {
  const [phase, setPhase] = useState<VoiceDictationPhase>('idle');
  const [level, setLevel] = useState(0);
  const [bars, setBars] = useState<readonly [number, number, number, number, number]>(ZERO_BARS);
  const {
    holdIntent,
    upProgress,
    clearPull,
    keepPull,
    arcAnchor,
    holdIntentRef,
    resetHoldGesture,
    hideArcAnchor,
    startHoldGesture,
    updateHoldGesture,
  } = useVoiceHoldGesture();

  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  }, [opts]);

  const phaseRef = useRef<VoiceDictationPhase>('idle');
  const pointerRef = useRef<VoicePointerTrack | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);
  const captureRef = useRef<AudioPcmCapture | null>(null);
  const streamRef = useRef<SpeechStreamClient | null>(null);
  const snapshotRef = useRef<{ prefix: string; suffix: string }>({ prefix: '', suffix: '' });
  const runIdRef = useRef(0);
  const liveTextRef = useRef('');
  const errorShownRef = useRef(false);

  const setPhaseSync = useCallback((next: VoiceDictationPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const resetVisuals = useCallback(() => {
    setLevel(0);
    setBars(ZERO_BARS);
    resetHoldGesture();
  }, [resetHoldGesture]);

  const teardownMedia = useCallback(() => {
    captureRef.current?.stop();
    captureRef.current = null;
  }, []);

  const focusInput = useCallback(() => {
    if (optsRef.current.onFocusInput) {
      const focusFn = optsRef.current.onFocusInput;
      window.requestAnimationFrame(() => focusFn());
      return;
    }
    const el = optsRef.current.getInputElement?.();
    if (el) {
      window.requestAnimationFrame(() => el.focus({ preventScroll: true }));
    }
  }, []);

  const captureSnapshot = useCallback(() => {
    const currentText = optsRef.current.getText();
    const el = optsRef.current.getInputElement?.() ?? null;
    if (el instanceof HTMLTextAreaElement && document.activeElement === el) {
      const start = el.selectionStart ?? currentText.length;
      const end = el.selectionEnd ?? currentText.length;
      snapshotRef.current = {
        prefix: currentText.slice(0, start),
        suffix: currentText.slice(end),
      };
      return;
    }
    snapshotRef.current = { prefix: currentText, suffix: '' };
  }, []);

  const enterHoldMode = useCallback(
    (pt: VoicePointerTrack) => {
      startHoldGesture(pt);
      setPhaseSync('recording_hold');
    },
    [startHoldGesture, setPhaseSync],
  );

  const abortToIdle = useCallback(
    (toastMessage?: string) => {
      runIdRef.current += 1;
      clearHoldTimer();
      pointerRef.current = null;
      teardownMedia();
      streamRef.current?.cancel();
      streamRef.current = null;
      resetVisuals();
      setPhaseSync('idle');
      if (toastMessage && !errorShownRef.current) {
        errorShownRef.current = true;
        notifyToast('error', toastMessage);
      }
    },
    [clearHoldTimer, resetVisuals, setPhaseSync, teardownMedia],
  );

  const clearSession = useCallback(() => {
    runIdRef.current += 1;
    clearHoldTimer();
    pointerRef.current = null;
    teardownMedia();
    streamRef.current?.cancel();
    streamRef.current = null;
    const { prefix, suffix } = snapshotRef.current;
    liveTextRef.current = '';
    optsRef.current.setText(composeDictationText(prefix, suffix, ''));
    resetVisuals();
    setPhaseSync('idle');
    focusInput();
  }, [clearHoldTimer, focusInput, resetVisuals, setPhaseSync, teardownMedia]);

  const finalizeSession = useCallback(
    async (autoSend: boolean) => {
      const currentPhase = phaseRef.current;
      if (currentPhase === 'idle' || currentPhase === 'finalizing') return;

      const myRunId = runIdRef.current;
      clearHoldTimer();
      pointerRef.current = null;
      teardownMedia();
      setLevel(0);
      setBars(ZERO_BARS);
      hideArcAnchor();
      setPhaseSync('finalizing');

      const stream = streamRef.current;
      let finalSpoken = liveTextRef.current;
      try {
        if (stream) {
          finalSpoken = await stream.finish();
        }
      } catch {
        if (!errorShownRef.current) {
          errorShownRef.current = true;
          notifyToast('error', VOICE_TOAST_FAILED);
        }
      } finally {
        if (streamRef.current === stream) {
          streamRef.current = null;
        }
      }

      if (runIdRef.current !== myRunId) return;

      const { prefix, suffix } = snapshotRef.current;
      const composed = composeDictationText(prefix, suffix, finalSpoken);
      const hasSpoken = finalSpoken.trim().length > 0;
      if (hasSpoken) {
        optsRef.current.setText(composed);
      }

      resetVisuals();
      setPhaseSync('idle');

      if (autoSend && hasSpoken && optsRef.current.onAutoSend) {
        optsRef.current.onAutoSend(composed);
      } else {
        focusInput();
      }
    },
    [clearHoldTimer, focusInput, hideArcAnchor, resetVisuals, setPhaseSync, teardownMedia],
  );

  const beginCapture = useCallback(
    async (modeHint: 'pointer' | 'click') => {
      const availability = getSpeechCaptureAvailability();
      if (availability === 'insecure_context') {
        notifyToast('error', VOICE_TOAST_HTTPS);
        return;
      }
      if (availability === 'unsupported') {
        notifyToast('error', VOICE_TOAST_FAILED);
        return;
      }

      const myRunId = (runIdRef.current += 1);
      errorShownRef.current = false;
      liveTextRef.current = '';
      captureSnapshot();
      setPhaseSync('arming');

      const stream = new SpeechStreamClient();
      streamRef.current = stream;
      const capture = new AudioPcmCapture();
      captureRef.current = capture;

      stream.openAndStart({
        language: optsRef.current.language,
        hotwords: optsRef.current.hotwords,
        onEvent: (event) => {
          if (runIdRef.current !== myRunId) return;
          if (event.type === 'partial' || event.type === 'final') {
            liveTextRef.current = event.text;
            const { prefix, suffix } = snapshotRef.current;
            optsRef.current.setText(composeDictationText(prefix, suffix, event.text));
          } else if (event.type === 'error') {
            if (!errorShownRef.current) {
              errorShownRef.current = true;
              notifyToast('error', VOICE_TOAST_FAILED);
            }
            if (phaseRef.current !== 'finalizing' && phaseRef.current !== 'idle') {
              abortToIdle();
            }
          }
        },
      });

      if (modeHint === 'pointer') {
        clearHoldTimer();
        holdTimerRef.current = window.setTimeout(() => {
          holdTimerRef.current = null;
          if (runIdRef.current !== myRunId) return;
          const pt = pointerRef.current;
          if (
            pt &&
            !pt.releasedEarly &&
            !pt.canceledEarly &&
            phaseRef.current === 'recording_click'
          ) {
            enterHoldMode(pt);
          }
        }, HOLD_THRESHOLD_MS);
      }

      try {
        await capture.start({
          onPcmChunk: (buf) => {
            if (runIdRef.current !== myRunId) return;
            stream.sendPcm16(buf);
          },
          onLevels: (sample) => {
            if (runIdRef.current !== myRunId) return;
            setLevel(sample.level);
            setBars(sample.bars);
          },
        });
      } catch (err) {
        if (runIdRef.current !== myRunId) return;
        abortToIdle(isPermissionDeniedError(err) ? VOICE_TOAST_PERMISSION : VOICE_TOAST_FAILED);
        return;
      }

      if (runIdRef.current !== myRunId) {
        capture.stop();
        return;
      }

      const pt = pointerRef.current;
      if (modeHint === 'click' || !pt) {
        setPhaseSync('recording_click');
        return;
      }

      const elapsed = performance.now() - pt.downAt;
      if (pt.canceledEarly || (pt.releasedEarly && elapsed > PERMISSION_ABORT_MS)) {
        abortToIdle();
        return;
      }
      if (pt.releasedEarly) {
        clearHoldTimer();
        pointerRef.current = null;
        setPhaseSync('recording_click');
        return;
      }
      if (elapsed >= HOLD_THRESHOLD_MS) {
        enterHoldMode(pt);
      } else {
        setPhaseSync('recording_click');
      }
    },
    [abortToIdle, captureSnapshot, clearHoldTimer, enterHoldMode, setPhaseSync],
  );

  const onPointerDown: React.PointerEventHandler<HTMLButtonElement> = useCallback(
    (e) => {
      if (e.button !== 0 || optsRef.current.enabled === false) return;
      if (phaseRef.current === 'finalizing') return;

      suppressNextClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore capture failures on synthetic events
      }

      if (phaseRef.current === 'recording_click') {
        pointerRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          currentX: e.clientX,
          currentY: e.clientY,
          downAt: performance.now(),
          buttonEl: e.currentTarget,
          releasedEarly: false,
          canceledEarly: false,
          stopOnRelease: true,
        };
        return;
      }

      if (phaseRef.current !== 'idle') return;

      pointerRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        currentX: e.clientX,
        currentY: e.clientY,
        downAt: performance.now(),
        buttonEl: e.currentTarget,
        releasedEarly: false,
        canceledEarly: false,
        stopOnRelease: false,
      };
      void beginCapture('pointer');
    },
    [beginCapture],
  );

  const onPointerMove: React.PointerEventHandler<HTMLButtonElement> = useCallback(
    (e) => {
      const pt = pointerRef.current;
      if (!pt || pt.pointerId !== e.pointerId || pt.stopOnRelease) return;
      pt.currentX = e.clientX;
      pt.currentY = e.clientY;
      if (phaseRef.current === 'recording_hold') {
        updateHoldGesture(pt, e.clientX, e.clientY);
      }
    },
    [updateHoldGesture],
  );

  const onPointerUp: React.PointerEventHandler<HTMLButtonElement> = useCallback(
    (e) => {
      const pt = pointerRef.current;
      if (!pt || pt.pointerId !== e.pointerId) return;
      clearHoldTimer();

      if (pt.stopOnRelease) {
        pointerRef.current = null;
        void finalizeSession(false);
        return;
      }

      if (phaseRef.current === 'arming') {
        pt.releasedEarly = true;
        return;
      }
      if (phaseRef.current === 'recording_hold') {
        const intent = holdIntentRef.current;
        if (intent === 'clear') {
          clearSession();
        } else {
          void finalizeSession(intent === 'send');
        }
        return;
      }
      pointerRef.current = null;
    },
    [clearHoldTimer, clearSession, finalizeSession, holdIntentRef],
  );

  const onPointerCancel: React.PointerEventHandler<HTMLButtonElement> = useCallback(
    (e) => {
      const pt = pointerRef.current;
      if (!pt || pt.pointerId !== e.pointerId) return;
      suppressNextClickRef.current = false;
      clearHoldTimer();
      if (phaseRef.current === 'arming') {
        pt.canceledEarly = true;
        return;
      }
      if (phaseRef.current === 'recording_hold' || phaseRef.current === 'recording_click') {
        void finalizeSession(false);
        return;
      }
      pointerRef.current = null;
    },
    [clearHoldTimer, finalizeSession],
  );

  const onClick: React.MouseEventHandler<HTMLButtonElement> = useCallback(
    (e) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        if (e.detail > 0) return;
      }
      if (optsRef.current.enabled === false) return;
      if (phaseRef.current === 'idle') {
        void beginCapture('click');
      } else if (phaseRef.current === 'recording_click') {
        void finalizeSession(false);
      }
    },
    [beginCapture, finalizeSession],
  );

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      clearHoldTimer();
      teardownMedia();
      streamRef.current?.cancel();
      streamRef.current = null;
    };
  }, [clearHoldTimer, teardownMedia]);

  const isRecording =
    phase === 'arming' || phase === 'recording_click' || phase === 'recording_hold';
  const isHoldMode = phase === 'recording_hold';
  const isFinalizing = phase === 'finalizing';

  return {
    phase,
    isRecording,
    isHoldMode,
    isFinalizing,
    holdIntent,
    upProgress,
    clearPull,
    keepPull,
    arcAnchor,
    level,
    bars,
    shellAura: {
      active: isRecording || isFinalizing,
      level: isFinalizing ? 0.15 : level,
      intent: isHoldMode ? holdIntent : 'send',
    },
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onClick,
    },
    cancel: () => abortToIdle(),
  };
}
