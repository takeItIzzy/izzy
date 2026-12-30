import type { WorkflowInspectorTarget, WorkflowRun } from '@/store/workflowStoreTypes';
import type { ComputedEdgePath } from './workflowGraphLayout';

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface WorkflowEdgePalette {
  readonly borderStrong: Rgb;
  readonly primary: Rgb;
  readonly warning: Rgb;
  readonly muted: Rgb;
  readonly foreground: Rgb;
  readonly card: Rgb;
  readonly success: Rgb;
  readonly isDark: boolean;
}

interface TracedEdgeGeom {
  readonly x1: number;
  readonly y1: number;
  readonly strokeEndX: number;
  readonly strokeEndY: number;
  readonly tipX: number;
  readonly tipY: number;
  readonly angle: number;
}

const ARROW_LEN = 6.2;
const ARROW_HALF_W = 2.75;
const ARROW_NOTCH = 1.6;
const STROKE_INSET = 4.4;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function rgba(color: Rgb, alpha: number): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

function parseCssColor(raw: string, fallback: Rgb): Rgb {
  const s = raw.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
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

function drawStealthArrow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  fillStyle: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-ARROW_LEN, -ARROW_HALF_W);
  ctx.quadraticCurveTo(-ARROW_LEN + ARROW_NOTCH, 0, -ARROW_LEN, ARROW_HALF_W);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function traceSmoothStep(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  railY: number,
) {
  const r = Math.max(0, Math.min(22, Math.abs(x2 - x1) * 0.4, Math.abs(railY - y1) * 0.78));
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  if (r <= 0.5) {
    ctx.lineTo(x1, railY);
    ctx.lineTo(x2, railY);
    ctx.lineTo(x2, y2);
    return;
  }
  ctx.arcTo(x1, railY, x2, railY, r);
  ctx.arcTo(x2, railY, x2, y2, r);
  ctx.lineTo(x2, y2);
}

function traceEdgePath(ctx: CanvasRenderingContext2D, ep: ComputedEdgePath): TracedEdgeGeom {
  if (ep.kind === 'forward') {
    const x1 = ep.x1 + 2.5;
    const tipX = ep.x2 - 2;
    const strokeEndX = tipX - STROKE_INSET;
    ctx.beginPath();
    ctx.moveTo(x1, ep.y1);
    ctx.bezierCurveTo(ep.cx1, ep.cy1, ep.cx2, ep.cy2, strokeEndX, ep.y2);
    const angle = Math.abs(ep.y2 - ep.y1) < 0.5 ? 0 : Math.atan2(ep.y2 - ep.cy2, tipX - ep.cx2);
    return {
      x1,
      y1: ep.y1,
      strokeEndX,
      strokeEndY: ep.y2,
      tipX,
      tipY: ep.y2,
      angle,
    };
  }
  const railY = ep.railY ?? ep.cy1;
  if (ep.kind === 'loop') {
    const y1 = ep.y1 + 2.5;
    const tipY = ep.y2 + 2;
    const strokeEndY = tipY + STROKE_INSET;
    traceSmoothStep(ctx, ep.x1, y1, ep.x2, strokeEndY, railY);
    return {
      x1: ep.x1,
      y1,
      strokeEndX: ep.x2,
      strokeEndY,
      tipX: ep.x2,
      tipY,
      angle: -Math.PI / 2,
    };
  }
  const y1 = ep.y1 - 2.5;
  const tipY = ep.y2 - 2;
  const strokeEndY = tipY - STROKE_INSET;
  traceSmoothStep(ctx, ep.x1, y1, ep.x2, strokeEndY, railY);
  return {
    x1: ep.x1,
    y1,
    strokeEndX: ep.x2,
    strokeEndY,
    tipX: ep.x2,
    tipY,
    angle: Math.PI / 2,
  };
}

function buildPulseGradient(
  ctx: CanvasRenderingContext2D,
  geom: TracedEdgeGeom,
  center: number,
  tailSpan: number,
  headSpan: number,
  color: Rgb,
  midAlpha: number,
  peakAlpha: number,
): CanvasGradient {
  const grad = ctx.createLinearGradient(geom.x1, geom.y1, geom.strokeEndX, geom.strokeEndY);
  const s0 = clamp01(center - tailSpan);
  const s1 = Math.max(s0, clamp01(center - tailSpan * 0.35));
  const s2 = Math.max(s1, clamp01(center));
  const s3 = Math.max(s2, clamp01(center + headSpan));
  grad.addColorStop(s0, rgba(color, 0));
  grad.addColorStop(s1, rgba(color, midAlpha));
  grad.addColorStop(s2, rgba(color, peakAlpha));
  grad.addColorStop(s3, rgba(color, 0));
  return grad;
}

export function readWorkflowEdgePalette(): WorkflowEdgePalette {
  const styles = getComputedStyle(document.documentElement);
  const isDark = document.documentElement.classList.contains('dark');
  return {
    borderStrong: parseCssColor(styles.getPropertyValue('--border-strong'), {
      r: 136,
      g: 136,
      b: 148,
    }),
    primary: parseCssColor(styles.getPropertyValue('--primary'), { r: 114, g: 135, b: 253 }),
    warning: parseCssColor(styles.getPropertyValue('--warning'), { r: 223, g: 142, b: 29 }),
    muted: parseCssColor(styles.getPropertyValue('--muted-foreground'), {
      r: 108,
      g: 111,
      b: 133,
    }),
    foreground: parseCssColor(styles.getPropertyValue('--foreground'), {
      r: 76,
      g: 79,
      b: 105,
    }),
    card: parseCssColor(
      styles.getPropertyValue('--card'),
      isDark ? { r: 38, g: 38, b: 56 } : { r: 255, g: 255, b: 255 },
    ),
    success: parseCssColor(styles.getPropertyValue('--ds-wf-aura-success-c1'), {
      r: 29,
      g: 168,
      b: 136,
    }),
    isDark,
  };
}

export function drawWorkflowEdges(params: {
  readonly ctx: CanvasRenderingContext2D;
  readonly dpr: number;
  readonly totalW: number;
  readonly totalH: number;
  readonly edgePaths: readonly ComputedEdgePath[];
  readonly activeEdges: readonly ComputedEdgePath[];
  readonly activeEdgeIds: ReadonlySet<string>;
  readonly run?: WorkflowRun | null;
  readonly selectedTarget: WorkflowInspectorTarget;
  readonly hoveredEdgeId: string | null;
  readonly palette: WorkflowEdgePalette;
  readonly animate: boolean;
  readonly ts: number;
}) {
  const {
    ctx,
    dpr,
    totalW,
    totalH,
    edgePaths,
    activeEdges,
    activeEdgeIds,
    run,
    selectedTarget,
    hoveredEdgeId,
    palette,
    animate,
    ts,
  } = params;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, totalW, totalH);

  const dark = palette.isDark;
  const activeFilamentRgb: Rgb = dark ? { r: 204, g: 214, b: 255 } : palette.primary;
  const whiteRgb: Rgb = { r: 255, g: 255, b: 255 };

  for (const ep of edgePaths) {
    const isSel = selectedTarget?.type === 'edge' && selectedTarget.id === ep.edge.id;
    const isHov = hoveredEdgeId === ep.edge.id;
    const isActive = activeEdgeIds.has(ep.edge.id);
    const count = run ? (run.edgeTraversals[ep.edge.id] ?? 0) : 0;

    let width = 1.2;
    let haloColor: string | null = null;

    const geom = traceEdgePath(ctx, ep);
    let strokeStyle: string | CanvasGradient;
    let arrowFill: string;

    if (isSel || isHov) {
      width = 1.6;
      strokeStyle = rgba(palette.primary, 0.96);
      arrowFill = rgba(palette.primary, 0.98);
      haloColor = rgba(palette.primary, 0.12);
    } else if (isActive) {
      width = 1.45;
      const grad = ctx.createLinearGradient(geom.x1, geom.y1, geom.strokeEndX, geom.strokeEndY);
      grad.addColorStop(0, rgba(palette.foreground, dark ? 0.3 : 0.34));
      grad.addColorStop(0.55, rgba(palette.primary, 0.82));
      grad.addColorStop(1, rgba(palette.primary, 0.96));
      strokeStyle = grad;
      arrowFill = rgba(palette.primary, 0.96);
    } else if (count > 0) {
      width = 1.3;
      const grad = ctx.createLinearGradient(geom.x1, geom.y1, geom.strokeEndX, geom.strokeEndY);
      grad.addColorStop(0, rgba(palette.foreground, dark ? 0.28 : 0.3));
      grad.addColorStop(0.55, rgba(palette.foreground, dark ? 0.42 : 0.46));
      grad.addColorStop(1, rgba(palette.foreground, dark ? 0.38 : 0.42));
      strokeStyle = grad;
      arrowFill = rgba(palette.foreground, dark ? 0.44 : 0.48);
    } else {
      width = 1.2;
      const grad = ctx.createLinearGradient(geom.x1, geom.y1, geom.strokeEndX, geom.strokeEndY);
      grad.addColorStop(0, rgba(palette.muted, dark ? 0.22 : 0.24));
      grad.addColorStop(0.55, rgba(palette.muted, dark ? 0.36 : 0.4));
      grad.addColorStop(1, rgba(palette.muted, dark ? 0.3 : 0.34));
      strokeStyle = grad;
      arrowFill = rgba(palette.muted, dark ? 0.38 : 0.42);
    }

    if (haloColor) {
      ctx.save();
      traceEdgePath(ctx, ep);
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    traceEdgePath(ctx, ep);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    drawStealthArrow(ctx, geom.tipX, geom.tipY, geom.angle, arrowFill);
  }

  if (animate && activeEdges.length > 0) {
    const cycle = 2800;
    const sweepMs = 2100;
    const rawPhase = (ts % cycle) / sweepMs;
    if (rawPhase < 1) {
      const eased =
        rawPhase < 0.5 ? 2 * rawPhase * rawPhase : 1 - Math.pow(-2 * rawPhase + 2, 2) / 2;
      const env = Math.sin(rawPhase * Math.PI);
      const center = -0.22 + eased * 1.44;
      const tailSpan = 0.28;
      const headSpan = 0.14;

      if (center + headSpan > 0 && center - tailSpan < 1) {
        const activeEdge = activeEdges[activeEdges.length - 1]!;
        const geom = traceEdgePath(ctx, activeEdge);

        // 1. Whisper-soft optical bloom strictly along the pulse peak
        ctx.save();
        traceEdgePath(ctx, activeEdge);
        ctx.strokeStyle = buildPulseGradient(
          ctx,
          geom,
          center,
          tailSpan,
          headSpan,
          palette.primary,
          (dark ? 0.1 : 0.08) * env,
          (dark ? 0.26 : 0.2) * env,
        );
        ctx.lineWidth = 3.6;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();

        // 2. Luminous filament embedded inside the hairline
        ctx.save();
        traceEdgePath(ctx, activeEdge);
        ctx.strokeStyle = buildPulseGradient(
          ctx,
          geom,
          center,
          tailSpan * 0.85,
          headSpan * 0.8,
          activeFilamentRgb,
          0.42 * env,
          0.95 * env,
        );
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();

        // 3. Razor-thin specular white core
        ctx.save();
        traceEdgePath(ctx, activeEdge);
        ctx.strokeStyle = buildPulseGradient(
          ctx,
          geom,
          center,
          tailSpan * 0.55,
          headSpan * 0.5,
          whiteRgb,
          (dark ? 0.36 : 0.3) * env,
          (dark ? 0.92 : 0.78) * env,
        );
        ctx.lineWidth = 0.85;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }
  }
}
