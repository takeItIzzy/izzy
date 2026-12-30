import { useCallback, useRef, useState } from 'react';
import { computeArcAnchor, computeArcHoldGesture, type ArcAnchor } from './arcCapsuleGeometry';
import type { VoiceHoldIntent } from './voiceDictationHelpers';

export interface VoicePointerTrack {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  currentX: number;
  currentY: number;
  readonly downAt: number;
  readonly buttonEl: HTMLButtonElement;
  releasedEarly: boolean;
  canceledEarly: boolean;
  stopOnRelease: boolean;
}

export function measureAnchorForButton(buttonEl: HTMLButtonElement): ArcAnchor {
  const micRect = buttonEl.getBoundingClientRect();
  const container =
    buttonEl.closest<HTMLElement>('[data-composer-shell]') ??
    buttonEl.closest<HTMLElement>('[data-mobile-sidechat-input-row]');
  const composerRect = container ? container.getBoundingClientRect() : null;
  return computeArcAnchor({
    micRect,
    composerRect,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  });
}

export function useVoiceHoldGesture() {
  const [holdIntent, setHoldIntent] = useState<VoiceHoldIntent>('send');
  const [upProgress, setUpProgress] = useState(0);
  const [clearPull, setClearPull] = useState(0);
  const [keepPull, setKeepPull] = useState(0);
  const [arcAnchor, setArcAnchor] = useState<ArcAnchor | null>(null);

  const holdIntentRef = useRef<VoiceHoldIntent>('send');
  const arcAnchorRef = useRef<ArcAnchor | null>(null);

  const resetHoldGesture = useCallback(() => {
    holdIntentRef.current = 'send';
    setHoldIntent('send');
    setUpProgress(0);
    setClearPull(0);
    setKeepPull(0);
    arcAnchorRef.current = null;
    setArcAnchor(null);
  }, []);

  const hideArcAnchor = useCallback(() => {
    arcAnchorRef.current = null;
    setArcAnchor(null);
  }, []);

  const startHoldGesture = useCallback((pt: VoicePointerTrack) => {
    const anchor = measureAnchorForButton(pt.buttonEl);
    arcAnchorRef.current = anchor;
    setArcAnchor(anchor);
    const gesture = computeArcHoldGesture({
      startX: pt.startX,
      startY: pt.startY,
      currentX: pt.currentX,
      currentY: pt.currentY,
      arcCenterX: anchor.arcCenterX,
      arcCenterY: anchor.arcCenterY,
      prevIntent: 'send',
    });
    holdIntentRef.current = gesture.intent;
    setHoldIntent(gesture.intent);
    setUpProgress(gesture.upProgress);
    setClearPull(gesture.clearPull);
    setKeepPull(gesture.keepPull);
  }, []);

  const updateHoldGesture = useCallback(
    (pt: VoicePointerTrack, clientX: number, clientY: number) => {
      const anchor = arcAnchorRef.current ?? measureAnchorForButton(pt.buttonEl);
      if (!arcAnchorRef.current) {
        arcAnchorRef.current = anchor;
        setArcAnchor(anchor);
      }
      const next = computeArcHoldGesture({
        startX: pt.startX,
        startY: pt.startY,
        currentX: clientX,
        currentY: clientY,
        arcCenterX: anchor.arcCenterX,
        arcCenterY: anchor.arcCenterY,
        prevIntent: holdIntentRef.current,
      });
      if (next.intent !== holdIntentRef.current) {
        holdIntentRef.current = next.intent;
        setHoldIntent(next.intent);
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(12);
        }
      }
      setUpProgress(next.upProgress);
      setClearPull(next.clearPull);
      setKeepPull(next.keepPull);
    },
    [],
  );

  return {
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
  };
}
