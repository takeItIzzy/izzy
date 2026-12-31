export function normalizeRemoteIp(ip: string | undefined): string | null {
  const trimmed = ip?.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

export function isLoopbackRemoteIp(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || /^127\./.test(ip);
}

/**
 * Resolve a client IP for rate limiting without trusting spoofed forwarding headers
 * from direct non-loopback connections.
 */
export function resolveTrustedClientIp(
  getHeader: (name: string) => string | null | undefined,
  remoteAddress: string | undefined,
  fallback: string,
): string {
  const normalizedRemote = normalizeRemoteIp(remoteAddress);
  if (normalizedRemote && !isLoopbackRemoteIp(normalizedRemote)) {
    return normalizedRemote;
  }

  const cfIp = getHeader('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const xffRaw = getHeader('x-forwarded-for');
  if (xffRaw) {
    const parts = xffRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rightmost = parts.at(-1);
    if (rightmost) return rightmost;
  }

  const realIp = getHeader('x-real-ip')?.trim();
  if (realIp) return realIp;

  return normalizedRemote ?? fallback;
}
