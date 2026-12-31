import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMediaMetaPath,
  buildVideoPosterPath,
  formatResolvedAssetUrl,
  getCurrentDetailImageWidth,
  isPassthroughImageMime,
  isRemoteMediaMode,
  resolveDetailImageWidth,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
  resolveVideoPosterAssetUrl,
} from '../mediaDelivery';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mediaDelivery', () => {
  it('detects remote vs local Electron mode from desktop bridge presence', () => {
    vi.stubGlobal('window', {});
    expect(isRemoteMediaMode()).toBe(true);

    vi.stubGlobal('window', { izzyDesktop: {} });
    expect(isRemoteMediaMode()).toBe(false);
  });

  it('snaps detail image width buckets for mobile and remote desktop with DPR capped at 2', () => {
    expect(resolveDetailImageWidth(360, 2, true)).toBe(720);
    expect(resolveDetailImageWidth(390, 2, true)).toBe(1080);
    expect(resolveDetailImageWidth(390, 3, true)).toBe(1080);
    expect(resolveDetailImageWidth(320, 3, true)).toBe(720);

    expect(resolveDetailImageWidth(1080, 1, false)).toBe(1080);
    expect(resolveDetailImageWidth(1280, 1, false)).toBe(1600);
    expect(resolveDetailImageWidth(900, 2, false)).toBe(1600);

    expect(resolveDetailImageWidth(0, 0, true)).toBe(720);
    expect(resolveDetailImageWidth(Number.NaN, Number.POSITIVE_INFINITY, false)).toBe(1600);
  });

  it('reads viewport dimensions from window when resolving current detail width', () => {
    vi.stubGlobal('window', { innerWidth: 360, devicePixelRatio: 2 });
    expect(getCurrentDetailImageWidth()).toBe(720);

    vi.stubGlobal('window', { innerWidth: 1000, devicePixelRatio: 1 });
    expect(getCurrentDetailImageWidth(false)).toBe(1080);
  });

  it('derives /poster and /media-meta paths only from artifact or local-preview /raw URLs', () => {
    expect(buildVideoPosterPath('/api/artifacts/a1/versions/v1/raw', 480)).toBe(
      '/api/artifacts/a1/versions/v1/poster?w=480',
    );
    expect(buildVideoPosterPath('/api/artifacts/a1/raw?token=abc#frag')).toBe(
      '/api/artifacts/a1/poster',
    );
    expect(buildVideoPosterPath('/api/local-preview/lp1/raw', 240.4)).toBe(
      '/api/local-preview/lp1/poster?w=240',
    );
    expect(buildVideoPosterPath('/api/attachments/att1/raw', 480)).toBeNull();
    expect(buildVideoPosterPath('https://cdn.example/video.mp4', 480)).toBeNull();
    expect(buildVideoPosterPath('/api/artifacts/a1/content', 480)).toBeNull();
    expect(buildVideoPosterPath('')).toBeNull();

    expect(buildMediaMetaPath('/api/artifacts/a1/versions/v1/raw')).toBe(
      '/api/artifacts/a1/versions/v1/media-meta',
    );
    expect(buildMediaMetaPath('/api/artifacts/a1/raw?foo=1')).toBe('/api/artifacts/a1/media-meta');
    expect(buildMediaMetaPath('/api/local-preview/lp1/raw')).toBe(
      '/api/local-preview/lp1/media-meta',
    );
    expect(buildMediaMetaPath('/api/attachments/att1/raw')).toBeNull();
    expect(buildMediaMetaPath('https://cdn.example/video.mp4')).toBeNull();
  });

  it('identifies passthrough image mime types including parameterized headers', () => {
    expect(isPassthroughImageMime('image/svg+xml')).toBe(true);
    expect(isPassthroughImageMime('IMAGE/GIF; charset=utf-8')).toBe(true);
    expect(isPassthroughImageMime('image/png')).toBe(false);
    expect(isPassthroughImageMime(undefined)).toBe(false);
  });

  it('resolves remote detail images with WebP preview and disables upgrade for local, passthrough, or external URLs', () => {
    const resolver = (path: string, opts?: Parameters<typeof formatResolvedAssetUrl>[3]) =>
      formatResolvedAssetUrl('https://izzy.example', 'tok', path, opts);

    expect(
      resolveRemoteDetailImageUrl('/api/artifacts/a1/versions/v1/raw', resolver, {
        isRemote: true,
        width: 1080,
        mimeType: 'image/png',
      }),
    ).toEqual({
      rawUrl: 'https://izzy.example/api/artifacts/a1/versions/v1/raw?token=tok',
      previewUrl: 'https://izzy.example/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp&token=tok',
      allowLoadOriginal: true,
    });

    expect(
      resolveRemoteDetailImageUrl('/api/artifacts/a1/versions/v1/raw', resolver, {
        isRemote: false,
        width: 1080,
        mimeType: 'image/png',
      }),
    ).toEqual({
      rawUrl: 'https://izzy.example/api/artifacts/a1/versions/v1/raw?token=tok',
      allowLoadOriginal: false,
    });

    expect(
      resolveRemoteDetailImageUrl('/api/artifacts/a1/raw', resolver, {
        isRemote: true,
        width: 1080,
        mimeType: 'image/svg+xml',
      }),
    ).toEqual({
      rawUrl: 'https://izzy.example/api/artifacts/a1/raw?token=tok',
      allowLoadOriginal: false,
    });

    expect(
      resolveRemoteDetailImageUrl('https://cdn.example/photo.png', resolver, {
        isRemote: true,
        width: 1080,
        mimeType: 'image/png',
      }),
    ).toEqual({
      rawUrl: 'https://cdn.example/photo.png',
      allowLoadOriginal: false,
    });
  });

  it('resolves video poster WebP URL unless capability explicitly disables videoPoster', () => {
    const resolver = (path: string, opts?: Parameters<typeof formatResolvedAssetUrl>[3]) =>
      formatResolvedAssetUrl('https://izzy.example', 'tok', path, opts);

    expect(resolveVideoPosterAssetUrl('/api/artifacts/v1/versions/ver1/raw', resolver, null)).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/poster?w=480&fmt=webp&token=tok',
    );
    expect(
      resolveVideoPosterAssetUrl('/api/artifacts/v1/versions/ver1/raw', resolver, {
        imageWebp: true,
        videoPoster: true,
        videoPreview: true,
      }),
    ).toBe('https://izzy.example/api/artifacts/v1/versions/ver1/poster?w=480&fmt=webp&token=tok');
    expect(
      resolveVideoPosterAssetUrl('/api/artifacts/v1/versions/ver1/raw', resolver, {
        imageWebp: true,
        videoPoster: false,
        videoPreview: false,
      }),
    ).toBeUndefined();
    expect(resolveVideoPosterAssetUrl('/api/attachments/att1/raw', resolver, null)).toBeUndefined();
  });

  it('resolves video delivery across remote, local Electron, degraded capabilities, external URLs, and meta errors', async () => {
    const resolver = (path: string, opts?: Parameters<typeof formatResolvedAssetUrl>[3]) =>
      formatResolvedAssetUrl('https://izzy.example', 'tok', path, opts);
    const sampleMeta = {
      durationSec: 45,
      width: 1280,
      height: 720,
      sizeBytes: 10_000_000,
      previewStatus: 'ready' as const,
      previewSizeBytes: 2_000_000,
    };
    const getMediaMeta = vi.fn(async () => sampleMeta);

    const remoteArtifact = resolveVideoDelivery('/api/artifacts/v1/versions/ver1/raw', resolver, {
      isRemote: true,
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
      getMediaMeta,
    });
    expect(remoteArtifact.isRemote).toBe(true);
    expect(remoteArtifact.rawUrl).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/raw?token=tok',
    );
    expect(remoteArtifact.posterUrl).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/poster?w=480&fmt=webp&token=tok',
    );
    expect(remoteArtifact.previewStreamUrl).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/raw?quality=preview&token=tok',
    );
    expect(remoteArtifact.fetchMediaMeta).toBeTypeOf('function');
    const ac = new AbortController();
    expect(await remoteArtifact.fetchMediaMeta!(ac.signal)).toEqual(sampleMeta);
    expect(getMediaMeta).toHaveBeenCalledWith(
      '/api/artifacts/v1/versions/ver1/media-meta',
      ac.signal,
    );

    const remoteLocalPreview = resolveVideoDelivery('/api/local-preview/lp1/raw', resolver, {
      isRemote: true,
      mediaCapabilities: null,
      getMediaMeta: vi.fn(async () => {
        throw new Error('network error');
      }),
    });
    expect(remoteLocalPreview.posterUrl).toBe(
      'https://izzy.example/api/local-preview/lp1/poster?w=480&fmt=webp&token=tok',
    );
    expect(remoteLocalPreview.previewStreamUrl).toBe(
      'https://izzy.example/api/local-preview/lp1/raw?quality=preview&token=tok',
    );
    expect(await remoteLocalPreview.fetchMediaMeta!(ac.signal)).toBeNull();

    const degraded = resolveVideoDelivery('/api/artifacts/v1/raw', resolver, {
      isRemote: true,
      mediaCapabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
      getMediaMeta,
    });
    expect(degraded.posterUrl).toBeUndefined();
    expect(degraded.previewStreamUrl).toBeUndefined();
    expect(degraded.fetchMediaMeta).toBeTypeOf('function');

    const localElectron = resolveVideoDelivery('/api/artifacts/v1/versions/ver1/raw', resolver, {
      isRemote: false,
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
      getMediaMeta,
    });
    expect(localElectron.isRemote).toBe(false);
    expect(localElectron.posterUrl).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/poster?w=480&fmt=webp&token=tok',
    );
    expect(localElectron.previewStreamUrl).toBeUndefined();
    expect(localElectron.fetchMediaMeta).toBeUndefined();

    const external = resolveVideoDelivery('https://cdn.example/demo.mp4', resolver, {
      isRemote: true,
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
      getMediaMeta,
    });
    expect(external).toEqual({
      isRemote: true,
      rawUrl: 'https://cdn.example/demo.mp4',
    });
  });
});
