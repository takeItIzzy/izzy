import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { negotiateRemotePreview, type PreviewHeadResult } from '../videoPreviewNegotiation';

function makeMeta(overrides?: Partial<ArtifactMediaMetaResponse>): ArtifactMediaMetaResponse {
  return {
    durationSec: 120,
    width: 1280,
    height: 720,
    sizeBytes: 20_000_000,
    previewStatus: 'ready',
    previewSizeBytes: 3_500_000,
    ...overrides,
  };
}

describe('negotiateRemotePreview', () => {
  it('returns preview immediately when media-meta reports ready without preparing or HEAD', async () => {
    const ac = new AbortController();
    const probePreviewHead = vi.fn<() => Promise<PreviewHeadResult>>();
    const onPreparing = vi.fn();
    const onMetaUpdate = vi.fn();
    const readyMeta = makeMeta({ previewStatus: 'ready', previewSizeBytes: 2_200_000 });

    const res = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      fetchMediaMeta: vi.fn(async () => readyMeta),
      probePreviewHead,
      signal: ac.signal,
      onMetaUpdate,
      onPreparing,
    });

    expect(res).toEqual({
      outcome: 'ready',
      quality: 'preview',
      canSwitchQuality: true,
      previewSizeBytes: 2_200_000,
    });
    expect(onMetaUpdate).toHaveBeenCalledWith(readyMeta);
    expect(onPreparing).not.toHaveBeenCalled();
    expect(probePreviewHead).not.toHaveBeenCalled();
  });

  it('disables quality switching when previewStatus is passthrough or unavailable', async () => {
    const ac = new AbortController();
    const passthroughRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      fetchMediaMeta: vi.fn(async () =>
        makeMeta({ previewStatus: 'passthrough', previewSizeBytes: null }),
      ),
      signal: ac.signal,
    });
    expect(passthroughRes).toEqual({
      outcome: 'passthrough',
      quality: 'original',
      canSwitchQuality: false,
      previewSizeBytes: null,
    });

    const unavailableRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      fetchMediaMeta: vi.fn(async () =>
        makeMeta({ previewStatus: 'unavailable', previewSizeBytes: null }),
      ),
      signal: ac.signal,
    });
    expect(unavailableRes).toEqual({
      outcome: 'unavailable',
      quality: 'original',
      canSwitchQuality: false,
      previewSizeBytes: null,
    });
  });

  it('triggers onPreparing and resolves HEAD variant responses including missing-header refresh', async () => {
    const ac = new AbortController();
    const onPreparing = vi.fn();

    const previewRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'available', previewSizeBytes: null }),
      probePreviewHead: vi.fn(async () => ({
        ok: true,
        status: 200,
        variant: 'preview' as const,
        contentLength: 3_145_728,
      })),
      signal: ac.signal,
      onPreparing,
    });
    expect(onPreparing).toHaveBeenCalledTimes(1);
    expect(previewRes).toEqual({
      outcome: 'ready',
      quality: 'preview',
      canSwitchQuality: true,
      previewSizeBytes: 3_145_728,
    });

    const originalFallbackRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'available', previewSizeBytes: null }),
      probePreviewHead: vi.fn(async () => ({
        ok: true,
        status: 200,
        variant: 'original' as const,
        contentLength: 20_000_000,
      })),
      signal: ac.signal,
    });
    expect(originalFallbackRes).toEqual({
      outcome: 'unavailable',
      quality: 'original',
      canSwitchQuality: false,
      previewSizeBytes: null,
    });

    const passthroughHeadRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'available', previewSizeBytes: null }),
      probePreviewHead: vi.fn(async () => ({
        ok: true,
        status: 200,
        variant: 'passthrough' as const,
        contentLength: 5_000_000,
      })),
      signal: ac.signal,
    });
    expect(passthroughHeadRes.outcome).toBe('passthrough');

    const missingHeaderMeta = makeMeta({ previewStatus: 'unavailable', previewSizeBytes: null });
    const missingHeaderRes = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'available', previewSizeBytes: null }),
      fetchMediaMeta: vi.fn(async () => missingHeaderMeta),
      probePreviewHead: vi.fn(async () => ({
        ok: true,
        status: 200,
        variant: null,
        contentLength: 3_000_000,
      })),
      signal: ac.signal,
    });
    expect(missingHeaderRes.outcome).toBe('unavailable');
  });

  it('polls media-meta when processing video HEAD probe fails until ready', async () => {
    const ac = new AbortController();
    const fetchMediaMeta = vi
      .fn<(signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>>()
      .mockResolvedValueOnce(makeMeta({ previewStatus: 'processing', previewSizeBytes: null }))
      .mockResolvedValueOnce(makeMeta({ previewStatus: 'processing', previewSizeBytes: null }))
      .mockResolvedValueOnce(makeMeta({ previewStatus: 'ready', previewSizeBytes: 2_800_000 }));

    const res = await negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      fetchMediaMeta,
      probePreviewHead: vi.fn(async () => ({ ok: false, status: 504 })),
      pollIntervalMs: 5,
      maxPollAttempts: 4,
      signal: ac.signal,
    });

    expect(res).toEqual({
      outcome: 'ready',
      quality: 'preview',
      canSwitchQuality: true,
      previewSizeBytes: 2_800_000,
    });
    expect(fetchMediaMeta).toHaveBeenCalledTimes(3);
  });

  it('aborts promptly during meta fetch, HEAD probe, and polling sleep', async () => {
    const ac1 = new AbortController();
    const metaPromise = negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      fetchMediaMeta: (signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(null), { once: true });
        }),
      signal: ac1.signal,
    });
    ac1.abort();
    expect(await metaPromise).toEqual({ outcome: 'aborted' });

    const ac2 = new AbortController();
    const headPromise = negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'available', previewSizeBytes: null }),
      probePreviewHead: (_url, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve({ ok: false, status: 0 }), { once: true });
        }),
      signal: ac2.signal,
    });
    ac2.abort();
    expect(await headPromise).toEqual({ outcome: 'aborted' });

    const ac3 = new AbortController();
    const pollPromise = negotiateRemotePreview({
      previewStreamUrl: '/api/artifacts/v1/raw?quality=preview',
      cachedMeta: makeMeta({ previewStatus: 'processing', previewSizeBytes: null }),
      fetchMediaMeta: vi.fn(async () =>
        makeMeta({ previewStatus: 'processing', previewSizeBytes: null }),
      ),
      probePreviewHead: vi.fn(async () => ({ ok: false, status: 500 })),
      pollIntervalMs: 60_000,
      maxPollAttempts: 5,
      signal: ac3.signal,
    });
    await Promise.resolve();
    await Promise.resolve();
    ac3.abort();
    expect(await pollPromise).toEqual({ outcome: 'aborted' });
  });
});
