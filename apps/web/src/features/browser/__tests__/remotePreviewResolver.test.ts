import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveRemotePreviewMock = vi.fn();
vi.mock('@/api/mobileApi', () => ({
  mobileApi: {
    resolveRemotePreview: (...args: unknown[]) => resolveRemotePreviewMock(...args),
  },
}));

import {
  clearRemotePreviewCache,
  isLoopbackHostname,
  isLoopbackHttpUrl,
  parseLoopbackUrl,
  resolveRemotePreviewUrl,
  rewriteCanonicalUrlToProxy,
  rewriteProxyUrlToCanonical,
  shouldProxyLoopbackUrl,
} from '../remotePreviewResolver';

beforeEach(() => {
  clearRemotePreviewCache();
  resolveRemotePreviewMock.mockReset();
});

describe('remotePreviewResolver', () => {
  it('detects only http loopback URLs with explicit unprivileged ports', () => {
    expect(parseLoopbackUrl('http://localhost:5173/app?a=1#h')).toEqual({
      port: 5173,
      pathSuffix: '/app?a=1#h',
    });
    expect(parseLoopbackUrl('http://127.0.0.1:3000')).toEqual({
      port: 3000,
      pathSuffix: '/',
    });
    expect(isLoopbackHttpUrl('https://localhost:5173/')).toBe(false);
    expect(isLoopbackHttpUrl('http://example.com:5173/')).toBe(false);
    expect(isLoopbackHttpUrl('http://localhost:80/')).toBe(false);
    expect(isLoopbackHttpUrl('http://localhost/')).toBe(false);
  });

  it('rewrites between canonical loopback URLs and proxy URLs accurately', () => {
    const proxyOrigin = 'https://d-abcdefghijklmnop123456.example.com';
    expect(rewriteCanonicalUrlToProxy('http://127.0.0.1:5173/orders?p=2', proxyOrigin)).toBe(
      `${proxyOrigin}/orders?p=2`,
    );
    expect(rewriteProxyUrlToCanonical(`${proxyOrigin}/orders?p=2`, proxyOrigin, 5173)).toBe(
      'http://localhost:5173/orders?p=2',
    );
    expect(rewriteProxyUrlToCanonical('https://other.example.com/orders', proxyOrigin, 5173)).toBe(
      'https://other.example.com/orders',
    );
  });

  it('caches resolved proxy origins per port until near expiry', async () => {
    const future = Date.now() + 60 * 60_000;
    resolveRemotePreviewMock.mockResolvedValue({
      proxyOrigin: 'https://d-abcdefghijklmnop123456.example.com',
      proxyUrl: 'https://d-abcdefghijklmnop123456.example.com/a',
      canonicalUrl: 'http://localhost:5173/a',
      port: 5173,
      expiresAt: future,
    });

    const r1 = await resolveRemotePreviewUrl('http://localhost:5173/a');
    const r2 = await resolveRemotePreviewUrl('http://127.0.0.1:5173/b?x=1');
    expect(resolveRemotePreviewMock).toHaveBeenCalledTimes(1);
    expect(r1.proxyUrl).toBe('https://d-abcdefghijklmnop123456.example.com/a');
    expect(r2.proxyUrl).toBe('https://d-abcdefghijklmnop123456.example.com/b?x=1');
    expect(r2.canonicalUrl).toBe('http://localhost:5173/b?x=1');
  });

  it('skips proxying loopback URLs when hosted on a loopback origin', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname(' 127.0.0.1 ')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);
    expect(isLoopbackHostname('my-mac.ts.net')).toBe(false);
    expect(isLoopbackHostname('192.168.1.10')).toBe(false);
    expect(isLoopbackHostname('example.com')).toBe(false);

    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', '127.0.0.1')).toBe(false);
    expect(shouldProxyLoopbackUrl('http://localhost:5173/app', 'localhost')).toBe(false);
    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', '::1')).toBe(false);
    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', 'my-mac.ts.net')).toBe(true);
    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', '192.168.1.10')).toBe(true);
    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', null)).toBe(true);
    expect(shouldProxyLoopbackUrl('http://127.0.0.1:5173/app', '')).toBe(true);
    expect(shouldProxyLoopbackUrl('https://example.com/app', 'my-mac.ts.net')).toBe(false);
  });
});
