import fs from 'node:fs/promises';
import path from 'node:path';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import { requestLoopbackHttp } from '../proxy/loopbackConnect';

const MAX_READ_BYTES = 32 * 1024;
const LOCAL_SERVER_TITLE_TIMEOUT_MS = 1_200;

function decodeHtmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&nbsp;', ' ');
}

export function extractHtmlDocumentTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return null;
  const stripped = match[1]!.replace(/<[^>]*>/g, '');
  const decoded = decodeHtmlEntities(stripped).replace(/\s+/g, ' ').trim();
  if (!decoded) return null;
  return decoded.slice(0, 120);
}

async function readPrefixUtf8(filePath: string): Promise<string> {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(MAX_READ_BYTES);
    const { bytesRead } = await fh.read(buf, 0, MAX_READ_BYTES, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

export async function resolveArtifactHtmlTitle(
  artifactRepo: ArtifactRepo,
  artifactId: string,
  versionId: string | null | undefined,
  fallbackTitle: string,
): Promise<string> {
  try {
    const version = versionId
      ? artifactRepo.findVersionById(artifactId, versionId)
      : artifactRepo.findLatestVersion(artifactId);
    if (!version) return fallbackTitle;
    const entryPath =
      version.bundleRoot && version.bundleEntryRel
        ? path.resolve(version.bundleRoot, version.bundleEntryRel)
        : version.snapshotPath;
    const prefix = await readPrefixUtf8(entryPath);
    return extractHtmlDocumentTitle(prefix) ?? fallbackTitle;
  } catch {
    return fallbackTitle;
  }
}

export async function resolveLocalServerTitle(
  port: number,
  initialPath: string,
  fallbackTitle: string,
): Promise<string> {
  const safePath = initialPath.startsWith('/') ? initialPath : `/${initialPath}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const req = requestLoopbackHttp(
      {
        port,
        method: 'GET',
        path: safePath,
        headers: { host: `localhost:${port}`, accept: 'text/html' },
        timeout: LOCAL_SERVER_TITLE_TIMEOUT_MS,
        keepAlive: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        if (status < 200 || status >= 300 || !contentType.toLowerCase().includes('text/html')) {
          res.destroy();
          finish(fallbackTitle);
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        let done = false;
        const complete = () => {
          if (done) return;
          done = true;
          const text = Buffer.concat(chunks).subarray(0, MAX_READ_BYTES).toString('utf8');
          finish(extractHtmlDocumentTitle(text) ?? fallbackTitle);
        };
        res.on('data', (chunk: Buffer | Uint8Array) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          chunks.push(buf);
          total += buf.length;
          if (total >= MAX_READ_BYTES) {
            res.destroy();
            complete();
          }
        });
        res.on('end', complete);
        res.on('close', complete);
        res.on('error', () => finish(fallbackTitle));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(fallbackTitle);
    });
    req.on('error', () => finish(fallbackTitle));
    req.end();
  });
}
