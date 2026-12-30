import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import { injectScriptIntoHtml } from '@izzy/shared';
import { defaultHtmlEntryName } from '../artifacts/artifactPreviewSigner';
import type { ArtifactService } from '../artifacts/artifactService';
import { isStrictlyInside } from '../artifacts/localPathPolicy';
import type { StoredShareRow } from '../db/repos/shareRepo';

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function decodeSafeSubpath(rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const trimmed = decoded.replace(/^\/+/, '');
  if (!trimmed) return '';
  const segments = trimmed.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) return null;
  return segments.join('/');
}

export function createArtifactShareHandler(
  artifactService: ArtifactService,
  runtimeScriptUrl: string,
) {
  return async function handleArtifactShareRequest(
    share: StoredShareRow,
    req: Request,
    url: URL,
  ): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    if (!share.artifactId) {
      return new Response('Not Found', { status: 404 });
    }

    let artifact;
    let version;
    try {
      artifact = artifactService.getStoredArtifact(share.artifactId);
      const versionId =
        share.versionMode === 'pinned' && share.pinnedVersionId
          ? share.pinnedVersionId
          : artifact.latestVersionId;
      if (!versionId) return new Response('Not Found', { status: 404 });
      version = artifactService.getStoredArtifactVersion(artifact.id, versionId);
    } catch {
      return new Response('Not Found', { status: 404 });
    }

    if (artifact.kind !== 'html') {
      return new Response('Not Found', { status: 404 });
    }

    const decoded = decodeSafeSubpath(url.pathname);
    if (decoded === null) {
      return new Response('Forbidden', { status: 403 });
    }

    let filePath: string;
    if (version.bundleRoot) {
      const entryRel =
        version.bundleEntryRel || defaultHtmlEntryName(artifact.sourcePath, version.snapshotPath);
      const targetRel = decoded || entryRel;
      let realRoot: string;
      let realTarget: string;
      try {
        realRoot = await fsp.realpath(version.bundleRoot);
        realTarget = await fsp.realpath(path.resolve(realRoot, targetRel));
      } catch {
        return new Response('Not Found', { status: 404 });
      }
      if (!isStrictlyInside(realTarget, realRoot)) {
        return new Response('Forbidden', { status: 403 });
      }
      const stat = await fsp.stat(realTarget).catch(() => null);
      if (!stat?.isFile()) {
        return new Response('Not Found', { status: 404 });
      }
      filePath = realTarget;
    } else {
      const expectedEntry = defaultHtmlEntryName(artifact.sourcePath, version.snapshotPath);
      if (decoded && decoded !== expectedEntry && decoded !== 'index.html') {
        return new Response('Not Found', { status: 404 });
      }
      const exists = await fsp
        .stat(version.snapshotPath)
        .then((s) => s.isFile())
        .catch(() => false);
      if (!exists) {
        return new Response('Not Found', { status: 404 });
      }
      filePath = version.snapshotPath;
    }

    const mimeType =
      MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    if (mimeType.startsWith('text/html')) {
      const rawHtml = await fsp.readFile(filePath, 'utf8');
      const injected = injectScriptIntoHtml(
        rawHtml,
        `<script src="${runtimeScriptUrl}" defer></script>`,
      );
      return new Response(req.method === 'HEAD' ? null : injected, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const stat = await fsp.stat(filePath);
    const headers = new Headers({
      'Content-Type': mimeType,
      'Content-Length': String(stat.size),
      'Cache-Control': 'private, max-age=3600',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') {
      return new Response(null, { status: 200, headers });
    }
    const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream<Uint8Array>;
    return new Response(stream, { status: 200, headers });
  };
}
