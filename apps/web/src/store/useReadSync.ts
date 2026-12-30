import { useEffect, useRef, useState } from 'react';
import { setActivelyViewedSessionId } from '@/api/wsSessionBridge';
import { useButlerStore } from './butlerStore';
import { useWorkbenchStore } from './useWorkbenchStore';

export const DEFAULT_FOREGROUND_DWELL_MS = 150;

export function isDocumentForeground(requireFocus: boolean): boolean {
  if (typeof document === 'undefined') return true;
  if (document.visibilityState !== 'visible') return false;
  if (requireFocus && typeof document.hasFocus === 'function') {
    return document.hasFocus();
  }
  return true;
}

export interface ForegroundDwellController {
  readonly isActive: () => boolean;
  readonly onGain: () => void;
  readonly onLoss: () => void;
  readonly dispose: () => void;
}

/**
 * Immediate loss on blur/hide; delayed gain so fleeting Alt+Tab / focus passes
 * never clear unread badges across devices.
 */
export function createForegroundDwellController(opts: {
  readonly requireFocus: boolean;
  readonly dwellMs?: number;
  readonly onChange: (active: boolean) => void;
}): ForegroundDwellController {
  const dwellMs = opts.dwellMs ?? DEFAULT_FOREGROUND_DWELL_MS;
  let active = isDocumentForeground(opts.requireFocus);
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    isActive: () => active,
    onGain: () => {
      if (!isDocumentForeground(opts.requireFocus)) {
        clearTimer();
        if (active) {
          active = false;
          opts.onChange(false);
        }
        return;
      }
      if (active || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (isDocumentForeground(opts.requireFocus) && !active) {
          active = true;
          opts.onChange(true);
        }
      }, dwellMs);
    },
    onLoss: () => {
      clearTimer();
      if (active) {
        active = false;
        opts.onChange(false);
      }
    },
    dispose: clearTimer,
  };
}

export interface ReadSyncOptions {
  readonly enabled: boolean;
  readonly requireFocus: boolean;
  readonly viewedSessionId: string | null;
  readonly viewingButler: boolean;
  readonly dwellMs?: number;
}

/**
 * Coordinates foreground-gated, edge-triggered read receipts for the active
 * session and Butler. Only fires on target navigation, foreground dwell
 * completion, or latestSeq strictly increasing so future server-side
 * mark-as-unread rollbacks are never auto-cleared while staring at the screen.
 */
export function useReadSync({
  enabled,
  requireFocus,
  viewedSessionId,
  viewingButler,
  dwellMs = DEFAULT_FOREGROUND_DWELL_MS,
}: ReadSyncOptions): void {
  const [foregroundActive, setForegroundActive] = useState(() =>
    isDocumentForeground(requireFocus),
  );
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  const [prevRequireFocus, setPrevRequireFocus] = useState(requireFocus);
  if (enabled !== prevEnabled || requireFocus !== prevRequireFocus) {
    setPrevEnabled(enabled);
    setPrevRequireFocus(requireFocus);
    if (enabled) {
      setForegroundActive(isDocumentForeground(requireFocus));
    }
  }

  useEffect(() => {
    if (!enabled) {
      setActivelyViewedSessionId(null);
      return;
    }
    const ctrl = createForegroundDwellController({
      requireFocus,
      dwellMs,
      onChange: setForegroundActive,
    });

    const handleVisibility = () => {
      if (isDocumentForeground(requireFocus)) ctrl.onGain();
      else ctrl.onLoss();
    };
    const handleGain = () => ctrl.onGain();
    const handleLoss = () => ctrl.onLoss();

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handleGain);
    if (requireFocus) {
      window.addEventListener('focus', handleGain);
      window.addEventListener('blur', handleLoss);
    }
    return () => {
      ctrl.dispose();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handleGain);
      if (requireFocus) {
        window.removeEventListener('focus', handleGain);
        window.removeEventListener('blur', handleLoss);
      }
    };
  }, [enabled, requireFocus, dwellMs]);

  const effectiveSessionId = enabled && foregroundActive ? viewedSessionId : null;
  const effectiveViewingButler = enabled && foregroundActive && viewingButler;

  useEffect(() => {
    setActivelyViewedSessionId(effectiveSessionId);
    return () => {
      setActivelyViewedSessionId(null);
    };
  }, [effectiveSessionId]);

  useEffect(() => {
    useButlerStore.getState().setViewing(effectiveViewingButler);
    return () => {
      useButlerStore.getState().setViewing(false);
    };
  }, [effectiveViewingButler]);

  const latestCompletedSeq = useWorkbenchStore((s) =>
    effectiveSessionId ? (s.sessionLastCompletedSeqById[effectiveSessionId] ?? 0) : 0,
  );
  const prevSessionEdgeRef = useRef<{ sessionId: string | null; completedSeq: number }>({
    sessionId: null,
    completedSeq: 0,
  });

  useEffect(() => {
    const prev = prevSessionEdgeRef.current;
    prevSessionEdgeRef.current = {
      sessionId: effectiveSessionId,
      completedSeq: latestCompletedSeq,
    };
    if (!effectiveSessionId) return;
    if (effectiveSessionId !== prev.sessionId || latestCompletedSeq > prev.completedSeq) {
      useWorkbenchStore.getState().markSessionRead(effectiveSessionId);
    }
  }, [effectiveSessionId, latestCompletedSeq]);

  const butlerNotifiableSeq = useButlerStore((s) => s.latestNotifiableSeq);
  const prevButlerEdgeRef = useRef<{ viewing: boolean; notifiableSeq: number }>({
    viewing: false,
    notifiableSeq: 0,
  });

  useEffect(() => {
    const prev = prevButlerEdgeRef.current;
    prevButlerEdgeRef.current = {
      viewing: effectiveViewingButler,
      notifiableSeq: butlerNotifiableSeq,
    };
    if (effectiveViewingButler && prev.viewing && butlerNotifiableSeq > prev.notifiableSeq) {
      useButlerStore.getState().markReadToLatest();
    }
  }, [effectiveViewingButler, butlerNotifiableSeq]);
}
