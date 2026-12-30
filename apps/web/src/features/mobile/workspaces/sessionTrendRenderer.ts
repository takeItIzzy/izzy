export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface SparklinePoint {
  readonly x: number;
  readonly y: number;
}

export interface CubicSegment {
  readonly cp1x: number;
  readonly cp1y: number;
  readonly cp2x: number;
  readonly cp2y: number;
  readonly x: number;
  readonly y: number;
}

export interface SessionTrendPalette {
  readonly strokeStart: Rgb;
  readonly strokeEnd: Rgb;
  readonly dotGrid: Rgb;
  readonly fill: Rgb;
  readonly dotRing: Rgb;
  readonly isDark: boolean;
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

function parseCssColor(raw: string, fallback: Rgb): Rgb {
  const s = raw.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0]! + hex[0]!, 16);
      const g = Number.parseInt(hex[1]! + hex[1]!, 16);
      const b = Number.parseInt(hex[2]! + hex[2]!, 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b };
    } else if (hex.length >= 6) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b };
    }
  }
  const fnMatch = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (fnMatch) {
    const r = Math.round(Number(fnMatch[1]));
    const g = Math.round(Number(fnMatch[2]));
    const b = Math.round(Number(fnMatch[3]));
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return { r, g, b };
  }
  return fallback;
}

export function readSessionTrendPalette(): SessionTrendPalette {
  const styles = getComputedStyle(document.documentElement);
  const isDark = document.documentElement.classList.contains('dark');
  const tealEnd = parseCssColor(
    styles.getPropertyValue('--ds-workflow'),
    isDark ? { r: 148, g: 226, b: 213 } : { r: 23, g: 146, b: 153 },
  );
  const tealStart = parseCssColor(
    styles.getPropertyValue(isDark ? '--ds-wf-aura-success-c3' : '--ds-wf-aura-success-c2'),
    isDark ? { r: 66, g: 181, b: 142 } : { r: 56, g: 192, b: 164 },
  );
  const dotGrid = parseCssColor(
    styles.getPropertyValue('--ds-wf-dot'),
    isDark ? { r: 205, g: 214, b: 244 } : { r: 76, g: 79, b: 105 },
  );
  const dotRing = parseCssColor(
    styles.getPropertyValue('--popover'),
    isDark ? { r: 38, g: 38, b: 56 } : { r: 255, g: 255, b: 255 },
  );
  return {
    strokeStart: tealStart,
    strokeEnd: tealEnd,
    dotGrid,
    fill: tealEnd,
    dotRing,
    isDark,
  };
}

export function computeSparklinePoints(
  counts: readonly number[],
  width: number,
  height: number,
): readonly SparklinePoint[] {
  if (counts.length === 0 || width <= 0 || height <= 0) return [];

  const leftPad = 0;
  const rightPad = 16;
  const topPad = Math.max(34, Math.round(height * 0.36));
  const bottomPad = 14;
  const yTop = Math.min(topPad, Math.max(0, height - bottomPad));
  const yBottom = Math.max(yTop, height - bottomPad);
  const xStart = Math.min(leftPad, Math.max(0, width - rightPad));
  const xEnd = Math.max(xStart, width - rightPad);

  if (counts.length === 1) {
    const val = Math.max(0, counts[0] ?? 0);
    const y = val <= 0 ? yBottom - 4 : yTop + (yBottom - yTop) * 0.42;
    return [{ x: xEnd, y }];
  }

  let max = -Infinity;
  let min = Infinity;
  for (const raw of counts) {
    const v = Math.max(0, raw);
    if (v > max) max = v;
    if (v < min) min = v;
  }

  const spanX = xEnd - xStart;
  const spanY = yBottom - yTop;
  return counts.map((raw, idx) => {
    const v = Math.max(0, raw);
    const x = xStart + (idx / (counts.length - 1)) * spanX;
    let y: number;
    if (max <= 0) {
      y = Math.max(yTop, yBottom - 4);
    } else if (min === max) {
      y = yTop + spanY * 0.42;
    } else {
      y = yBottom - (v / max) * spanY;
    }
    return { x, y };
  });
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline segments.
 * Guarantees C1 smoothness without overshooting local extrema or baseline.
 */
export function computeMonotoneCubicSegments(
  points: readonly SparklinePoint[],
): readonly CubicSegment[] {
  const n = points.length;
  if (n < 2) return [];

  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const dxi = p1.x - p0.x;
    const dyi = p1.y - p0.y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const tangents = Array.from<number>({ length: n }).fill(0);
  tangents[0] = slopes[0]!;
  tangents[n - 1] = slopes[n - 2]!;
  for (let i = 1; i < n - 1; i += 1) {
    const prev = slopes[i - 1]!;
    const next = slopes[i]!;
    tangents[i] = prev * next > 0 ? (prev + next) / 2 : 0;
  }

  for (let i = 0; i < n - 1; i += 1) {
    const d = slopes[i]!;
    if (d === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const alpha = tangents[i]! / d;
    const beta = tangents[i + 1]! / d;
    const sq = alpha * alpha + beta * beta;
    if (sq > 9) {
      const scale = 3 / Math.sqrt(sq);
      tangents[i] = scale * alpha * d;
      tangents[i + 1] = scale * beta * d;
    }
  }

  const segments: CubicSegment[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const h = dx[i]!;
    segments.push({
      cp1x: p0.x + h / 3,
      cp1y: p0.y + (tangents[i]! * h) / 3,
      cp2x: p1.x - h / 3,
      cp2y: p1.y - (tangents[i + 1]! * h) / 3,
      x: p1.x,
      y: p1.y,
    });
  }
  return segments;
}

function traceCurve(
  ctx: CanvasRenderingContext2D,
  points: readonly SparklinePoint[],
  segments: readonly CubicSegment[],
) {
  const first = points[0]!;
  ctx.moveTo(first.x, first.y);
  for (const seg of segments) {
    ctx.bezierCurveTo(seg.cp1x, seg.cp1y, seg.cp2x, seg.cp2y, seg.x, seg.y);
  }
}

function drawCleanGlassBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: SessionTrendPalette,
) {
  const dark = palette.isDark;

  // Strictly neutral diagonal optical glass sheen (zero colored fog)
  const sheen = ctx.createLinearGradient(0, 0, width, height);
  if (dark) {
    sheen.addColorStop(0, rgba(palette.dotGrid, 0.055));
    sheen.addColorStop(0.5, rgba(palette.dotGrid, 0.015));
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.08)');
  } else {
    sheen.addColorStop(0, rgba(palette.dotRing, 0.45));
    sheen.addColorStop(0.55, rgba(palette.dotRing, 0.06));
    sheen.addColorStop(1, rgba(palette.dotGrid, 0.03));
  }
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, width, height);
}

export function drawSessionTrendSparkline(params: {
  readonly ctx: CanvasRenderingContext2D;
  readonly dpr: number;
  readonly width: number;
  readonly height: number;
  readonly counts: readonly number[];
  readonly palette: SessionTrendPalette;
  readonly maskCanvas?: HTMLCanvasElement | null;
}) {
  const { ctx, dpr, width, height, counts, palette, maskCanvas } = params;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const points = computeSparklinePoints(counts, width, height);
  if (points.length === 0) return;

  const segments = computeMonotoneCubicSegments(points);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const dark = palette.isDark;

  // Layer 0: Crystal-clear neutral glass sheen
  drawCleanGlassBackdrop(ctx, width, height, palette);

  let minY = first.y;
  for (const p of points) {
    if (p.y < minY) minY = p.y;
  }

  // Layer 1: Crisp area gradient fill feathered smoothly on both left and right edges
  if (segments.length > 0) {
    const fillCurveArea = (targetCtx: CanvasRenderingContext2D) => {
      targetCtx.beginPath();
      traceCurve(targetCtx, points, segments);
      targetCtx.lineTo(last.x, height);
      targetCtx.lineTo(first.x, height);
      targetCtx.closePath();

      const fillGrad = targetCtx.createLinearGradient(0, Math.max(0, minY - 2), 0, height);
      fillGrad.addColorStop(0, rgba(palette.fill, dark ? 0.26 : 0.22));
      fillGrad.addColorStop(0.52, rgba(palette.fill, dark ? 0.08 : 0.06));
      fillGrad.addColorStop(1, rgba(palette.fill, 0));
      targetCtx.fillStyle = fillGrad;
      targetCtx.fill();
    };

    const mCtx = maskCanvas ? maskCanvas.getContext('2d') : null;
    if (maskCanvas && mCtx) {
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (maskCanvas.width !== targetW) maskCanvas.width = targetW;
      if (maskCanvas.height !== targetH) maskCanvas.height = targetH;

      mCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mCtx.clearRect(0, 0, width, height);
      mCtx.globalCompositeOperation = 'source-over';
      fillCurveArea(mCtx);

      mCtx.globalCompositeOperation = 'destination-in';
      const feather = mCtx.createLinearGradient(first.x, 0, last.x, 0);
      feather.addColorStop(0, 'rgba(0, 0, 0, 0)');
      feather.addColorStop(0.15, 'rgba(0, 0, 0, 1)');
      feather.addColorStop(0.82, 'rgba(0, 0, 0, 1)');
      feather.addColorStop(0.94, 'rgba(0, 0, 0, 0.45)');
      feather.addColorStop(1, 'rgba(0, 0, 0, 0)');
      mCtx.fillStyle = feather;
      mCtx.fillRect(0, 0, width, height);

      mCtx.globalCompositeOperation = 'source-over';
      ctx.drawImage(maskCanvas, 0, 0, width, height);
    } else {
      fillCurveArea(ctx);
    }

    // Layer 2: Tight subtle underglow fading in cleanly from the left edge
    ctx.beginPath();
    traceCurve(ctx, points, segments);
    const glowStroke = ctx.createLinearGradient(first.x, 0, last.x, 0);
    glowStroke.addColorStop(0, rgba(palette.strokeStart, 0));
    glowStroke.addColorStop(0.18, rgba(palette.strokeEnd, dark ? 0.16 : 0.08));
    glowStroke.addColorStop(1, rgba(palette.strokeEnd, dark ? 0.2 : 0.11));
    ctx.strokeStyle = glowStroke;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Layer 3: Razor-crisp primary smooth curve emerging seamlessly from the left edge
    ctx.beginPath();
    traceCurve(ctx, points, segments);
    const strokeGrad = ctx.createLinearGradient(first.x, 0, last.x, 0);
    strokeGrad.addColorStop(0, rgba(palette.strokeStart, 0));
    strokeGrad.addColorStop(0.15, rgba(palette.strokeStart, dark ? 0.72 : 0.72));
    strokeGrad.addColorStop(0.68, rgba(palette.strokeEnd, dark ? 0.94 : 0.94));
    strokeGrad.addColorStop(1, rgba(palette.strokeEnd, 1));
    ctx.strokeStyle = strokeGrad;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // Layer 4: Tight jewel-like today focal dot
  const glow = ctx.createRadialGradient(last.x, last.y, 0, last.x, last.y, 8);
  glow.addColorStop(0, rgba(palette.strokeEnd, dark ? 0.3 : 0.22));
  glow.addColorStop(0.55, rgba(palette.strokeEnd, dark ? 0.1 : 0.07));
  glow.addColorStop(1, rgba(palette.strokeEnd, 0));
  ctx.beginPath();
  ctx.arc(last.x, last.y, 8, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(last.x, last.y, 4.2, 0, Math.PI * 2);
  ctx.fillStyle = rgba(palette.dotRing, 0.98);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(last.x, last.y, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = rgba(palette.strokeEnd, 1);
  ctx.fill();
}
