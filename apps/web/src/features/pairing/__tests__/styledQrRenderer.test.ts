import jsQR from 'jsqr';
import { afterEach, describe, expect, it } from 'vitest';
import { renderStyledQrToCanvas } from '../styledQrRenderer';

type Radii = [number, number, number, number];

interface RoundRectOp {
  x: number;
  y: number;
  w: number;
  h: number;
  radii: Radii;
}

function normalizeRadii(input?: number | readonly number[]): Radii {
  if (typeof input === 'number') return [input, input, input, input];
  if (Array.isArray(input) && input.length === 4) {
    return [input[0] ?? 0, input[1] ?? 0, input[2] ?? 0, input[3] ?? 0];
  }
  return [0, 0, 0, 0];
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function roundedRectSdf(px: number, py: number, op: RoundRectOp): number {
  const cx = op.x + op.w / 2;
  const cy = op.y + op.h / 2;
  const dx = px - cx;
  const dy = py - cy;
  const [tl, tr, br, bl] = op.radii;
  const radius = dy < 0 ? (dx < 0 ? tl : tr) : dx < 0 ? bl : br;
  const qx = Math.abs(dx) - (op.w / 2 - radius);
  const qy = Math.abs(dy) - (op.h / 2 - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function createRasterCanvas(initialWidth: number, initialHeight: number) {
  let width = initialWidth;
  let height = initialHeight;
  let dpr = 1;
  let pixels = new Uint8ClampedArray(width * height * 4);
  let pathOps: RoundRectOp[] = [];
  let fillStyle = '#000000';
  let strokeStyle = '#000000';
  let lineWidth = 1;

  const paintPixel = (x: number, y: number, rgb: [number, number, number]) => {
    const idx = (y * width + x) * 4;
    pixels[idx] = rgb[0];
    pixels[idx + 1] = rgb[1];
    pixels[idx + 2] = rgb[2];
    pixels[idx + 3] = 255;
  };

  const ctx = {
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(val: string) {
      fillStyle = val;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(val: string) {
      strokeStyle = val;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(val: number) {
      lineWidth = val;
    },
    setTransform(scaleX: number) {
      dpr = scaleX;
    },
    clearRect() {
      pixels.fill(0);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      const rgb = parseHexRgb(fillStyle);
      const x0 = Math.max(0, Math.floor(x * dpr));
      const y0 = Math.max(0, Math.floor(y * dpr));
      const x1 = Math.min(width, Math.ceil((x + w) * dpr));
      const y1 = Math.min(height, Math.ceil((y + h) * dpr));
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          paintPixel(px, py, rgb);
        }
      }
    },
    beginPath() {
      pathOps = [];
    },
    roundRect(x: number, y: number, w: number, h: number, radii?: number | readonly number[]) {
      pathOps.push({ x, y, w, h, radii: normalizeRadii(radii) });
    },
    fill() {
      const rgb = parseHexRgb(fillStyle);
      for (const op of pathOps) {
        const x0 = Math.max(0, Math.floor(op.x * dpr));
        const y0 = Math.max(0, Math.floor(op.y * dpr));
        const x1 = Math.min(width, Math.ceil((op.x + op.w) * dpr));
        const y1 = Math.min(height, Math.ceil((op.y + op.h) * dpr));
        for (let py = y0; py < y1; py += 1) {
          for (let px = x0; px < x1; px += 1) {
            if (roundedRectSdf((px + 0.5) / dpr, (py + 0.5) / dpr, op) <= 0) {
              paintPixel(px, py, rgb);
            }
          }
        }
      }
    },
    stroke() {
      const rgb = parseHexRgb(strokeStyle);
      const half = lineWidth / 2;
      for (const op of pathOps) {
        const x0 = Math.max(0, Math.floor((op.x - half) * dpr));
        const y0 = Math.max(0, Math.floor((op.y - half) * dpr));
        const x1 = Math.min(width, Math.ceil((op.x + op.w + half) * dpr));
        const y1 = Math.min(height, Math.ceil((op.y + op.h + half) * dpr));
        for (let py = y0; py < y1; py += 1) {
          for (let px = x0; px < x1; px += 1) {
            if (Math.abs(roundedRectSdf((px + 0.5) / dpr, (py + 0.5) / dpr, op)) <= half) {
              paintPixel(px, py, rgb);
            }
          }
        }
      }
    },
  };

  const canvas = {
    get width() {
      return width;
    },
    set width(val: number) {
      width = val;
      pixels = new Uint8ClampedArray(width * height * 4);
    },
    get height() {
      return height;
    },
    set height(val: number) {
      height = val;
      pixels = new Uint8ClampedArray(width * height * 4);
    },
    getContext: (type: string) => (type === '2d' ? ctx : null),
  };

  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    readBuffer: () => ({ data: pixels, width, height }),
  };
}

function compositeWithBadgeAndFrame(
  qrBuf: { data: Uint8ClampedArray; width: number; height: number },
  badgeRatio: number,
  framePad: number,
) {
  const fullSize = qrBuf.width + framePad * 2;
  const out = new Uint8ClampedArray(fullSize * fullSize * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = 36;
    out[i + 1] = 38;
    out[i + 2] = 56;
    out[i + 3] = 255;
  }

  const badgePx = qrBuf.width * badgeRatio;
  const badgeMin = (qrBuf.width - badgePx) / 2;
  const badgeMax = (qrBuf.width + badgePx) / 2;
  const logoPad = badgePx * 0.14;

  for (let y = 0; y < qrBuf.height; y += 1) {
    for (let x = 0; x < qrBuf.width; x += 1) {
      const srcIdx = (y * qrBuf.width + x) * 4;
      const dstIdx = ((y + framePad) * fullSize + (x + framePad)) * 4;
      const px = x + 0.5;
      const py = y + 0.5;
      if (px >= badgeMin && px <= badgeMax && py >= badgeMin && py <= badgeMax) {
        const insideLogo =
          px >= badgeMin + logoPad &&
          px <= badgeMax - logoPad &&
          py >= badgeMin + logoPad &&
          py <= badgeMax - logoPad;
        if (insideLogo) {
          out[dstIdx] = 95;
          out[dstIdx + 1] = 110;
          out[dstIdx + 2] = 240;
          out[dstIdx + 3] = 255;
        } else {
          out[dstIdx] = 255;
          out[dstIdx + 1] = 255;
          out[dstIdx + 2] = 255;
          out[dstIdx + 3] = 255;
        }
        continue;
      }
      out[dstIdx] = qrBuf.data[srcIdx] ?? 255;
      out[dstIdx + 1] = qrBuf.data[srcIdx + 1] ?? 255;
      out[dstIdx + 2] = qrBuf.data[srcIdx + 2] ?? 255;
      out[dstIdx + 3] = 255;
    }
  }

  return { data: out, width: fullSize, height: fullSize };
}

describe('renderStyledQrToCanvas', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  const PAIR_URL = 'https://izzy.example.com/pair?code=482916';

  it.each([
    { cssSize: 184, dpr: 2, label: '184px @2x (368px)' },
    { cssSize: 184, dpr: 1, label: '184px @1x (184px)' },
    { cssSize: 140, dpr: 1, label: '140px @1x (140px)' },
  ])(
    'decodes cleanly with jsQR at $label including center crest and dark frame',
    async ({ cssSize, dpr }) => {
      Object.defineProperty(globalThis, 'window', {
        value: { devicePixelRatio: dpr },
        configurable: true,
        writable: true,
      });

      const { canvas, readBuffer } = createRasterCanvas(cssSize, cssSize);
      await renderStyledQrToCanvas(canvas, PAIR_URL, {
        cssSize,
        inkColor: '#1e1e2e',
        surfaceColor: '#ffffff',
      });

      const raw = readBuffer();
      const withBadge = compositeWithBadgeAndFrame(raw, 32 / 184, 32);
      const decoded = jsQR(withBadge.data, withBadge.width, withBadge.height, {
        inversionAttempts: 'dontInvert',
      });

      expect(decoded?.data).toBe(PAIR_URL);
    },
  );
});
