export interface OriginGuardHeaders {
  readonly origin?: string | null;
  readonly host?: string | null;
  readonly forwardedHost?: string | null;
  readonly secFetchSite?: string | null;
}

export interface OriginGuardOptions {
  readonly allowMissingOrigin?: boolean;
  readonly allowFileOrigin?: boolean;
  readonly allowNullOrigin?: boolean;
  readonly enforceSecFetchSite?: boolean;
}

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

function resolveEffectiveHost(headers: OriginGuardHeaders): string {
  const raw = headers.forwardedHost ?? headers.host ?? '';
  return raw.split(',')[0]?.trim().toLowerCase() ?? '';
}

export function isAllowedSameOriginRequest(
  headers: OriginGuardHeaders,
  opts: OriginGuardOptions = {},
): boolean {
  const allowMissingOrigin = opts.allowMissingOrigin ?? true;
  const allowFileOrigin = opts.allowFileOrigin ?? false;
  const allowNullOrigin = opts.allowNullOrigin ?? false;
  const enforceSecFetchSite = opts.enforceSecFetchSite ?? true;

  const secFetchSite = headers.secFetchSite?.trim().toLowerCase();
  if (enforceSecFetchSite && (secFetchSite === 'cross-site' || secFetchSite === 'same-site')) {
    return false;
  }

  const rawOrigin = headers.origin?.trim();
  if (!rawOrigin) {
    return allowMissingOrigin;
  }
  if (rawOrigin === 'null') {
    return allowNullOrigin;
  }
  if (/^file:\/\//i.test(rawOrigin)) {
    return allowFileOrigin;
  }
  if (LOOPBACK_ORIGIN_RE.test(rawOrigin)) {
    return true;
  }

  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const effectiveHost = resolveEffectiveHost(headers);
    if (!effectiveHost) {
      return false;
    }
    return (
      parsed.host.toLowerCase() === effectiveHost ||
      parsed.hostname.toLowerCase() === effectiveHost
    );
  } catch {
    return false;
  }
}

export function isMutatingHttpMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS';
}
