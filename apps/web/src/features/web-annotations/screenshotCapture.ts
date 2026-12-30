import type { CapturedRegionImage, WebElementRect } from '@izzy/shared';
import type { DraftWebScreenshot } from '@/store/webAnnotationStoreTypes';
import type { WebAnnotatorTransport } from './annotatorTypes';
import { computePaddedCropRect } from './coordinateUtils';

const CAPTURE_TIMEOUT_MS = 500;
const MAX_OUTPUT_WIDTH = 960;
const MAX_OUTPUT_HEIGHT = 720;
const JPEG_QUALITY = 0.85;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = globalThis.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          globalThis.clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          globalThis.clearTimeout(timer);
          resolve(null);
        }
      },
    );
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function renderHighlightedScreenshot(
  raw: CapturedRegionImage,
  cropRect: WebElementRect,
  elementRect: WebElementRect,
  accentColor: string,
): Promise<DraftWebScreenshot | undefined> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return undefined;
  }
  const img = await loadImage(`data:${raw.mimeType};base64,${raw.dataBase64}`);
  if (!img) return undefined;

  const scaleFit = Math.min(1, MAX_OUTPUT_WIDTH / raw.width, MAX_OUTPUT_HEIGHT / raw.height);
  const outW = Math.max(1, Math.round(raw.width * scaleFit));
  const outH = Math.max(1, Math.round(raw.height * scaleFit));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.drawImage(img, 0, 0, outW, outH);

  // Draw crisp highlight box mapped onto the resized crop coordinates.
  const sx = outW / Math.max(1, cropRect.width);
  const sy = outH / Math.max(1, cropRect.height);
  const bx = (elementRect.x - cropRect.x) * sx;
  const by = (elementRect.y - cropRect.y) * sy;
  const bw = Math.max(2, elementRect.width * sx);
  const bh = Math.max(2, elementRect.height * sy);

  ctx.save();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(bx, by, bw, bh, 4);
  } else {
    ctx.rect(bx, by, bw, bh);
  }
  ctx.stroke();
  ctx.restore();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', JPEG_QUALITY),
  );
  if (!blob) return undefined;

  return {
    blob,
    objectUrl: URL.createObjectURL(blob),
    width: outW,
    height: outH,
  };
}

/**
 * Captures a padded context screenshot of the picked element via native Electron capturePage(),
 * returning `undefined` gracefully on pure web mode or capture timeout so Popover opening never stalls.
 */
export async function captureAnnotatedElementScreenshot(opts: {
  readonly transport: WebAnnotatorTransport;
  readonly elementRect: WebElementRect;
  readonly viewportSize: { readonly width: number; readonly height: number };
  readonly accentColor: string;
}): Promise<DraftWebScreenshot | undefined> {
  if (!opts.transport.captureRegion) return undefined;
  const cropRect = computePaddedCropRect(opts.elementRect, opts.viewportSize);
  const raw = await withTimeout(
    opts.transport.captureRegion(cropRect, { maxWidth: MAX_OUTPUT_WIDTH, quality: 85 }),
    CAPTURE_TIMEOUT_MS,
  );
  if (!raw) return undefined;
  return renderHighlightedScreenshot(raw, cropRect, opts.elementRect, opts.accentColor);
}
