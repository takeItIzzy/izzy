import type { WebElementRect } from '../../domain/webAnnotation';

interface SnapshotHelperFn {
  (
    rect: WebElementRect,
    viewport: { readonly width: number; readonly height: number },
    accentColor: string,
  ): Promise<{ readonly blob: Blob; readonly width: number; readonly height: number } | null>;
}

interface HelperGlobal {
  __izzyCaptureElementSnapshot?: SnapshotHelperFn;
}

const ALLOWED_HELPER_URL_RE = /^\/__(?:izzy_dev|izzy_share)__\/snapshot-helper\.js(?:\?.*)?$/;

function loadHelperScript(doc: Document, helperUrl: string): Promise<SnapshotHelperFn | null> {
  const g = globalThis as unknown as HelperGlobal;
  if (typeof g.__izzyCaptureElementSnapshot === 'function') {
    return Promise.resolve(g.__izzyCaptureElementSnapshot);
  }
  if (!ALLOWED_HELPER_URL_RE.test(helperUrl)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const existing = doc.querySelector('script[data-izzy-snapshot-helper]');
    if (existing) {
      existing.addEventListener('load', () => resolve(g.__izzyCaptureElementSnapshot ?? null), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }
    const script = doc.createElement('script');
    script.src = helperUrl;
    script.async = true;
    script.setAttribute('data-izzy-snapshot-helper', 'true');
    script.onload = () => resolve(g.__izzyCaptureElementSnapshot ?? null);
    script.onerror = () => resolve(null);
    (doc.head ?? doc.documentElement).appendChild(script);
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function runInPageSnapshotCapture(
  doc: Document,
  opts: {
    readonly helperUrl: string;
    readonly rect: WebElementRect;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly accentColor: string;
  },
): Promise<{
  readonly mimeType?: string;
  readonly dataBase64?: string;
  readonly width?: number;
  readonly height?: number;
}> {
  try {
    const captureFn = await loadHelperScript(doc, opts.helperUrl);
    if (!captureFn) return {};
    const captured = await captureFn(opts.rect, opts.viewport, opts.accentColor);
    if (!captured || captured.blob.size === 0) return {};
    const dataBase64 = await blobToBase64(captured.blob);
    return {
      mimeType: captured.blob.type || 'image/jpeg',
      dataBase64,
      width: captured.width,
      height: captured.height,
    };
  } catch {
    return {};
  }
}
