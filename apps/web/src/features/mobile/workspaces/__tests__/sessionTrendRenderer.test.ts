import { describe, expect, it, vi } from 'vitest';
import {
  computeMonotoneCubicSegments,
  computeSparklinePoints,
  drawSessionTrendSparkline,
  type SessionTrendPalette,
} from '../sessionTrendRenderer';

function evalCubic(p0: number, cp1: number, cp2: number, p1: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * cp1 + 3 * mt * t * t * cp2 + t * t * t * p1;
}

const SAMPLE_PALETTE: SessionTrendPalette = {
  strokeStart: { r: 56, g: 192, b: 164 },
  strokeEnd: { r: 23, g: 146, b: 153 },
  dotGrid: { r: 76, g: 79, b: 105 },
  fill: { r: 23, g: 146, b: 153 },
  dotRing: { r: 255, g: 255, b: 255 },
  isDark: false,
};

function createMockContext() {
  const linearGrads: Array<{ addColorStop: ReturnType<typeof vi.fn> }> = [];
  const radialGrads: Array<{ addColorStop: ReturnType<typeof vi.fn> }> = [];
  const setTransform = vi.fn();
  const clearRect = vi.fn();
  const bezierCurveTo = vi.fn();
  const arc = vi.fn();
  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const compositeOps: string[] = [];
  const createLinearGradient = vi.fn(() => {
    const grad = { addColorStop: vi.fn() };
    linearGrads.push(grad);
    return grad;
  });
  const createRadialGradient = vi.fn(() => {
    const grad = { addColorStop: vi.fn() };
    radialGrads.push(grad);
    return grad;
  });

  let currentOp = 'source-over';
  const ctx = {
    setTransform,
    clearRect,
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo,
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    arc,
    fillRect,
    drawImage,
    createLinearGradient,
    createRadialGradient,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    lineCap: 'butt',
    lineJoin: 'miter',
    get globalCompositeOperation() {
      return currentOp;
    },
    set globalCompositeOperation(value: string) {
      compositeOps.push(value);
      currentOp = value;
    },
  } as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    linearGrads,
    radialGrads,
    setTransform,
    clearRect,
    bezierCurveTo,
    arc,
    fillRect,
    drawImage,
    compositeOps,
    createLinearGradient,
    createRadialGradient,
  };
}

describe('sessionTrendRenderer', () => {
  it('computes full-bleed left and safely padded right sparkline points across inputs', () => {
    expect(computeSparklinePoints([], 180, 96)).toEqual([]);
    expect(computeSparklinePoints([1, 2], 0, 96)).toEqual([]);

    const single = computeSparklinePoints([3], 180, 96);
    expect(single).toHaveLength(1);
    expect(single[0]!.x).toBe(164);
    expect(single[0]!.y).toBeGreaterThanOrEqual(34);
    expect(single[0]!.y).toBeLessThanOrEqual(82);

    const zeros = computeSparklinePoints([0, 0, 0, 0, 0, 0, 0], 180, 96);
    expect(zeros).toHaveLength(7);
    expect(new Set(zeros.map((p) => p.y)).size).toBe(1);
    expect(zeros[0]!.x).toBe(0);
    expect(zeros[6]!.x).toBe(164);

    const constant = computeSparklinePoints([4, 4, 4, 4, 4, 4, 4], 180, 96);
    expect(new Set(constant.map((p) => p.y)).size).toBe(1);
    expect(constant[0]!.y).toBeLessThan(zeros[0]!.y);

    const mixed = computeSparklinePoints([0, 2, 5, 1, 4, 0, 3], 180, 96);
    expect(mixed[0]!.x).toBe(0);
    expect(mixed[6]!.x).toBe(164);
    for (const p of mixed) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(164);
      expect(p.y).toBeGreaterThanOrEqual(35);
      expect(p.y).toBeLessThanOrEqual(82);
    }
    expect(mixed[2]!.y).toBe(35);
    expect(mixed[0]!.y).toBe(82);
  });

  it('produces monotone cubic segments without overshooting local extrema', () => {
    const counts = [0, 0, 5, 0, 0, 4, 2];
    const points = computeSparklinePoints(counts, 200, 100);
    const segments = computeMonotoneCubicSegments(points);
    expect(segments).toHaveLength(points.length - 1);

    for (let i = 0; i < segments.length; i += 1) {
      const p0 = points[i]!;
      const seg = segments[i]!;
      const minY = Math.min(p0.y, seg.y) - 1e-6;
      const maxY = Math.max(p0.y, seg.y) + 1e-6;
      for (let step = 0; step <= 20; step += 1) {
        const t = step / 20;
        const y = evalCubic(p0.y, seg.cp1y, seg.cp2y, seg.y, t);
        expect(y).toBeGreaterThanOrEqual(minY);
        expect(y).toBeLessThanOrEqual(maxY);
      }
    }
  });

  it('draws clean glass sheen, feathered area via offscreen mask canvas, and tight today focal dot', () => {
    const main = createMockContext();
    const mask = createMockContext();
    const maskCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => mask.ctx),
    } as unknown as HTMLCanvasElement;

    drawSessionTrendSparkline({
      ctx: main.ctx,
      dpr: 2,
      width: 180,
      height: 96,
      counts: [1, 3, 2, 5, 4, 6, 5],
      palette: SAMPLE_PALETTE,
      maskCanvas,
    });

    // Main canvas setup + single neutral glass sheen fillRect
    expect(main.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(main.clearRect).toHaveBeenCalledWith(0, 0, 180, 96);
    expect(main.fillRect).toHaveBeenCalledTimes(1);
    // Only 1 radial gradient (tight today focal dot halo, zero background fog blobs)
    expect(main.createRadialGradient).toHaveBeenCalledTimes(1);
    // Only the 3 today dot arcs (halo, ring, core)
    expect(main.arc).toHaveBeenCalledTimes(3);
    // Main canvas curves: underglow + primary stroke = 6 * 2 = 12; mask canvas fill = 6
    expect(main.bezierCurveTo).toHaveBeenCalledTimes(12);
    expect(mask.bezierCurveTo).toHaveBeenCalledTimes(6);
    // Offscreen mask composites horizontally feathered area fill
    expect(maskCanvas.width).toBe(360);
    expect(maskCanvas.height).toBe(192);
    expect(mask.compositeOps).toEqual(['source-over', 'destination-in', 'source-over']);
    const featherGrad = mask.linearGrads[1]!;
    expect(featherGrad.addColorStop).toHaveBeenCalledWith(0, 'rgba(0, 0, 0, 0)');
    expect(featherGrad.addColorStop).toHaveBeenCalledWith(1, 'rgba(0, 0, 0, 0)');
    expect(main.drawImage).toHaveBeenCalledWith(maskCanvas, 0, 0, 180, 96);
    // Both glow and primary stroke fade in from alpha 0 at the left edge
    expect(main.linearGrads[1]!.addColorStop).toHaveBeenCalledWith(0, 'rgba(56, 192, 164, 0)');
    expect(main.linearGrads[2]!.addColorStop).toHaveBeenCalledWith(0, 'rgba(56, 192, 164, 0)');
  });

  it('falls back cleanly to unmasked fill when maskCanvas is omitted', () => {
    const main = createMockContext();
    drawSessionTrendSparkline({
      ctx: main.ctx,
      dpr: 1,
      width: 180,
      height: 96,
      counts: [1, 3, 2, 5, 4, 6, 5],
      palette: SAMPLE_PALETTE,
    });

    expect(main.drawImage).not.toHaveBeenCalled();
    expect(main.bezierCurveTo).toHaveBeenCalledTimes(18);
  });
});
