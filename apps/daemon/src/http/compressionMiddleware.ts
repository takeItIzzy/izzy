import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { MiddlewareHandler } from 'hono';
import { appendServerTiming } from './serverTiming';

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const MIN_COMPRESS_BYTES = 1024;
const MAX_COMPRESS_BYTES = 32 * 1024 * 1024;

export type SupportedEncoding = 'br' | 'gzip';

export function parsePreferredEncoding(acceptEncoding: string | undefined): SupportedEncoding | null {
  if (!acceptEncoding) return null;

  let bestEncoding: SupportedEncoding | null = null;
  let bestQuality = 0;

  for (const rawPart of acceptEncoding.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;

    const segments = part.split(';').map((s) => s.trim());
    const enc = segments[0]?.toLowerCase();
    if (enc !== 'br' && enc !== 'gzip') continue;

    let quality = 1;
    let valid = true;
    for (let i = 1; i < segments.length; i += 1) {
      const param = segments[i]!;
      const eq = param.indexOf('=');
      if (eq === -1) continue;
      if (param.slice(0, eq).trim().toLowerCase() === 'q') {
        const parsed = Number(param.slice(eq + 1).trim());
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
          valid = false;
          break;
        }
        quality = parsed;
      }
    }

    if (!valid || quality <= 0) continue;

    if (quality > bestQuality || (quality === bestQuality && enc === 'br' && bestEncoding !== 'br')) {
      bestQuality = quality;
      bestEncoding = enc;
    }
  }

  return bestEncoding;
}

export function isCompressibleContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return false;
  if (
    mediaType === 'application/json' ||
    mediaType === 'application/javascript' ||
    mediaType === 'application/manifest+json' ||
    mediaType === 'image/svg+xml' ||
    mediaType.startsWith('text/')
  ) {
    return true;
  }
  return mediaType.endsWith('+json') || mediaType.endsWith('+xml');
}

function mergeVaryAcceptEncoding(headers: Headers): void {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('Vary', 'Accept-Encoding');
    return;
  }
  const tokens = existing
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.some((t) => t.toLowerCase() === 'accept-encoding' || t === '*')) {
    return;
  }
  tokens.push('Accept-Encoding');
  headers.set('Vary', tokens.join(', '));
}

export function createCompressionMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method.toUpperCase() === 'HEAD') {
      await next();
      return;
    }

    const encoding = parsePreferredEncoding(c.req.header('accept-encoding'));
    if (!encoding) {
      await next();
      return;
    }

    await next();

    const res = c.res;
    if (!res || !res.body) return;
    if (res.status < 200 || res.status === 204 || res.status === 206 || res.status === 304) {
      return;
    }
    if (res.headers.has('content-encoding') || res.headers.has('content-range')) {
      return;
    }
    if (!isCompressibleContentType(res.headers.get('content-type'))) {
      return;
    }

    const declaredLenHeader = res.headers.get('content-length');
    if (declaredLenHeader !== null) {
      const declaredLen = Number(declaredLenHeader);
      if (Number.isFinite(declaredLen) && (declaredLen < MIN_COMPRESS_BYTES || declaredLen > MAX_COMPRESS_BYTES)) {
        return;
      }
    }

    const raw = Buffer.from(await res.arrayBuffer());
    const headers = new Headers(res.headers);
    if (raw.byteLength < MIN_COMPRESS_BYTES || raw.byteLength > MAX_COMPRESS_BYTES) {
      c.res = new Response(raw, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
      return;
    }

    const compressStart = performance.now();
    const compressed =
      encoding === 'br'
        ? await brotliCompressAsync(raw, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: 4,
              [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            },
          })
        : await gzipAsync(raw, { level: 6 });
    const compressDurMs = performance.now() - compressStart;

    mergeVaryAcceptEncoding(headers);
    const varyHeader = headers.get('vary')!;

    if (compressed.byteLength >= raw.byteLength) {
      c.res = new Response(raw, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
      c.res.headers.set('Vary', varyHeader);
      appendServerTiming(c.res.headers, 'compress', compressDurMs);
      return;
    }

    // Hono's `c.res = ...` setter copies all headers (except content-type) from
    // the previous `c.res` onto the new Response, which would restore an upstream
    // uncompressed `Content-Length` (e.g. from staticAssetHost or rangeStream).
    // Mutate `c.res.headers` after replacing `c.res` so compressed headers win.
    c.res = new Response(compressed, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
    c.res.headers.set('Content-Encoding', encoding);
    c.res.headers.set('Content-Length', String(compressed.byteLength));
    c.res.headers.set('Vary', varyHeader);
    appendServerTiming(c.res.headers, 'compress', compressDurMs);
    const etag = c.res.headers.get('etag');
    if (etag && !etag.startsWith('W/')) {
      c.res.headers.set('ETag', `W/${etag}`);
    }
  };
}
