import { prefersReducedMotion } from './workflowFlipMotion';

export interface LocalRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface RunSynchronizedLiquidTabOptions {
  readonly direction: 'fission' | 'absorb';
  readonly canvas: HTMLCanvasElement | null;
  readonly childEl: HTMLElement | null;
  readonly sourceRect: LocalRect;
  readonly targetRect: LocalRect;
  readonly toneColorVar: string;
  readonly durationMs?: number;
  readonly onDone?: () => void;
}

interface MetaballTabFrameOptions {
  readonly ctx: CanvasRenderingContext2D;
  readonly fieldCanvas: HTMLCanvasElement;
  readonly outCanvas: HTMLCanvasElement;
  readonly hostW: number;
  readonly hostH: number;
  readonly source: LocalRect;
  readonly target: LocalRect;
  readonly toneColorVar: string;
  readonly progress: number;
  readonly overallAlpha: number;
}

function readCssValue(varName: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return raw || fallback;
}

function parseCssRgba(
  raw: string,
  fallback: readonly [number, number, number, number],
): [number, number, number, number] {
  const s = raw.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hexMatch) {
    const h = hexMatch[1]!;
    const full =
      h.length === 3
        ? h
            .split('')
            .map((c) => c + c)
            .join('')
        : h;
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
      1,
    ];
  }
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i.exec(s);
  if (rgbMatch) {
    return [
      Number(rgbMatch[1]),
      Number(rgbMatch[2]),
      Number(rgbMatch[3]),
      rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]),
    ];
  }
  return [fallback[0], fallback[1], fallback[2], fallback[3]];
}

function rgbaStr(c: readonly [number, number, number, number], alphaMul = 1): string {
  const alpha = Math.max(0, Math.min(1, c[3] * alphaMul)).toFixed(3);
  return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha})`;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutSpring(t: number): number {
  const c1 = 1.05;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function paintHorizontalTabMetaballFrame(opts: MetaballTabFrameOptions): void {
  const {
    ctx,
    fieldCanvas,
    outCanvas,
    hostW,
    hostH,
    source,
    target,
    toneColorVar,
    progress,
    overallAlpha,
  } = opts;
  ctx.clearRect(0, 0, hostW, hostH);
  if (overallAlpha <= 0.015) return;

  const isDark = document.documentElement.classList.contains('dark');
  const glassBase = parseCssRgba(
    readCssValue('--ds-mobile-glass-bg-elevated', ''),
    isDark ? [30, 32, 52, 0.86] : [255, 255, 255, 0.92],
  );
  const accent = parseCssRgba(
    readCssValue(toneColorVar, readCssValue('--ds-wf-aura-running-c1', '')),
    [85, 124, 248, 1],
  );
  const sheen = parseCssRgba(
    readCssValue('--ds-wf-glass-sheen-1', ''),
    isDark ? [255, 255, 255, 0.16] : [255, 255, 255, 0.58],
  );
  const rimShade = parseCssRgba(
    readCssValue('--border-strong', ''),
    isDark ? [205, 214, 244, 0.2] : [76, 79, 105, 0.18],
  );

  const pad = 18;
  const roiLeft = Math.max(0, Math.floor(Math.min(source.left, target.left) - pad));
  const roiTop = Math.max(0, Math.floor(Math.min(source.top, target.top) - pad));
  const roiRight = Math.min(
    hostW,
    Math.ceil(Math.max(source.left + source.width, target.left + target.width) + pad),
  );
  const roiBottom = Math.min(
    hostH,
    Math.ceil(Math.max(source.top + source.height, target.top + target.height) + pad),
  );
  const roiW = Math.max(8, roiRight - roiLeft);
  const roiH = Math.max(8, roiBottom - roiTop);

  if (fieldCanvas.width !== roiW || fieldCanvas.height !== roiH) {
    fieldCanvas.width = roiW;
    fieldCanvas.height = roiH;
    outCanvas.width = roiW;
    outCanvas.height = roiH;
  }

  const fCtx = fieldCanvas.getContext('2d', { willReadFrequently: true });
  const oCtx = outCanvas.getContext('2d');
  if (!fCtx || !oCtx) return;

  const sx = source.left - roiLeft;
  const sy = source.top - roiTop;
  const tx = target.left - roiLeft;
  const ty = target.top - roiTop;
  const scx = sx + source.width / 2;
  const scy = sy + source.height / 2;
  const tcx = tx + target.width / 2;
  const tcy = ty + target.height / 2;
  const blurPx = 5;
  const radius = 10;

  // Meniscus pinch envelope: thick unified bridge early, narrows smoothly, snaps cleanly near t=0.76
  const bridgeStrength = progress < 0.76 ? 1 - Math.pow(progress / 0.76, 1.9) : 0;

  fCtx.clearRect(0, 0, roiW, roiH);
  fCtx.filter = `blur(${blurPx}px)`;
  fCtx.fillStyle = rgbaStr([0, 0, 0, 1]);

  traceRoundedRect(fCtx, sx, sy, Math.max(4, source.width), Math.max(4, source.height), radius);
  fCtx.fill();

  traceRoundedRect(fCtx, tx, ty, Math.max(4, target.width), Math.max(4, target.height), radius);
  fCtx.fill();

  if (bridgeStrength > 0.04) {
    const by = (scy + tcy) * 0.5;
    const edgeGap = Math.max(0, Math.max(tx - (sx + source.width), sx - (tx + target.width)));
    const neckR = Math.max(7, source.height * 0.42) * (0.32 + 0.68 * bridgeStrength);

    if (edgeGap < 48) {
      const steps = 3;
      for (let i = 0; i < steps; i += 1) {
        const u = (i + 1) / (steps + 1);
        const px = lerp(scx, tcx, u);
        const r = neckR * (i === 1 ? 0.92 : 1.05);
        fCtx.beginPath();
        fCtx.arc(px, by, r, 0, Math.PI * 2);
        fCtx.fill();
      }
    }
  }
  fCtx.filter = 'none';

  const img = fCtx.getImageData(0, 0, roiW, roiH);
  const data = img.data;
  const threshold = 104;
  const slope = 5.2;
  for (let i = 3; i < data.length; i += 4) {
    const v = (data[i]! - threshold) * slope;
    data[i] = v <= 0 ? 0 : v >= 255 ? 255 : v;
  }
  oCtx.globalCompositeOperation = 'source-over';
  oCtx.clearRect(0, 0, roiW, roiH);
  oCtx.putImageData(img, 0, 0);

  oCtx.globalCompositeOperation = 'source-in';
  const fillGrad = oCtx.createLinearGradient(sx, sy, tx + target.width, ty + target.height);
  fillGrad.addColorStop(0, rgbaStr(glassBase, isDark ? 0.96 : 0.98));
  fillGrad.addColorStop(0.5, rgbaStr(glassBase, isDark ? 0.84 : 0.92));
  fillGrad.addColorStop(1, rgbaStr(glassBase, isDark ? 0.95 : 0.97));
  oCtx.fillStyle = fillGrad;
  oCtx.fillRect(0, 0, roiW, roiH);

  oCtx.globalCompositeOperation = 'source-atop';
  const dist = Math.hypot(tcx - scx, tcy - scy);
  const auraGrad = oCtx.createRadialGradient(scx, scy, 4, scx, scy, Math.max(52, dist * 1.15));
  auraGrad.addColorStop(0, rgbaStr(accent, 0.24));
  auraGrad.addColorStop(0.55, rgbaStr(accent, 0.09));
  auraGrad.addColorStop(1, rgbaStr(accent, 0));
  oCtx.fillStyle = auraGrad;
  oCtx.fillRect(0, 0, roiW, roiH);

  const sheenGrad = oCtx.createLinearGradient(0, 0, roiW, roiH);
  sheenGrad.addColorStop(0, rgbaStr(sheen, isDark ? 0.92 : 1));
  sheenGrad.addColorStop(0.32, rgbaStr(sheen, 0.22));
  sheenGrad.addColorStop(1, rgbaStr(rimShade, isDark ? 0.34 : 0.22));
  oCtx.fillStyle = sheenGrad;
  oCtx.fillRect(0, 0, roiW, roiH);

  ctx.save();
  ctx.globalAlpha = overallAlpha;
  ctx.shadowColor = rgbaStr(rimShade, isDark ? 0.56 : 0.38);
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.drawImage(outCanvas, roiLeft, roiTop, roiW, roiH);
  ctx.restore();
}

function setupCanvasForHost(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  hostW: number;
  hostH: number;
} | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const host = canvas.parentElement;
  const rect = host
    ? host.getBoundingClientRect()
    : { width: window.innerWidth, height: window.innerHeight };
  const hostW = Math.max(1, Math.round(rect.width));
  const hostH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = hostW * dpr;
  canvas.height = hostH * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, hostW, hostH };
}

/**
 * Drives the tab bar child pill horizontal bud/absorb and live bounded-ROI metaball neck
 * on ONE rAF clock. Automatically degrades to instant cleanup when reduced motion is enabled.
 */
export function runSynchronizedLiquidTab(opts: RunSynchronizedLiquidTabOptions): () => void {
  const { direction, canvas, childEl, sourceRect, targetRect, toneColorVar, onDone } = opts;
  const durationMs = opts.durationMs ?? (direction === 'fission' ? 360 : 240);

  const cleanup = () => {
    if (childEl) {
      childEl.style.transform = '';
      childEl.style.opacity = '';
      childEl.style.willChange = '';
    }
    if (canvas) {
      const c = canvas.getContext('2d');
      if (c) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  };

  if (prefersReducedMotion()) {
    cleanup();
    onDone?.();
    return () => {};
  }

  const setup = canvas ? setupCanvasForHost(canvas) : null;
  const fieldCanvas = document.createElement('canvas');
  const outCanvas = document.createElement('canvas');
  const startTime = performance.now();
  let rafId = 0;

  if (childEl) childEl.style.willChange = 'transform, opacity';
  const startLeft = sourceRect.left + sourceRect.width - Math.min(targetRect.width * 0.45, 36);

  const tick = (now: number) => {
    const raw = Math.min(1, (now - startTime) / durationMs);
    const t = direction === 'fission' ? raw : 1 - raw;
    const p = direction === 'fission' ? easeOutSpring(raw) : 1 - easeInCubic(raw);
    const curLeft = lerp(startLeft, targetRect.left, Math.min(1.04, p));
    const curRect: LocalRect = {
      left: curLeft,
      top: targetRect.top,
      width: targetRect.width,
      height: targetRect.height,
    };

    if (childEl) {
      const dx = curLeft - targetRect.left;
      const sx = 0.72 + 0.28 * Math.min(1, p);
      childEl.style.transform = `translate3d(${dx.toFixed(2)}px, 0, 0) scaleX(${sx.toFixed(3)})`;
      childEl.style.opacity =
        direction === 'fission'
          ? Math.min(1, raw * 2.4).toFixed(3)
          : Math.max(0, 1 - raw * 1.15).toFixed(3);
    }

    if (setup) {
      const alpha =
        direction === 'fission'
          ? Math.max(0, 1 - Math.pow(raw, 2.1))
          : Math.max(0, Math.sin(raw * Math.PI));
      paintHorizontalTabMetaballFrame({
        ctx: setup.ctx,
        fieldCanvas,
        outCanvas,
        hostW: setup.hostW,
        hostH: setup.hostH,
        source: sourceRect,
        target: curRect,
        toneColorVar,
        progress: t,
        overallAlpha: alpha,
      });
    }

    if (raw < 1) {
      rafId = window.requestAnimationFrame(tick);
    } else {
      cleanup();
      onDone?.();
    }
  };

  rafId = window.requestAnimationFrame(tick);
  return () => {
    window.cancelAnimationFrame(rafId);
    cleanup();
  };
}
