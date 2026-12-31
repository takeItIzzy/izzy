import type { ArtifactMediaMetaResponse } from '@izzy/shared';

export type MediaVariantHeader = 'preview' | 'passthrough' | 'original';

export interface PreviewHeadResult {
  readonly ok: boolean;
  readonly status: number;
  readonly variant?: MediaVariantHeader | null;
  readonly contentLength?: number | null;
}

export type NegotiateRemotePreviewResult =
  | {
      readonly outcome: 'ready';
      readonly quality: 'preview';
      readonly canSwitchQuality: true;
      readonly previewSizeBytes: number | null;
    }
  | {
      readonly outcome: 'passthrough' | 'unavailable' | 'fallback_original';
      readonly quality: 'original';
      readonly canSwitchQuality: false;
      readonly previewSizeBytes: null;
    }
  | {
      readonly outcome: 'aborted';
    };

export interface NegotiateRemotePreviewOptions {
  readonly previewStreamUrl: string;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly cachedMeta?: ArtifactMediaMetaResponse | null;
  readonly probePreviewHead?: (url: string, signal: AbortSignal) => Promise<PreviewHeadResult>;
  readonly pollIntervalMs?: number;
  readonly maxPollAttempts?: number;
  readonly signal: AbortSignal;
  readonly onMetaUpdate?: (meta: ArtifactMediaMetaResponse) => void;
  readonly onPreparing?: () => void;
}

function parseVariantHeader(value: string | null): MediaVariantHeader | null {
  if (value === 'preview' || value === 'passthrough' || value === 'original') {
    return value;
  }
  return null;
}

function parseContentLength(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve();
    };
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function safeFetchMeta(
  fetchMediaMeta: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>,
  signal: AbortSignal,
): Promise<ArtifactMediaMetaResponse | null> {
  try {
    return await fetchMediaMeta(signal);
  } catch {
    return null;
  }
}

export async function defaultProbePreviewHead(
  url: string,
  signal: AbortSignal,
): Promise<PreviewHeadResult> {
  const res = await fetch(url, {
    method: 'HEAD',
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok) {
    return { ok: false, status: res.status };
  }
  return {
    ok: true,
    status: res.status,
    variant: parseVariantHeader(res.headers.get('x-izzy-media-variant')),
    contentLength: parseContentLength(res.headers.get('content-length')),
  };
}

export async function negotiateRemotePreview(
  opts: NegotiateRemotePreviewOptions,
): Promise<NegotiateRemotePreviewResult> {
  const {
    previewStreamUrl,
    fetchMediaMeta,
    cachedMeta,
    probePreviewHead = defaultProbePreviewHead,
    pollIntervalMs = 1500,
    maxPollAttempts = 60,
    signal,
    onMetaUpdate,
    onPreparing,
  } = opts;

  const fallbackOriginal: NegotiateRemotePreviewResult = {
    outcome: 'fallback_original',
    quality: 'original',
    canSwitchQuality: false,
    previewSizeBytes: null,
  };

  if (signal.aborted) return { outcome: 'aborted' };

  const meta = cachedMeta ?? (fetchMediaMeta ? await safeFetchMeta(fetchMediaMeta, signal) : null);
  if (signal.aborted) return { outcome: 'aborted' };
  if (meta) onMetaUpdate?.(meta);

  if (!meta) {
    return fetchMediaMeta
      ? fallbackOriginal
      : { outcome: 'ready', quality: 'preview', canSwitchQuality: true, previewSizeBytes: null };
  }

  if (meta.previewStatus === 'ready') {
    return {
      outcome: 'ready',
      quality: 'preview',
      canSwitchQuality: true,
      previewSizeBytes: meta.previewSizeBytes,
    };
  }
  if (meta.previewStatus === 'passthrough' || meta.previewStatus === 'unavailable') {
    return {
      outcome: meta.previewStatus,
      quality: 'original',
      canSwitchQuality: false,
      previewSizeBytes: null,
    };
  }

  onPreparing?.();
  let head: PreviewHeadResult;
  try {
    head = await probePreviewHead(previewStreamUrl, signal);
  } catch {
    head = { ok: false, status: 0 };
  }
  if (signal.aborted) return { outcome: 'aborted' };

  if (head.ok) {
    if (head.variant === 'preview') {
      return {
        outcome: 'ready',
        quality: 'preview',
        canSwitchQuality: true,
        previewSizeBytes: head.contentLength ?? meta.previewSizeBytes,
      };
    }
    if (head.variant === 'passthrough') {
      return {
        outcome: 'passthrough',
        quality: 'original',
        canSwitchQuality: false,
        previewSizeBytes: null,
      };
    }
    if (head.variant === 'original') {
      return {
        outcome: 'unavailable',
        quality: 'original',
        canSwitchQuality: false,
        previewSizeBytes: null,
      };
    }
    const meta2 = fetchMediaMeta ? await safeFetchMeta(fetchMediaMeta, signal) : null;
    if (signal.aborted) return { outcome: 'aborted' };
    if (meta2) onMetaUpdate?.(meta2);
    if (meta2?.previewStatus === 'passthrough' || meta2?.previewStatus === 'unavailable') {
      return {
        outcome: meta2.previewStatus,
        quality: 'original',
        canSwitchQuality: false,
        previewSizeBytes: null,
      };
    }
    return {
      outcome: 'ready',
      quality: 'preview',
      canSwitchQuality: true,
      previewSizeBytes: meta2?.previewSizeBytes ?? head.contentLength ?? meta.previewSizeBytes,
    };
  }

  if (!fetchMediaMeta) {
    return fallbackOriginal;
  }

  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    await sleepAbortable(pollIntervalMs, signal);
    if (signal.aborted) return { outcome: 'aborted' };
    const nextMeta = await safeFetchMeta(fetchMediaMeta, signal);
    if (signal.aborted) return { outcome: 'aborted' };
    if (nextMeta) onMetaUpdate?.(nextMeta);
    if (nextMeta?.previewStatus === 'ready') {
      return {
        outcome: 'ready',
        quality: 'preview',
        canSwitchQuality: true,
        previewSizeBytes: nextMeta.previewSizeBytes,
      };
    }
    if (nextMeta?.previewStatus === 'passthrough' || nextMeta?.previewStatus === 'unavailable') {
      return {
        outcome: nextMeta.previewStatus,
        quality: 'original',
        canSwitchQuality: false,
        previewSizeBytes: null,
      };
    }
    if (nextMeta?.previewStatus !== 'processing') {
      break;
    }
  }

  return fallbackOriginal;
}
