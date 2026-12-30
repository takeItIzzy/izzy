interface BarcodeDetectorInstance {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorCtor {
  new (options: { formats: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

const MAX_SCAN_EDGE = 640;

export interface SquareCropRegion {
  readonly sx: number;
  readonly sy: number;
  readonly side: number;
  readonly target: number;
}

export function computeCenterSquareCrop(
  videoWidth: number,
  videoHeight: number,
  maxEdge = MAX_SCAN_EDGE,
): SquareCropRegion {
  const side = Math.min(videoWidth, videoHeight);
  const sx = Math.floor((videoWidth - side) / 2);
  const sy = Math.floor((videoHeight - side) / 2);
  const target = Math.max(1, Math.min(maxEdge, side));
  return { sx, sy, side, target };
}

let detectorPromise: Promise<BarcodeDetectorInstance | null> | null = null;

function getNativeQrDetector(): Promise<BarcodeDetectorInstance | null> {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    if (typeof window === 'undefined') return null;
    const ctor = (window as Window & { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!ctor) return null;
    try {
      if (typeof ctor.getSupportedFormats === 'function') {
        const formats = await ctor.getSupportedFormats();
        if (!formats.includes('qr_code')) return null;
      }
      return new ctor({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  })();
  return detectorPromise;
}

/**
 * Extracts a 6-digit pairing short code from either a pairing URL (`/pair?code=482916`,
 * `https://host/?code=482916`) or a raw 6-digit code string (allowing spaces/dashes).
 */
export function extractPairingCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed, 'http://local.invalid');
    const codeParam = parsed.searchParams.get('code');
    if (codeParam) {
      const normalized = codeParam.replace(/[\s-]/g, '');
      if (/^\d{6}$/.test(normalized)) return normalized;
    }
  } catch {
    // Fall through to plain-code matching
  }

  const normalized = trimmed.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(normalized) ? normalized : null;
}

/**
 * Decodes a single QR payload from a live video frame, preferring the native `BarcodeDetector`
 * API and falling back to lazily imported `jsqr` for browsers like iOS Safari.
 */
export async function decodeQrFromVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
): Promise<string | null> {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  const nativeDetector = await getNativeQrDetector();
  if (nativeDetector) {
    try {
      const codes = await nativeDetector.detect(video);
      const value = codes.find(
        (c) => typeof c.rawValue === 'string' && c.rawValue.trim(),
      )?.rawValue;
      return value ?? null;
    } catch {
      // Fall through to jsQR fallback
    }
  }

  const { sx, sy, side, target } = computeCenterSquareCrop(video.videoWidth, video.videoHeight);
  if (canvas.width !== target) canvas.width = target;
  if (canvas.height !== target) canvas.height = target;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, sx, sy, side, side, 0, 0, target, target);
  const imageData = ctx.getImageData(0, 0, target, target);

  const { default: jsQR } = await import('jsqr');
  const result = jsQR(imageData.data, target, target, { inversionAttempts: 'dontInvert' });
  return result?.data ?? null;
}
