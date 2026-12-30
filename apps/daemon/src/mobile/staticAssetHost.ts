import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Hono } from 'hono';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const SPA_FALLBACK_PATHS = new Set(['/', '/pair']);

function resolveSafeDistFile(distRoot: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relPath = decoded.replace(/^\/+/, '');
  const resolved = path.resolve(distRoot, relPath || 'index.html');
  const relativeToRoot = path.relative(distRoot, resolved);
  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
    return null;
  }
  return resolved;
}

function getCacheControl(relPath: string): string {
  if (relPath.startsWith('assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  const base = path.basename(relPath);
  if (base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest') {
    return 'no-cache';
  }
  return 'public, max-age=3600';
}

function streamStaticFile(filePath: string, relPath: string, size: number): Response {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  const headers = new Headers({
    'Content-Type': contentType,
    'Content-Length': String(size),
    'Cache-Control': getCacheControl(relPath),
    'X-Content-Type-Options': 'nosniff',
  });
  if (path.basename(relPath) === 'sw.js') {
    headers.set('Service-Worker-Allowed', '/');
  }
  return new Response(webStream, { status: 200, headers });
}

export function mountStaticAssetHost(app: Hono, webDistDir: string): void {
  const resolvedRoot = path.resolve(webDistDir);

  app.get('*', async (c) => {
    const reqPath = c.req.path;
    if (
      reqPath === '/healthz' ||
      reqPath === '/api' ||
      reqPath.startsWith('/api/') ||
      reqPath === '/preview' ||
      reqPath.startsWith('/preview/')
    ) {
      return c.notFound();
    }

    const candidate = resolveSafeDistFile(resolvedRoot, reqPath);
    if (!candidate) {
      return c.text('Forbidden', 403);
    }

    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) {
        const realRoot = await fsp.realpath(resolvedRoot);
        const realFile = await fsp.realpath(candidate);
        const realRel = path.relative(realRoot, realFile);
        if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
          return c.text('Forbidden', 403);
        }
        return streamStaticFile(realFile, realRel.split(path.sep).join('/'), stat.size);
      }
    } catch {
      // Missing file; consider SPA fallback below
    }

    const accept = c.req.header('accept') ?? '';
    const hasExtension = path.extname(reqPath) !== '';
    if (!hasExtension && SPA_FALLBACK_PATHS.has(reqPath) && accept.includes('text/html')) {
      const indexFile = path.join(resolvedRoot, 'index.html');
      try {
        const stat = await fsp.stat(indexFile);
        if (stat.isFile()) {
          return streamStaticFile(indexFile, 'index.html', stat.size);
        }
      } catch {
        return c.notFound();
      }
    }

    return c.notFound();
  });
}
