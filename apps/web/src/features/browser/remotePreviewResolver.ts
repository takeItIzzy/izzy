import { mobileApi } from '@/api/mobileApi';

const EXPIRY_SAFETY_BUFFER_MS = 5 * 60_000;

interface CachedRemoteLease {
  readonly proxyOrigin: string;
  readonly expiresAt: number;
}

const leaseCacheByPort = new Map<number, CachedRemoteLease>();

export interface ParsedLoopbackUrl {
  readonly port: number;
  readonly pathSuffix: string;
}

export function parseLoopbackUrl(rawUrl: string): ParsedLoopbackUrl | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return null;
    if (!parsed.port) return null;
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    return {
      port,
      pathSuffix: `${parsed.pathname}${parsed.search}${parsed.hash}` || '/',
    };
  } catch {
    return null;
  }
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '[::1]'
  );
}

export function isLoopbackHttpUrl(rawUrl: string): boolean {
  return parseLoopbackUrl(rawUrl) !== null;
}

export function shouldProxyLoopbackUrl(
  canonicalUrl: string,
  currentHostname?: string | null,
): boolean {
  if (!isLoopbackHttpUrl(canonicalUrl)) return false;
  if (currentHostname && isLoopbackHostname(currentHostname)) return false;
  return true;
}

export function rewriteCanonicalUrlToProxy(canonicalUrl: string, proxyOrigin: string): string {
  const parsed = parseLoopbackUrl(canonicalUrl);
  if (!parsed) return canonicalUrl;
  return `${proxyOrigin}${parsed.pathSuffix}`;
}

export function rewriteProxyUrlToCanonical(
  rawUrl: string,
  proxyOrigin: string | null,
  port: number | null,
): string {
  if (!proxyOrigin || !port) return rawUrl;
  try {
    const candidate = new URL(rawUrl);
    const originUrl = new URL(proxyOrigin);
    if (candidate.origin !== 'null' && candidate.origin === originUrl.origin) {
      return `http://localhost:${port}${candidate.pathname}${candidate.search}${candidate.hash}`;
    }
  } catch {
    // Ignore malformed URLs
  }
  return rawUrl;
}

export function clearRemotePreviewCache(): void {
  leaseCacheByPort.clear();
}

export async function resolveRemotePreviewUrl(canonicalUrl: string): Promise<{
  readonly proxyUrl: string;
  readonly proxyOrigin: string;
  readonly canonicalUrl: string;
  readonly port: number;
}> {
  const parsed = parseLoopbackUrl(canonicalUrl);
  if (!parsed) {
    throw new Error('无效的开发服务器地址');
  }

  const cached = leaseCacheByPort.get(parsed.port);
  if (cached && cached.expiresAt - EXPIRY_SAFETY_BUFFER_MS > Date.now()) {
    return {
      proxyOrigin: cached.proxyOrigin,
      proxyUrl: `${cached.proxyOrigin}${parsed.pathSuffix}`,
      canonicalUrl: `http://localhost:${parsed.port}${parsed.pathSuffix}`,
      port: parsed.port,
    };
  }

  const res = await mobileApi.resolveRemotePreview({
    url: `http://localhost:${parsed.port}${parsed.pathSuffix}`,
  });
  leaseCacheByPort.set(res.port, {
    proxyOrigin: res.proxyOrigin,
    expiresAt: res.expiresAt,
  });
  return {
    proxyOrigin: res.proxyOrigin,
    proxyUrl: res.proxyUrl,
    canonicalUrl: res.canonicalUrl,
    port: res.port,
  };
}
