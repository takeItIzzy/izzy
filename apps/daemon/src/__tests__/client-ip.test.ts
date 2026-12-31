import { describe, expect, it } from 'vitest';
import { isLoopbackRemoteIp, normalizeRemoteIp, resolveTrustedClientIp } from '../http/clientIp';

describe('resolveTrustedClientIp', () => {
  it('normalizes IPv4-mapped IPv6 addresses and identifies loopback', () => {
    expect(normalizeRemoteIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeRemoteIp('::ffff:192.168.1.5')).toBe('192.168.1.5');
    expect(isLoopbackRemoteIp('127.0.0.1')).toBe(true);
    expect(isLoopbackRemoteIp('::1')).toBe(true);
    expect(isLoopbackRemoteIp('127.0.0.2')).toBe(true);
    expect(isLoopbackRemoteIp('192.168.1.5')).toBe(false);
  });

  it('ignores forwarding headers from direct non-loopback connections', () => {
    const headers: Record<string, string> = {
      'cf-connecting-ip': '203.0.113.9',
      'x-forwarded-for': '198.51.100.1, 198.51.100.2',
      'x-real-ip': '198.51.100.3',
    };
    expect(
      resolveTrustedClientIp((k) => headers[k], '::ffff:192.168.1.5', 'fallback'),
    ).toBe('192.168.1.5');
  });

  it('trusts cf-connecting-ip, rightmost XFF, then x-real-ip behind loopback proxies', () => {
    expect(
      resolveTrustedClientIp(
        (k) =>
          ({
            'cf-connecting-ip': '203.0.113.9',
            'x-forwarded-for': '1.2.3.4, 203.0.113.7',
            'x-real-ip': '198.51.100.3',
          })[k],
        '::ffff:127.0.0.1',
        'fallback',
      ),
    ).toBe('203.0.113.9');

    expect(
      resolveTrustedClientIp(
        (k) =>
          ({
            'x-forwarded-for': '1.2.3.4, 203.0.113.7',
            'x-real-ip': '198.51.100.3',
          })[k],
        '127.0.0.1',
        'fallback',
      ),
    ).toBe('203.0.113.7');

    expect(
      resolveTrustedClientIp(
        (k) => ({ 'x-real-ip': '198.51.100.3' })[k],
        '::1',
        'fallback',
      ),
    ).toBe('198.51.100.3');

    expect(resolveTrustedClientIp(() => undefined, undefined, 'fallback')).toBe('fallback');
  });
});
