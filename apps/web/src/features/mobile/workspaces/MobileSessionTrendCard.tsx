import { useEffect, useMemo, useRef } from 'react';
import type { DailySessionActivityPoint } from '@izzy/shared';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import { drawSessionTrendSparkline, readSessionTrendPalette } from './sessionTrendRenderer';

export function MobileSessionTrendCard({
  days,
}: {
  readonly days: readonly DailySessionActivityPoint[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const countsKey = days.map((d) => d.sessionCount).join(',');
  const counts = useMemo(
    () => (countsKey ? countsKey.split(',').map((n) => Number(n) || 0) : []),
    [countsKey],
  );
  const todayCount = counts[counts.length - 1] ?? 0;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const render = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width <= 0 || height <= 0) return;
      const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
      maskCanvasRef.current ??= document.createElement('canvas');
      drawSessionTrendSparkline({
        ctx,
        dpr,
        width,
        height,
        counts,
        palette: readSessionTrendPalette(),
        maskCanvas: maskCanvasRef.current,
      });
    };

    render();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(render) : null;
    resizeObserver?.observe(container);

    const themeObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(render) : null;
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
    };
  }, [counts]);

  return (
    <MobileLiquidGlassCard
      tone="glass"
      className="min-h-[96px]"
      ariaLabel={`近 7 日活跃会话趋势，今日 ${todayCount} 个`}
    >
      <div
        ref={containerRef}
        data-mobile-session-trend-card="true"
        className="relative flex h-full w-full flex-col"
      >
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 block h-full w-full"
        />
        <div className="pointer-events-none relative z-10 flex items-start p-3">
          <span
            data-session-activity-today={todayCount}
            className="font-mono text-[22px] leading-none font-semibold tracking-tight text-foreground tabular-nums"
          >
            {todayCount}
          </span>
        </div>
      </div>
    </MobileLiquidGlassCard>
  );
}
