import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { hashShareToken } from '../db/repos/shareRepo';
import { ShareRateLimiter } from '../shares/shareRateLimiter';
import { ShareTokenCache } from '../shares/shareTokenCache';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-db-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const SAMPLE_ANCHOR = {
  elementKey: 'el_btn',
  selector: '#cta',
  tagName: 'button',
  textExcerpt: '立即体验',
  htmlSnippet: '<button id="cta">立即体验</button>',
  rect: { x: 12, y: 24, width: 120, height: 40 },
  viewport: { width: 1280, height: 720 },
  pinAnchorRatio: { rx: 0.5, ry: 0.5 },
};

describe('ShareTokenCache & ShareRateLimiter', () => {
  it('evicts oldest LRU entries and respects TTL', () => {
    let now = 1000;
    const cache = new ShareTokenCache(50, 2, () => now);
    cache.set('k1', null);
    cache.set('k2', null);
    cache.get('k1'); // promote k1
    cache.set('k3', null); // evicts k2
    expect(cache.get('k2')).toBeUndefined();
    expect(cache.get('k1')).toBeNull();
    now = 1060;
    expect(cache.get('k1')).toBeUndefined();
  });

  it('locks out after max failures and resets cleanly', () => {
    let now = 1000;
    const limiter = new ShareRateLimiter(10, () => now);
    limiter.recordFailure('ip1', 2, 60_000, 30_000);
    expect(limiter.isLocked('ip1').locked).toBe(false);
    limiter.recordFailure('ip1', 2, 60_000, 30_000);
    expect(limiter.isLocked('ip1').locked).toBe(true);
    now += 31_000;
    expect(limiter.isLocked('ip1').locked).toBe(false);
  });
});

describe('ShareRepo, ShareCommentRepo, and ShareService', () => {
  it('handles CRUD, aggregate counts, expiration, snapshot persistence, and delete cleanup', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({
        izzyHome,
        token: 'daemon-token',
        autoServeTailscale: false,
      }),
    );

    try {
      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });
      const htmlPath = path.join(workspace.sourcePath, 'demo.html');
      await fs.writeFile(htmlPath, '<!doctype html><html><body><button id="cta">立即体验</button></body></html>');
      const artifact = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: htmlPath,
        title: 'Demo HTML',
        kind: 'html',
      });

      container.mobileAuthService.saveRemoteOrigin('https://example.com');
      const putRes = await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: {
          authorization: 'Bearer daemon-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });
      expect(putRes.status).toBe(204);

      const { share } = await container.shareService.createShare(workspace.id, {
        target: { kind: 'artifact_html', artifactId: artifact.id, versionMode: 'follow_latest' },
        allowComments: true,
        passcode: '1234',
        expiresInMs: 60_000,
      });
      expect(share.shareUrl).toMatch(/^https:\/\/s-[a-z0-9]{10}\.example\.com\/$/);
      expect(share.hasPasscode).toBe(true);
      expect(share.passcode).toBe('1234');
      expect(share.status).toBe('active');

      const stored = container.shareRepo.findByTokenHash(hashShareToken(share.token))!;
      expect('passcode' in container.shareService.getPublicMeta(stored)).toBe(false);
      const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const pubComment = await container.shareService.createPublicComment({
        share: stored,
        clientKey: '1.2.3.4',
        authorKeyRaw: 'author-key-1',
        authorName: '张三',
        authorColor: '#d65db1',
        text: '这里间距太大了',
        routePath: '/',
        pageTitle: 'Demo',
        anchor: SAMPLE_ANCHOR,
        actionTrail: [{ kind: 'click', label: '点击「立即体验」', repeatCount: 1, ts: Date.now() }],
        snapshot: { buffer: jpegBuf, width: 320, height: 180 },
      });
      expect(pubComment.canDelete).toBe(true);
      expect(pubComment.authorColor).toBe('#d65db1');
      expect(container.shareService.listComments(share.id)[0]?.authorColor).toBe('#d65db1');

      const afterComment = container.shareService.getShareMeta(share.id)!;
      expect(afterComment.totalCommentCount).toBe(1);
      expect(afterComment.openCommentCount).toBe(1);
      expect(afterComment.unreadCommentCount).toBe(1);

      const snapPath = path.join(container.config.shareSnapshotsDir, share.id, `${pubComment.id}.jpg`);
      expect((await fs.stat(snapPath)).size).toBe(jpegBuf.length);

      // Mark read updates aggregate count without N+1
      const readRes = container.shareService.markCommentsRead(share.id);
      expect(readRes.updatedCount).toBe(1);
      expect(readRes.share.unreadCommentCount).toBe(0);

      // Update status to resolved
      const resolvedRes = container.shareService.updateCommentStatus(pubComment.id, 'resolved');
      expect(resolvedRes.share.openCommentCount).toBe(0);

      // Expired status computed dynamically on read
      container.shareService.updateShare(share.id, { expiresAt: Date.now() - 1000 });
      expect(container.shareService.getShareMeta(share.id)?.status).toBe('expired');

      // Delete removes snapshot directory cleanly
      await container.shareService.deleteShare(share.id);
      await expect(fs.stat(snapPath)).rejects.toThrow();
    } finally {
      await container.close();
    }
  });
});
