import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import {
  extractHtmlDocumentTitle,
  resolveArtifactHtmlTitle,
  resolveLocalServerTitle,
} from '../shares/shareHtmlTitle';

describe('shareHtmlTitle', () => {
  it('extracts and decodes document title, ignoring nested tags and empty titles', () => {
    expect(
      extractHtmlDocumentTitle('<html><head><title>  Review &amp; Demo  </title></head></html>'),
    ).toBe('Review & Demo');
    expect(extractHtmlDocumentTitle('<title><span>Nested</span> &lt;Page&gt;</title>')).toBe(
      'Nested <Page>',
    );
    expect(extractHtmlDocumentTitle('<title>   </title>')).toBeNull();
    expect(extractHtmlDocumentTitle('<html><body>No title</body></html>')).toBeNull();
  });

  it('reads artifact HTML title from disk and falls back when absent', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-title-'));
    try {
      const withTitle = path.join(dir, 'with-title.html');
      const withoutTitle = path.join(dir, 'without-title.html');
      await fs.writeFile(withTitle, '<!doctype html><title>真实标题</title><body>hi</body>');
      await fs.writeFile(withoutTitle, '<!doctype html><body>no title</body>');

      const repoWithTitle = {
        findVersionById: () => ({ snapshotPath: withTitle, bundleRoot: null, bundleEntryRel: null }),
        findLatestVersion: () => null,
      } as unknown as ArtifactRepo;
      const repoWithoutTitle = {
        findVersionById: () => ({
          snapshotPath: withoutTitle,
          bundleRoot: null,
          bundleEntryRel: null,
        }),
        findLatestVersion: () => null,
      } as unknown as ArtifactRepo;

      expect(await resolveArtifactHtmlTitle(repoWithTitle, 'art_1', 'ver_1', '回退标题')).toBe(
        '真实标题',
      );
      expect(await resolveArtifactHtmlTitle(repoWithoutTitle, 'art_1', 'ver_1', '回退标题')).toBe(
        '回退标题',
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('fetches HTML document title from an IPv6-only (::1) local dev server', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>IPv6 Studio &amp; Demo</title></head></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '::1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      expect(await resolveLocalServerTitle(port, '/live', '回退标题')).toBe('IPv6 Studio & Demo');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
