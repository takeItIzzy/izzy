import { useEffect, useState } from 'react';
import { getDesktopBridge } from '@/api/desktopBridge';

export type ShellViewportMode = 'mobile' | 'compact-desktop' | 'desktop';

export const MOBILE_MAX_WIDTH = 767;
export const COMPACT_DESKTOP_MAX_WIDTH = 1024;

export function resolveViewportMode(width: number, isElectron: boolean): ShellViewportMode {
  if (isElectron) return 'desktop';
  if (width <= MOBILE_MAX_WIDTH) return 'mobile';
  if (width <= COMPACT_DESKTOP_MAX_WIDTH) return 'compact-desktop';
  return 'desktop';
}

function readCurrentViewportMode(): ShellViewportMode {
  if (typeof window === 'undefined') return 'desktop';
  return resolveViewportMode(window.innerWidth, getDesktopBridge() !== null);
}

export function useViewportMode(): ShellViewportMode {
  const [mode, setMode] = useState<ShellViewportMode>(readCurrentViewportMode);

  useEffect(() => {
    if (typeof window === 'undefined' || getDesktopBridge() !== null) return;
    if (typeof window.matchMedia !== 'function') return;

    const mqMobile = window.matchMedia(`(max-width: ${MOBILE_MAX_WIDTH}px)`);
    const mqCompact = window.matchMedia(`(max-width: ${COMPACT_DESKTOP_MAX_WIDTH}px)`);
    const sync = () => setMode(readCurrentViewportMode());

    mqMobile.addEventListener('change', sync);
    mqCompact.addEventListener('change', sync);
    return () => {
      mqMobile.removeEventListener('change', sync);
      mqCompact.removeEventListener('change', sync);
    };
  }, []);

  return mode;
}
