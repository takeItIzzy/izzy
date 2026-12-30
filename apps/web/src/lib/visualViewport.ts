import { useEffect } from 'react';

/**
 * Tracks iOS software keyboard height via `window.visualViewport` and writes
 * `--mobile-kb-inset` onto `document.documentElement` (rAF-throttled).
 */
export function useVisualViewportInset(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const root = document.documentElement;
    const vv = window.visualViewport;
    if (!vv) {
      root.style.setProperty('--mobile-kb-inset', '0px');
      return;
    }

    let rafId: number | null = null;
    const apply = () => {
      rafId = null;
      const occluded = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty('--mobile-kb-inset', `${occluded}px`);
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(apply);
    };

    apply();
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      root.style.removeProperty('--mobile-kb-inset');
    };
  }, [enabled]);
}
