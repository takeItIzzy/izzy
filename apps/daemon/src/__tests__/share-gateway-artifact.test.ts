import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { sanitizeShareRedirectPath } from '../shares/shareGateway';
import { parseHostForShare } from '../shares/shareHostDispatcher';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-gw-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const ANCHOR = {
  elementKey: 'el_hero',
  selector: 'h1',
  tagName: 'h1',
  textExcerpt: 'Hello',
  htmlSnippet: '<h1>Hello</h1>',
  rect: { x: 0, y: 0, width: 200, height: 40 },
  viewport: { width: 1280, height: 720 },
  pinAnchorRatio: { rx: 0.5, ry: 0.5 },
};

describe('parseHostForShare', () => {
  const cfg = { baseDomain: 'example.com', hostPrefix: 's-' };

  it('routes exact root host to main, prefixed token to share, and stray subdomains to 404', () => {
    expect(parseHostForShare('example.com', cfg)).toEqual({ kind: 'main' });
    expect(parseHostForShare('izzy.example.org', cfg)).toEqual({ kind: 'main' });
    expect(parseHostForShare('127.0.0.1:41931', cfg)).toEqual({ kind: 'main' });
    expect(parseHostForShare('s-abcd123456.example.com', cfg)).toEqual({
      kind: 'share',
      token: 'abcd123456',
    });
    expect(parseHostForShare('admin.example.com', cfg)).toEqual({ kind: 'unknown_subdomain' });
    expect(parseHostForShare('a.b.example.com', cfg)).toEqual({ kind: 'unknown_subdomain' });
  });
});

describe('sanitizeShareRedirectPath', () => {
  it('allows relative site paths and rejects open redirects, control chars, and internal share paths', () => {
    expect(sanitizeShareRedirectPath('/live')).toBe('/live');
    expect(sanitizeShareRedirectPath('/live?tab=2')).toBe('/live?tab=2');
    expect(sanitizeShareRedirectPath('https://evil.com')).toBe('/');
    expect(sanitizeShareRedirectPath('//evil.com')).toBe('/');
    expect(sanitizeShareRedirectPath('/\\evil.com')).toBe('/');
    expect(sanitizeShareRedirectPath('/__izzy_share__/unlock')).toBe('/');
    expect(sanitizeShareRedirectPath('/live\r\nSet-Cookie: x')).toBe('/');
    expect(sanitizeShareRedirectPath(undefined, '/live')).toBe('/live');
  });
});

describe('ShareGateway + ArtifactShareHandler', () => {
  it('injects share runtime, serves bundle assets, enforces passcode, accepts snapshot comments, and revokes cleanly', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'daemon-tok', autoServeTailscale: false }),
    );
    try {
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer daemon-tok', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });

      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });
      const htmlPath = path.join(workspace.sourcePath, 'index.html');
      const cssPath = path.join(workspace.sourcePath, 'styles.css');
      await fs.writeFile(cssPath, 'body { color: teal; }');
      await fs.writeFile(
        htmlPath,
        '<!doctype html><html><head><link rel="stylesheet" href="./styles.css"></head><body><h1>Hello</h1></body></html>',
      );
      const artifact = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: htmlPath,
        title: 'Demo Site',
        kind: 'html',
      });

      const { share } = await container.shareService.createShare(workspace.id, {
        target: { kind: 'artifact_html', artifactId: artifact.id, versionMode: 'follow_latest' },
        allowComments: true,
        passcode: 'open-sesame',
      });

      const gw = container.shareModule.shareGateway;
      const base = `https://s-${share.token}.example.com`;

      // Blocked before unlock on subpath preserves query in hidden next field
      const lockedRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/live?tab=2`),
        new URL(`${base}/live?tab=2`),
      );
      expect(lockedRes.status).toBe(401);
      const lockedHtml = await lockedRes.text();
      expect(lockedHtml).toContain('name="color-scheme" content="light dark"');
      expect(lockedHtml).toContain('Demo Site');
      expect(lockedHtml).toContain('需要访问口令');
      expect(lockedHtml).not.toContain('#0f766e');
      expect(lockedHtml).toContain('#7287fd');
      expect(lockedHtml).toContain('name="next" value="/live?tab=2"');

      // HTML form unlock with wrong passcode returns aria-invalid state and preserves next
      const badForm = new FormData();
      badForm.set('passcode', 'wrong');
      badForm.set('next', '/live?tab=2');
      const badHtmlUnlock = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/unlock`, {
          method: 'POST',
          body: badForm,
        }),
        new URL(`${base}/__izzy_share__/unlock`),
      );
      expect(badHtmlUnlock.status).toBe(401);
      const badHtmlBody = await badHtmlUnlock.text();
      expect(badHtmlBody).toContain('aria-invalid="true"');
      expect(badHtmlBody).toContain('name="next" value="/live?tab=2"');

      // HTML form unlock with valid passcode preserves subpath redirect
      const okForm = new FormData();
      okForm.set('passcode', 'open-sesame');
      okForm.set('next', '/live?tab=2');
      const okFormUnlock = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/unlock`, {
          method: 'POST',
          body: okForm,
        }),
        new URL(`${base}/__izzy_share__/unlock`),
      );
      expect(okFormUnlock.status).toBe(303);
      expect(okFormUnlock.headers.get('location')).toBe('/live?tab=2');

      // HTML form unlock with open-redirect next falls back safely to /
      const evilForm = new FormData();
      evilForm.set('passcode', 'open-sesame');
      evilForm.set('next', '//evil.com');
      const evilFormUnlock = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/unlock`, {
          method: 'POST',
          body: evilForm,
        }),
        new URL(`${base}/__izzy_share__/unlock`),
      );
      expect(evilFormUnlock.status).toBe(303);
      expect(evilFormUnlock.headers.get('location')).toBe('/');

      // Unlock with wrong passcode (JSON)
      const badUnlock = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/unlock`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'wrong' }),
        }),
        new URL(`${base}/__izzy_share__/unlock`),
      );
      expect(badUnlock.status).toBe(401);
      expect(await badUnlock.json()).toEqual({ error: '口令错误' });

      // Unlock with correct passcode (JSON) returns sanitized redirectTo
      const okUnlock = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/unlock`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ passcode: 'open-sesame', next: '/live?tab=2' }),
        }),
        new URL(`${base}/__izzy_share__/unlock`),
      );
      expect(okUnlock.status).toBe(200);
      expect(await okUnlock.json()).toEqual({ ok: true, redirectTo: '/live?tab=2' });
      const cookie = (okUnlock.headers.get('set-cookie') ?? '').split(';')[0]!;

      // HTML injected + sibling CSS served
      const htmlRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/`, { headers: { cookie } }),
        new URL(`${base}/`),
      );
      expect(htmlRes.status).toBe(200);
      const htmlBody = await htmlRes.text();
      expect(htmlBody).toContain('/__izzy_share__/runtime.js?v=');

      const cssRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/styles.css`, { headers: { cookie } }),
        new URL(`${base}/styles.css`),
      );
      expect(cssRes.status).toBe(200);
      expect(await cssRes.text()).toContain('color: teal');

      // Submit comment with JPEG snapshot
      const form = new FormData();
      form.set(
        'payload',
        JSON.stringify({
          authorName: '李四',
          authorColor: '#209fb5',
          text: '标题很醒目',
          routePath: '/',
          pageTitle: 'Demo',
          anchor: ANCHOR,
          actionTrail: [],
          snapshotWidth: 320,
          snapshotHeight: 180,
        }),
      );
      form.set(
        'snapshot',
        new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], { type: 'image/jpeg' }),
        'shot.jpg',
      );
      const postRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/comments`, {
          method: 'POST',
          headers: { cookie, 'x-share-author-key': 'author-secret-key-123456' },
          body: form,
        }),
        new URL(`${base}/__izzy_share__/comments`),
      );
      expect(postRes.status).toBe(201);
      const created = (await postRes.json()) as {
        comment: { id: string; snapshotUrl?: string; authorColor?: string };
      };
      expect(created.comment.authorColor).toBe('#209fb5');
      expect(created.comment.snapshotUrl).toBe(`/__izzy_share__/snapshots/${created.comment.id}`);

      // Other author cannot delete
      const forbiddenDel = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/comments/${created.comment.id}`, {
          method: 'DELETE',
          headers: { cookie, 'x-share-author-key': 'different-key-999999' },
        }),
        new URL(`${base}/__izzy_share__/comments/${created.comment.id}`),
      );
      expect(forbiddenDel.status).toBe(403);

      // Same author can delete
      const okDel = await gw.handleHttp(
        share.token,
        new Request(`${base}/__izzy_share__/comments/${created.comment.id}`, {
          method: 'DELETE',
          headers: { cookie, 'x-share-author-key': 'author-secret-key-123456' },
        }),
        new URL(`${base}/__izzy_share__/comments/${created.comment.id}`),
      );
      expect(okDel.status).toBe(204);

      // Revoked share returns 410 immediately
      container.shareService.updateShare(share.id, { status: 'revoked' });
      const revokedRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/`, { headers: { cookie } }),
        new URL(`${base}/`),
      );
      expect(revokedRes.status).toBe(410);
    } finally {
      await container.close();
    }
  });

  it('ignores spoofed X-Forwarded-For from non-loopback sockets and enforces global per-share passcode cap', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'daemon-tok', autoServeTailscale: false }),
    );
    try {
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer daemon-tok', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });
      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });
      const htmlPath = path.join(workspace.sourcePath, 'index.html');
      await fs.writeFile(htmlPath, '<h1>Locked</h1>');
      const artifact = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: htmlPath,
        title: 'Locked Site',
        kind: 'html',
      });
      const { share } = await container.shareService.createShare(workspace.id, {
        target: { kind: 'artifact_html', artifactId: artifact.id, versionMode: 'follow_latest' },
        allowComments: false,
        passcode: 'correct-pass',
      });

      const gw = container.shareModule.shareGateway;
      const base = `https://s-${share.token}.example.com`;
      const unlock = (xff: string, remoteAddress: string, passcode = 'wrong') =>
        gw.handleHttp(
          share.token,
          new Request(`${base}/__izzy_share__/unlock`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
            body: JSON.stringify({ passcode }),
          }),
          new URL(`${base}/__izzy_share__/unlock`),
          { remoteAddress },
        );

      // Direct non-loopback client rotating X-Forwarded-For still locks after 5 attempts
      for (let i = 0; i < 5; i += 1) {
        const res = await unlock(`203.0.113.${i + 1}`, '192.168.1.50');
        expect(res.status).toBe(401);
      }
      const directLocked = await unlock('203.0.113.99', '192.168.1.50', 'correct-pass');
      expect(directLocked.status).toBe(429);

      // Rotating IPs behind loopback still hit the global per-share cap (20 failures total; 5 already recorded)
      for (let i = 0; i < 15; i += 1) {
        const res = await unlock(`198.51.100.${i + 1}`, '127.0.0.1');
        expect(res.status).toBe(401);
      }
      const globalLocked = await unlock('198.51.100.250', '127.0.0.1', 'correct-pass');
      expect(globalLocked.status).toBe(429);
    } finally {
      await container.close();
    }
  });

  it('supports HTTP Range 206, 416, and HEAD short-circuit for bundled video assets with security headers', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'daemon-tok', autoServeTailscale: false }),
    );
    try {
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer daemon-tok', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });

      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });
      const htmlPath = path.join(workspace.sourcePath, 'index.html');
      const videoPath = path.join(workspace.sourcePath, 'demo.mp4');
      await fs.writeFile(videoPath, '0123456789abcdef', 'utf8');
      await fs.writeFile(
        htmlPath,
        '<!doctype html><html><body><video src="./demo.mp4"></video></body></html>',
      );
      const artifact = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: htmlPath,
        title: 'Video Demo Site',
        kind: 'html',
      });

      const { share } = await container.shareService.createShare(workspace.id, {
        target: { kind: 'artifact_html', artifactId: artifact.id, versionMode: 'follow_latest' },
        allowComments: false,
      });

      const gw = container.shareModule.shareGateway;
      const base = `https://s-${share.token}.example.com`;

      const fullRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/demo.mp4`),
        new URL(`${base}/demo.mp4`),
      );
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullRes.headers.get('cache-control')).toBe('private, max-age=3600');
      expect(fullRes.headers.get('referrer-policy')).toBe('no-referrer');
      expect(fullRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await fullRes.text()).toBe('0123456789abcdef');

      const rangeRes = await gw.handleHttp(
        share.token,
        new Request(`${base}/demo.mp4`, { headers: { range: 'bytes=0-3' } }),
        new URL(`${base}/demo.mp4`),
      );
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
      expect(rangeRes.headers.get('content-range')).toBe('bytes 0-3/16');
      expect(rangeRes.headers.get('content-length')).toBe('4');
      expect(rangeRes.headers.get('referrer-policy')).toBe('no-referrer');
      expect(rangeRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await rangeRes.text()).toBe('0123');

      const headFull = await gw.handleHttp(
        share.token,
        new Request(`${base}/demo.mp4`, { method: 'HEAD' }),
        new URL(`${base}/demo.mp4`),
      );
      expect(headFull.status).toBe(200);
      expect(headFull.body).toBeNull();
      expect(headFull.headers.get('accept-ranges')).toBe('bytes');
      expect(headFull.headers.get('content-length')).toBe('16');

      const headRange = await gw.handleHttp(
        share.token,
        new Request(`${base}/demo.mp4`, { method: 'HEAD', headers: { range: 'bytes=8-11' } }),
        new URL(`${base}/demo.mp4`),
      );
      expect(headRange.status).toBe(206);
      expect(headRange.body).toBeNull();
      expect(headRange.headers.get('content-range')).toBe('bytes 8-11/16');
      expect(headRange.headers.get('content-length')).toBe('4');

      const invalidRange = await gw.handleHttp(
        share.token,
        new Request(`${base}/demo.mp4`, { headers: { range: 'bytes=100-200' } }),
        new URL(`${base}/demo.mp4`),
      );
      expect(invalidRange.status).toBe(416);
      expect(invalidRange.headers.get('content-range')).toBe('bytes */16');
    } finally {
      await container.close();
    }
  });
});
