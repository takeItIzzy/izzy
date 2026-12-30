import type { IncomingHttpHeaders } from 'node:http';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

const DEFAULT_STRIP_COOKIE_PREFIXES = ['__izzy_share_auth=', 'izzy_device='] as const;

function rewriteLoopbackUrlToRelative(rawValue: string, targetPort: number): string {
  try {
    const parsed = new URL(rawValue);
    const host = parsed.hostname.toLowerCase();
    const portNum = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
    if (
      (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') &&
      portNum === targetPort
    ) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
    }
  } catch {
    // Keep non-absolute values untouched
  }
  return rawValue;
}

export function buildUpstreamRequestHeaders(
  incoming: Headers | IncomingHttpHeaders,
  targetPort: number,
  opts?: {
    readonly acceptIdentityForHtml?: boolean;
    readonly keepUpgrade?: boolean;
    readonly stripCookiePrefixes?: readonly string[];
  },
): Record<string, string | string[]> {
  const stripPrefixes = opts?.stripCookiePrefixes ?? DEFAULT_STRIP_COOKIE_PREFIXES;
  const out: Record<string, string | string[]> = {};
  const entries: Array<[string, string | string[]]> =
    incoming instanceof Headers
      ? [...incoming.entries()]
      : Object.entries(incoming).filter((e): e is [string, string | string[]] => e[1] !== undefined);

  let acceptVal = '';
  for (const [rawKey, value] of entries) {
    const key = rawKey.toLowerCase();
    if (!opts?.keepUpgrade && HOP_BY_HOP_HEADERS.has(key)) continue;
    if (
      key === 'host' ||
      key === 'x-forwarded-host' ||
      key === 'x-forwarded-proto' ||
      key === 'x-forwarded-for'
    ) {
      continue;
    }
    if (key === 'accept') {
      acceptVal = Array.isArray(value) ? value.join(',') : value;
    }
    if (key === 'origin') {
      out.origin = `http://localhost:${targetPort}`;
      continue;
    }
    if (key === 'referer') {
      const refStr = Array.isArray(value) ? (value[0] ?? '') : value;
      try {
        const parsed = new URL(refStr);
        out.referer = `http://localhost:${targetPort}${parsed.pathname}${parsed.search}${parsed.hash}`;
      } catch {
        // omit malformed referer
      }
      continue;
    }
    if (key === 'cookie') {
      const rawCookies = Array.isArray(value) ? value : [value];
      const kept = rawCookies
        .flatMap((line) => line.split(';'))
        .map((part) => part.trim())
        .filter(
          (part) =>
            part.length > 0 && !stripPrefixes.some((prefix) => part.startsWith(prefix)),
        );
      if (kept.length > 0) {
        out.cookie = kept.join('; ');
      }
      continue;
    }
    out[key] = value;
  }

  out.host = `localhost:${targetPort}`;
  if (opts?.acceptIdentityForHtml && acceptVal.toLowerCase().includes('text/html')) {
    out['accept-encoding'] = 'identity';
  }
  return out;
}

export function rewriteSetCookieForShare(rawCookie: string, isHttps: boolean): string {
  const parts = rawCookie
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  const rewritten = parts.filter((part) => !/^domain=/i.test(part));
  if (isHttps && !rewritten.some((p) => /^secure$/i.test(p))) {
    rewritten.push('Secure');
  }
  return rewritten.join('; ');
}

export function rewriteDownstreamResponseHeaders(
  upstream: IncomingHttpHeaders,
  opts: {
    readonly isHtmlModified: boolean;
    readonly targetPort: number;
    readonly isHttps: boolean;
    readonly extraHeaders?: Readonly<Record<string, string>>;
  },
): Headers {
  const headers = new Headers();
  for (const [rawKey, value] of Object.entries(upstream)) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(key)) continue;
    if (key === 'x-frame-options') continue;
    if (
      opts.isHtmlModified &&
      (key === 'content-length' ||
        key === 'content-encoding' ||
        key === 'content-security-policy' ||
        key === 'content-security-policy-report-only')
    ) {
      continue;
    }
    if (key === 'location') {
      const loc = Array.isArray(value) ? (value[0] ?? '') : value;
      headers.set('location', rewriteLoopbackUrlToRelative(loc, opts.targetPort));
      continue;
    }
    if (key === 'set-cookie') {
      const list = Array.isArray(value) ? value : [value];
      for (const cookie of list) {
        headers.append('set-cookie', rewriteSetCookieForShare(cookie, opts.isHttps));
      }
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  if (opts.isHtmlModified) {
    headers.set('cache-control', 'no-store');
    headers.set('x-content-type-options', 'nosniff');
  }
  if (opts.extraHeaders) {
    for (const [k, v] of Object.entries(opts.extraHeaders)) {
      headers.set(k, v);
    }
  }
  return headers;
}

export function isHmrWebSocketRequest(reqUrl: string, secWsProtocol?: string | string[]): boolean {
  const proto = (
    Array.isArray(secWsProtocol) ? secWsProtocol.join(',') : (secWsProtocol ?? '')
  ).toLowerCase();
  if (proto.includes('vite-hmr') || proto.includes('vite-ping')) return true;
  const lowerUrl = reqUrl.toLowerCase();
  return (
    lowerUrl.includes('/_next/webpack-hmr') ||
    lowerUrl.includes('/__vite_ping') ||
    lowerUrl.includes('/sockjs-node')
  );
}
