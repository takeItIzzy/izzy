import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, DaemonClient } from '../daemonClient';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DaemonClient.resolveAssetUrl', () => {
  it('appends thumbnail width, webp format, and video quality cleanly alongside token for /api/ paths only', () => {
    const client = new DaemonClient();
    client.setConnection({ baseUrl: 'https://izzy.example/', token: 'abc 123' });

    expect(client.resolveAssetUrl('/api/artifacts/a1/versions/v1/raw', { thumbWidth: 480 })).toBe(
      'https://izzy.example/api/artifacts/a1/versions/v1/raw?w=480&token=abc%20123',
    );

    expect(
      client.resolveAssetUrl('/api/artifacts/a1/versions/v1/raw', {
        thumbWidth: 720,
        format: 'webp',
      }),
    ).toBe('https://izzy.example/api/artifacts/a1/versions/v1/raw?w=720&fmt=webp&token=abc%20123');

    expect(
      client.resolveAssetUrl('/api/artifacts/v1/versions/ver1/raw', { quality: 'preview' }),
    ).toBe(
      'https://izzy.example/api/artifacts/v1/versions/ver1/raw?quality=preview&token=abc%20123',
    );

    expect(
      client.resolveAssetUrl('/api/attachments/att1/raw?foo=1', {
        thumbWidth: 240,
        format: 'webp',
        quality: 'preview',
      }),
    ).toBe(
      'https://izzy.example/api/attachments/att1/raw?foo=1&w=240&fmt=webp&quality=preview&token=abc%20123',
    );

    expect(
      client.resolveAssetUrl('https://cdn.example/photo.png', { thumbWidth: 480, format: 'webp' }),
    ).toBe('https://cdn.example/photo.png');
    expect(client.resolveAssetUrl('data:image/png;base64,AAA', { thumbWidth: 480 })).toBe(
      'data:image/png;base64,AAA',
    );
    expect(client.resolveAssetUrl('/static/logo.png', { thumbWidth: 480, format: 'webp' })).toBe(
      'https://izzy.example/static/logo.png',
    );
  });
});

describe('DaemonClient.getArtifactMediaMeta', () => {
  it('fetches media metadata with bearer auth and forwards AbortSignal', async () => {
    const payload: ArtifactMediaMetaResponse = {
      durationSec: 12.5,
      width: 1920,
      height: 1080,
      sizeBytes: 5_000_000,
      previewStatus: 'ready',
      previewSizeBytes: 1_200_000,
    };
    const controller = new AbortController();
    let abortedBeforeCancel: boolean | undefined;
    let abortedAfterCancel: boolean | undefined;
    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      abortedBeforeCancel = init?.signal?.aborted;
      controller.abort();
      abortedAfterCancel = init?.signal?.aborted;
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new DaemonClient();
    client.setConnection({ baseUrl: 'https://izzy.example/', token: 'secret-token' });

    const result = await client.getArtifactMediaMeta(
      '/api/artifacts/v1/versions/ver1/media-meta',
      controller.signal,
    );

    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://izzy.example/api/artifacts/v1/versions/ver1/media-meta');
    expect(abortedBeforeCancel).toBe(false);
    expect(abortedAfterCancel).toBe(true);
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer secret-token');
  });

  it('throws DaemonApiError when media metadata endpoint returns 404', async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not a video' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new DaemonClient();
    client.setConnection({ baseUrl: 'https://izzy.example', token: '' });

    await expect(client.getArtifactMediaMeta('/api/artifacts/img1/media-meta')).rejects.toThrow(
      DaemonApiError,
    );
  });
});
