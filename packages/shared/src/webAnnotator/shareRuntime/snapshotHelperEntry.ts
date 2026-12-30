import { domToCanvas } from 'modern-screenshot';
import type { WebElementRect } from '../../domain/webAnnotation';

export interface CapturedShareSnapshot {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

const MAX_BYTES = 280 * 1024;
const MAX_WIDTH = 1200;
const MAX_HEIGHT = 760;
const CAPTURE_TIMEOUT_MS = 850;
const CROP_PADDING_PX = 96;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      },
    );
  });
}

async function encodeJpegUnderLimit(canvas: HTMLCanvasElement): Promise<Blob | null> {
  for (const quality of [0.82, 0.68, 0.54, 0.42]) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality),
    );
    if (blob && blob.size <= MAX_BYTES) return blob;
    if (quality === 0.42 && blob && blob.size <= 300 * 1024) return blob;
  }
  return null;
}

function isTransparentColor(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return !normalized || normalized === 'transparent' || normalized === 'rgba(0, 0, 0, 0)';
}

function resolveOpaquePageBg(): string {
  try {
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    if (!isTransparentColor(bodyBg)) return bodyBg;
    const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
    if (!isTransparentColor(htmlBg)) return htmlBg;
  } catch {
    // Fallback to white
  }
  return '#ffffff';
}

async function captureElementSnapshot(
  elementRect: WebElementRect,
  viewport: { readonly width: number; readonly height: number },
  accentColor: string,
): Promise<CapturedShareSnapshot | null> {
  const hiddenHosts: HTMLElement[] = [];
  for (const sel of ['[data-izzy-web-annotator-host]', '[data-izzy-share-dock-host]']) {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (el) {
      hiddenHosts.push(el);
      el.style.visibility = 'hidden';
    }
  }

  try {
    const vw = Math.max(1, viewport.width || window.innerWidth);
    const vh = Math.max(1, viewport.height || window.innerHeight);
    const cropX = Math.max(0, elementRect.x - CROP_PADDING_PX);
    const cropY = Math.max(0, elementRect.y - CROP_PADDING_PX);
    const cropW = Math.max(120, Math.min(vw - cropX, elementRect.width + CROP_PADDING_PX * 2));
    const cropH = Math.max(90, Math.min(vh - cropY, elementRect.height + CROP_PADDING_PX * 2));

    const pageBg = resolveOpaquePageBg();
    const hasScroll = window.scrollX !== 0 || window.scrollY !== 0;
    const captured = await withTimeout(
      domToCanvas(document.body, {
        scale: 1,
        width: vw,
        height: vh,
        backgroundColor: pageBg,
        ...(hasScroll
          ? {
              style: {
                transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)`,
              },
            }
          : {}),
        filter: (node) => {
          if (node instanceof Element) {
            if (node.hasAttribute('data-izzy-web-annotator-host')) return false;
            if (node.hasAttribute('data-izzy-share-dock-host')) return false;
          }
          return true;
        },
      }),
      CAPTURE_TIMEOUT_MS,
    );
    if (!captured || captured.width <= 0 || captured.height <= 0) return null;

    const scale = Math.min(1, MAX_WIDTH / cropW, MAX_HEIGHT / cropH);
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = pageBg;
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(captured, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
    const bx = (elementRect.x - cropX) * scale;
    const by = (elementRect.y - cropY) * scale;
    const bw = Math.max(2, elementRect.width * scale);
    const bh = Math.max(2, elementRect.height * scale);

    ctx.save();
    ctx.strokeStyle = accentColor || '#7287fd';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bx, by, bw, bh, 5);
    } else {
      ctx.rect(bx, by, bw, bh);
    }
    ctx.stroke();
    ctx.restore();

    const blob = await encodeJpegUnderLimit(out);
    if (!blob) return null;
    return { blob, width: outW, height: outH };
  } catch {
    return null;
  } finally {
    for (const el of hiddenHosts) {
      el.style.visibility = '';
    }
  }
}

(globalThis as unknown as Record<string, unknown>).__izzyCaptureElementSnapshot =
  captureElementSnapshot;
