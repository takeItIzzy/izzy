import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { injectScriptIntoHtml, WEB_ANNOTATOR_RUNTIME_SCRIPT } from '@izzy/shared';
import { Hono } from 'hono';
import type { ArtifactPreviewSigner } from '../../artifacts/artifactPreviewSigner';
import { defaultHtmlEntryName } from '../../artifacts/artifactPreviewSigner';
import type { ArtifactService } from '../../artifacts/artifactService';
import { isRealPathAllowedInContainment, isStrictlyInside } from '../../artifacts/localPathPolicy';
import type { LocalPreviewRegistry } from '../../artifacts/localPreviewRegistry';
import { serveFileWithRange } from '../rangeStream';

const IMMUTABLE_CACHE_CONTROL = 'private, max-age=31536000, immutable';
const ARTIFACT_PREVIEW_PREFIX = '/preview/artifacts/';
const LOCAL_PREVIEW_PREFIX = '/preview/local/';
const ANNOTATOR_SCRIPT_PATH = '/preview/__izzy_annotator.js';
const ANNOTATOR_SCRIPT_VERSION = crypto
  .createHash('sha256')
  .update(WEB_ANNOTATOR_RUNTIME_SCRIPT)
  .digest('hex')
  .slice(0, 12);
export const ANNOTATOR_SCRIPT_URL = `${ANNOTATOR_SCRIPT_PATH}?v=${ANNOTATOR_SCRIPT_VERSION}`;

export function injectAnnotatorScriptTag(html: string, scriptSrc = ANNOTATOR_SCRIPT_URL): string {
  return injectScriptIntoHtml(html, `<script src="${scriptSrc}"></script>`);
}

const PREVIEW_MIME_TYPES: Readonly<Record<string, string>> = {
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
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const PREVIEW_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const HTML_SANDBOX_CSP = 'sandbox allow-scripts;';

function withPreviewHeaders(
  response: Response,
  opts?: { readonly sandboxHtml?: boolean },
): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(PREVIEW_SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  if (opts?.sandboxHtml) {
    headers.set('Content-Security-Policy', HTML_SANDBOX_CSP);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function decodeSubpath(reqPath: string, prefix: string, segmentsToMatch: readonly string[]): string | null {
  const encodedPrefix = `${prefix}${segmentsToMatch.map((s) => encodeURIComponent(s)).join('/')}/`;
  const rawPrefix = `${prefix}${segmentsToMatch.join('/')}/`;
  let rawSubpath = '';
  if (reqPath.startsWith(encodedPrefix)) {
    rawSubpath = reqPath.slice(encodedPrefix.length);
  } else if (reqPath.startsWith(rawPrefix)) {
    rawSubpath = reqPath.slice(rawPrefix.length);
  } else {
    return null;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSubpath);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  const segments = decoded.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  return segments.join('/');
}

function corsPreflightHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range',
    'Referrer-Policy': 'no-referrer',
  };
}

export function createArtifactPreviewRoutes(
  artifactService: ArtifactService,
  previewSigner: ArtifactPreviewSigner,
  localPreviewRegistry?: LocalPreviewRegistry,
): Hono {
  const router = new Hono();

  router.get(ANNOTATOR_SCRIPT_PATH, (c) =>
    withPreviewHeaders(
      c.text(WEB_ANNOTATOR_RUNTIME_SCRIPT, 200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      }),
    ),
  );

  router.options('/preview/artifacts/:token/:artifactId/:versionId/*', (c) =>
    c.body(null, 204, corsPreflightHeaders()),
  );

  router.get('/preview/artifacts/:token/:artifactId/:versionId/*', async (c) => {
    const token = c.req.param('token');
    const artifactId = c.req.param('artifactId');
    const versionId = c.req.param('versionId');

    if (!previewSigner.verify(token, artifactId, versionId)) {
      return withPreviewHeaders(c.text('Forbidden', 403));
    }

    const subpath = decodeSubpath(c.req.path, ARTIFACT_PREVIEW_PREFIX, [token, artifactId, versionId]);
    if (!subpath) {
      return withPreviewHeaders(c.text('Forbidden', 403));
    }

    let artifact;
    let version;
    try {
      artifact = artifactService.getStoredArtifact(artifactId);
      version = artifactService.getStoredArtifactVersion(artifactId, versionId);
    } catch {
      return withPreviewHeaders(c.text('Not Found', 404));
    }

    if (artifact.kind !== 'html') {
      return withPreviewHeaders(c.text('Not Found', 404));
    }

    let filePath: string;
    if (version.bundleRoot) {
      let realBundleRoot: string;
      let realTarget: string;
      try {
        realBundleRoot = await fsp.realpath(version.bundleRoot);
        const candidate = path.resolve(realBundleRoot, subpath);
        realTarget = await fsp.realpath(candidate);
      } catch {
        return withPreviewHeaders(c.text('Not Found', 404));
      }
      if (!isStrictlyInside(realTarget, realBundleRoot)) {
        return withPreviewHeaders(c.text('Forbidden', 403));
      }
      const stat = await fsp.stat(realTarget).catch(() => null);
      if (!stat?.isFile()) {
        return withPreviewHeaders(c.text('Not Found', 404));
      }
      filePath = realTarget;
    } else {
      const expectedEntry = defaultHtmlEntryName(artifact.sourcePath, version.snapshotPath);
      if (subpath !== expectedEntry && subpath !== 'index.html') {
        return withPreviewHeaders(c.text('Not Found', 404));
      }
      const exists = await fsp
        .stat(version.snapshotPath)
        .then((s) => s.isFile())
        .catch(() => false);
      if (!exists) {
        return withPreviewHeaders(c.text('Not Found', 404));
      }
      filePath = version.snapshotPath;
    }

    const mimeType =
      PREVIEW_MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    const isHtml = mimeType.startsWith('text/html');
    if (c.req.query('izzy_annotate') === '1' && isHtml) {
      const html = await fsp.readFile(filePath, 'utf8');
      return withPreviewHeaders(
        c.html(injectAnnotatorScriptTag(html), 200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        }),
        { sandboxHtml: true },
      );
    }
    const res = await serveFileWithRange(c, {
      filePath,
      mimeType,
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
    return withPreviewHeaders(res, { sandboxHtml: isHtml });
  });

  if (localPreviewRegistry) {
    router.options('/preview/local/:token/:grantId/*', (c) =>
      c.body(null, 204, corsPreflightHeaders()),
    );

    router.get('/preview/local/:token/:grantId/*', async (c) => {
      const token = c.req.param('token');
      const grantId = c.req.param('grantId');

      if (!previewSigner.verifyLocal(token, grantId)) {
        return withPreviewHeaders(c.text('Forbidden', 403));
      }

      const subpath = decodeSubpath(c.req.path, LOCAL_PREVIEW_PREFIX, [token, grantId]);
      if (!subpath) {
        return withPreviewHeaders(c.text('Forbidden', 403));
      }

      const grant = localPreviewRegistry.get(grantId);
      if (!grant) {
        return withPreviewHeaders(c.text('Not Found', 404));
      }

      let realTarget: string;
      try {
        realTarget = await fsp.realpath(path.resolve(grant.rootReal, subpath));
      } catch {
        return withPreviewHeaders(c.text('Not Found', 404));
      }

      if (!isRealPathAllowedInContainment(realTarget, grant.rootReal, grant.policyConfig)) {
        return withPreviewHeaders(c.text('Forbidden', 403));
      }

      const stat = await fsp.stat(realTarget).catch(() => null);
      if (!stat?.isFile()) {
        return withPreviewHeaders(c.text('Not Found', 404));
      }

      const mimeType =
        PREVIEW_MIME_TYPES[path.extname(realTarget).toLowerCase()] ?? 'application/octet-stream';
      const isHtml = mimeType.startsWith('text/html');
      if (c.req.query('izzy_annotate') === '1' && isHtml) {
        const html = await fsp.readFile(realTarget, 'utf8');
        return withPreviewHeaders(
          c.html(injectAnnotatorScriptTag(html), 200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          }),
          { sandboxHtml: true },
        );
      }
      const res = await serveFileWithRange(c, {
        filePath: realTarget,
        mimeType,
        cacheControl: 'no-store',
      });
      return withPreviewHeaders(res, { sandboxHtml: isHtml });
    });
  }

  return router;
}
