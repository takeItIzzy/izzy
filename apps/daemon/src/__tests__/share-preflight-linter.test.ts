import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { lintLocalServerForShare } from '../shares/linter/devServerLintRules';
import { lintHtmlArtifactForShare } from '../shares/linter/htmlShareLintRules';

const tempDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-lint-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((fn) => fn()));
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('htmlShareLintRules', () => {
  it('flags absolute paths, hardcoded localhost, uncompiled entries, missing assets, and canvas-only warning', async () => {
    const dir = await makeTempDir();
    const res = await lintHtmlArtifactForShare({
      html: [
        '<!doctype html><html><body>',
        '<img src="file:///Users/demo/a.png">',
        '<img src="./missing.png">',
        '<script src="./src/main.tsx"></script>',
        '<script>fetch("http://localhost:8080/api")</script>',
        '<canvas></canvas>',
        '</body></html>',
      ].join('\n'),
      entryFileName: 'index.html',
      entryDir: dir,
    });
    const errorCodes = res.errors.map((e) => e.code);
    expect(errorCodes).toContain('SHARE_HTML_LOCAL_ABS_PATH');
    expect(errorCodes).toContain('SHARE_HTML_HARDCODED_LOCALHOST');
    expect(errorCodes).toContain('SHARE_HTML_UNCOMPILED_SOURCE');
    expect(errorCodes).toContain('SHARE_HTML_MISSING_ASSET');
    expect(res.warnings.map((w) => w.code)).toContain('SHARE_HTML_CANVAS_ONLY');
  });

  it('passes clean self-contained HTML with relative bundled asset', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, 'style.css'), 'body { margin: 0; }');
    const res = await lintHtmlArtifactForShare({
      html: '<!doctype html><html><head><link rel="stylesheet" href="./style.css"></head><body><h1>Demo</h1><button>Go</button><p>Ok</p></body></html>',
      entryFileName: 'index.html',
      entryDir: dir,
    });
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });
});

describe('devServerLintRules', () => {
  it('detects daemon port collision, localhost redirects, and hardcoded vite hmr.host', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, 'vite.config.ts'),
      `export default { server: { hmr: { host: 'localhost' } } };`,
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://localhost:5173/login' });
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const forbidden = await lintLocalServerForShare({
      port,
      initialPath: '/',
      daemonPort: port,
    });
    expect(forbidden.errors.map((e) => e.code)).toContain('SHARE_DEV_DAEMON_PORT_FORBIDDEN');

    const redirect = await lintLocalServerForShare({
      port,
      initialPath: '/',
      workspaceRoot: dir,
      daemonPort: 41931,
    });
    expect(redirect.errors.map((e) => e.code)).toContain('SHARE_DEV_LOCALHOST_REDIRECT');
    expect(redirect.warnings.map((w) => w.code)).toContain('SHARE_DEV_HMR_HARDCODED_HOST');
  });

  it('reaches IPv6-only (::1) servers, flags [::1] redirects, and reports localhost on unreachable ports', async () => {
    const okServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>v6</title><body>ok</body>');
    });
    await new Promise<void>((resolve) => okServer.listen(0, '::1', resolve));
    const okPort = (okServer.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => okServer.close(() => resolve())));

    const okRes = await lintLocalServerForShare({
      port: okPort,
      initialPath: '/',
      daemonPort: 41931,
    });
    expect(okRes.errors).toEqual([]);

    const redirectServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://[::1]:5173/login' });
      res.end();
    });
    await new Promise<void>((resolve) => redirectServer.listen(0, '::1', resolve));
    const redirectPort = (redirectServer.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => redirectServer.close(() => resolve())));

    const redirectRes = await lintLocalServerForShare({
      port: redirectPort,
      initialPath: '/',
      daemonPort: 41931,
    });
    expect(redirectRes.errors.map((e) => e.code)).toContain('SHARE_DEV_LOCALHOST_REDIRECT');

    const unusedServer = http.createServer();
    await new Promise<void>((resolve) => unusedServer.listen(0, '127.0.0.1', resolve));
    const unusedPort = (unusedServer.address() as AddressInfo).port;
    await new Promise<void>((resolve) => unusedServer.close(() => resolve()));

    const unreachable = await lintLocalServerForShare({
      port: unusedPort,
      initialPath: '/',
      daemonPort: 41931,
    });
    expect(unreachable.errors[0]?.code).toBe('SHARE_DEV_UNREACHABLE');
    expect(unreachable.errors[0]?.message).toBe(`无法连接 localhost:${unusedPort}`);
  });
});
