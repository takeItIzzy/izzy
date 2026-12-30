import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { StoredShareRow } from '../db/repos/shareRepo';
import { createLocalServerProxy } from '../shares/proxy/localServerProxy';
import {
  buildUpstreamRequestHeaders,
  isHmrWebSocketRequest,
  rewriteDownstreamResponseHeaders,
} from '../shares/proxy/proxyHeaderPolicy';

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((fn) => fn()));
});

function makeShareRow(port: number, forwardHmrWs = false): StoredShareRow {
  return {
    id: 'shr_dev1',
    workspaceId: 'ws_1',
    title: 'Dev Server',
    token: 'devtoken12',
    tokenHash: 'hash',
    targetKind: 'local_server',
    artifactId: null,
    versionMode: null,
    pinnedVersionId: null,
    localPort: port,
    localInitialPath: '/',
    forwardHmrWs,
    storedStatus: 'active',
    allowComments: true,
    passcodeHash: null,
    passcodePlain: null,
    expiresAt: null,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('proxyHeaderPolicy', () => {
  it('rewrites host/origin/referer, strips CSP on HTML, and converts loopback Location redirects', () => {
    const reqHeaders = buildUpstreamRequestHeaders(
      new Headers({
        host: 's-devtoken12.example.com',
        origin: 'https://s-devtoken12.example.com',
        referer: 'https://s-devtoken12.example.com/orders?page=2',
        cookie: '__izzy_share_auth=secret_sig; app_sid=xyz123',
        accept: 'text/html',
      }),
      5173,
      { acceptIdentityForHtml: true },
    );
    expect(reqHeaders.host).toBe('localhost:5173');
    expect(reqHeaders.origin).toBe('http://localhost:5173');
    expect(reqHeaders.referer).toBe('http://localhost:5173/orders?page=2');
    expect(reqHeaders.cookie).toBe('app_sid=xyz123');
    expect(reqHeaders['accept-encoding']).toBe('identity');

    const onlyAuthCookie = buildUpstreamRequestHeaders(
      new Headers({ cookie: '__izzy_share_auth=secret_sig' }),
      5173,
    );
    expect(onlyAuthCookie.cookie).toBeUndefined();

    const resHeaders = rewriteDownstreamResponseHeaders(
      {
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'",
        location: 'http://localhost:5173/login?next=/home',
        'set-cookie': ['sid=abc; Domain=localhost; Path=/'],
      },
      { isHtmlModified: true, targetPort: 5173, isHttps: true },
    );
    expect(resHeaders.get('x-frame-options')).toBeNull();
    expect(resHeaders.get('content-security-policy')).toBeNull();
    expect(resHeaders.get('location')).toBe('/login?next=/home');
    expect(resHeaders.get('set-cookie')).toBe('sid=abc; Path=/; Secure');
    const ipv6Redirect = rewriteDownstreamResponseHeaders(
      { location: 'http://[::1]:5173/login' },
      { isHtmlModified: false, targetPort: 5173, isHttps: true },
    );
    expect(ipv6Redirect.get('location')).toBe('/login');
    expect(isHmrWebSocketRequest('/', 'vite-hmr')).toBe(true);
    expect(isHmrWebSocketRequest('/ws/chat', 'chat')).toBe(false);
  });
});

describe('LocalServerProxy', () => {
  it('injects share runtime on HTML, streams binary assets, returns 502 when offline, and proxies WS with HMR gate', async () => {
    const mockServer = http.createServer((req, res) => {
      if (req.url === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "script-src 'self'",
        });
        res.end(`<!doctype html><html><body>Host:${req.headers.host}</body></html>`);
        return;
      }
      if (req.url === '/asset.bin') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.from([1, 2, 3, 4]));
        return;
      }
      res.writeHead(404);
      res.end('nope');
    });

    const wss = new WebSocketServer({ noServer: true });
    mockServer.on('upgrade', (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (msg) => ws.send(`echo:${msg.toString()}`));
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const port = (mockServer.address() as AddressInfo).port;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close();
          mockServer.close(() => resolve());
        }),
    );

    const proxy = createLocalServerProxy('/__izzy_share__/runtime.js?v=test');
    const share = makeShareRow(port, false);

    // HTML injection + Host rewrite
    const htmlRes = await proxy.handleHttp(
      share,
      new Request('https://s-devtoken12.example.com/'),
      new URL('https://s-devtoken12.example.com/'),
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-security-policy')).toBeNull();
    const html = await htmlRes.text();
    expect(html).toContain(`Host:localhost:${port}`);
    expect(html).toContain('/__izzy_share__/runtime.js?v=test');

    // Binary streaming
    const binRes = await proxy.handleHttp(
      share,
      new Request('https://s-devtoken12.example.com/asset.bin'),
      new URL('https://s-devtoken12.example.com/asset.bin'),
    );
    expect(Buffer.from(await binRes.arrayBuffer())).toEqual(Buffer.from([1, 2, 3, 4]));

    // Gateway server for WS passthrough test
    const gwServer = http.createServer((_, res) => res.end('ok'));
    gwServer.on('upgrade', (req, socket, head) => {
      const targetShare = req.url?.includes('hmr=1') ? makeShareRow(port, false) : makeShareRow(port, true);
      proxy.handleUpgrade(targetShare, req, socket, head);
    });
    await new Promise<void>((resolve) => gwServer.listen(0, '127.0.0.1', resolve));
    const gwPort = (gwServer.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => gwServer.close(() => resolve())));

    // Normal WS echo succeeds
    const echoed = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/ws`);
      ws.on('open', () => ws.send('hello'));
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString());
      });
      ws.on('error', reject);
    });
    expect(echoed).toBe('echo:hello');

    // HMR WS blocked when forwardHmrWs=false
    const hmrStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/?hmr=1`, 'vite-hmr');
      ws.on('unexpected-response', (_, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => resolve(0));
    });
    expect(hmrStatus).toBe(403);

    // Offline 502
    const offlinePort = port === 49991 ? 49992 : 49991;
    const offlineRes = await proxy.handleHttp(
      makeShareRow(offlinePort),
      new Request('https://s-devtoken12.example.com/'),
      new URL('https://s-devtoken12.example.com/'),
    );
    expect(offlineRes.status).toBe(502);
  });

  it('proxies HTTP HTML injection and WebSocket upgrades to an IPv6-only (::1) server', async () => {
    const v6Server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>ipv6-only</body></html>');
    });
    const wss = new WebSocketServer({ noServer: true });
    v6Server.on('upgrade', (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (msg) => ws.send(`v6:${msg.toString()}`));
      });
    });
    await new Promise<void>((resolve) => v6Server.listen(0, '::1', resolve));
    const v6Port = (v6Server.address() as AddressInfo).port;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          wss.close();
          v6Server.closeAllConnections?.();
          v6Server.close(() => resolve());
        }),
    );

    const proxy = createLocalServerProxy('/__izzy_share__/runtime.js?v=v6');
    const share = makeShareRow(v6Port, true);

    const res = await proxy.handleHttp(
      share,
      new Request('https://s-devtoken12.example.com/'),
      new URL('https://s-devtoken12.example.com/'),
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('ipv6-only');
    expect(html).toContain('/__izzy_share__/runtime.js?v=v6');

    const gwServer = http.createServer((_, res) => res.end('ok'));
    gwServer.on('upgrade', (req, socket, head) => {
      proxy.handleUpgrade(share, req, socket, head);
    });
    await new Promise<void>((resolve) => gwServer.listen(0, '127.0.0.1', resolve));
    const gwPort = (gwServer.address() as AddressInfo).port;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          gwServer.closeAllConnections?.();
          gwServer.close(() => resolve());
        }),
    );

    const echoed = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/ws`);
      ws.on('open', () => ws.send('ping'));
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString());
      });
      ws.on('error', reject);
    });
    expect(echoed).toBe('v6:ping');
  });
});
