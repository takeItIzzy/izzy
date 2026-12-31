import { useSyncExternalStore } from 'react';
import { getDesktopBridge } from '@/api/desktopBridge';

export type ShellViewportMode = 'mobile' | 'compact-desktop' | 'desktop';

export const MOBILE_MAX_WIDTH = 767;
export const COMPACT_DESKTOP_MAX_WIDTH = 1024;
export const MOBILE_LANDSCAPE_MAX_HEIGHT = 500;

export const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_MAX_WIDTH}px), (pointer: coarse) and (max-height: ${MOBILE_LANDSCAPE_MAX_HEIGHT}px)`;
export const COMPACT_DESKTOP_MEDIA_QUERY = `(max-width: ${COMPACT_DESKTOP_MAX_WIDTH}px)`;

export interface ViewportResolutionOptions {
  readonly height?: number;
  readonly coarsePointer?: boolean;
}

export function resolveViewportMode(
  width: number,
  isElectron: boolean,
  options?: ViewportResolutionOptions,
): ShellViewportMode {
  if (isElectron) return 'desktop';
  if (width <= MOBILE_MAX_WIDTH) return 'mobile';
  if (
    options?.coarsePointer &&
    options.height !== undefined &&
    options.height <= MOBILE_LANDSCAPE_MAX_HEIGHT
  ) {
    return 'mobile';
  }
  if (width <= COMPACT_DESKTOP_MAX_WIDTH) return 'compact-desktop';
  return 'desktop';
}

export function readCurrentViewportMode(): ShellViewportMode {
  if (typeof window === 'undefined') return 'desktop';
  if (getDesktopBridge() !== null) return 'desktop';
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia(MOBILE_MEDIA_QUERY).matches) return 'mobile';
    if (window.matchMedia(COMPACT_DESKTOP_MEDIA_QUERY).matches) return 'compact-desktop';
    return 'desktop';
  }
  return resolveViewportMode(window.innerWidth, false, { height: window.innerHeight });
}

export function subscribeViewportMode(onChange: () => void): () => void {
  if (typeof window === 'undefined' || getDesktopBridge() !== null) {
    return () => {};
  }

  const mqMobile =
    typeof window.matchMedia === 'function' ? window.matchMedia(MOBILE_MEDIA_QUERY) : null;
  const mqCompact =
    typeof window.matchMedia === 'function' ? window.matchMedia(COMPACT_DESKTOP_MEDIA_QUERY) : null;

  mqMobile?.addEventListener('change', onChange);
  mqCompact?.addEventListener('change', onChange);
  window.addEventListener('resize', onChange);
  window.addEventListener('orientationchange', onChange);

  return () => {
    mqMobile?.removeEventListener('change', onChange);
    mqCompact?.removeEventListener('change', onChange);
    window.removeEventListener('resize', onChange);
    window.removeEventListener('orientationchange', onChange);
  };
}

export function useViewportMode(): ShellViewportMode {
  return useSyncExternalStore(subscribeViewportMode, readCurrentViewportMode, () => 'desktop');
}
