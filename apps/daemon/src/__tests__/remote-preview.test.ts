import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createLoopbackProxy } from '../proxy/loopbackProxy';
import { RemotePreviewGateway } from '../proxy/remotePreviewGateway';
import { RemotePreviewService } from '../proxy/remotePreviewService';
import { MobileSettingsStore } from '../mobile/mobileSettingsStore';
import {
  createShareNodeRequestListener,
  createShareUpgradeGuard,
  parseHostForShare,
} from '../shares/shareHostDispatcher';

const tempDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-remote-preview-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((fn) => fn()));
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('parseHostForShare remote_dev routing', () => {
  it('routes d- prefix to remote_dev and avoids collision when share prefix is d-', () => {
    const shareCfg = { baseDomain: 'example.com', hostPrefix: 's-' };
    expect(parseHostForShare('d-abcdefghijklmnop123456.example.com', shareCfg)).toEqual({
      kind: 'remote_dev',
      token: 'abcdefghijklmnop123456',
    });
    expect(parseHostForShare('d-short.example.com', shareCfg)).toEqual({
      kind: 'unknown_subdomain',
    });
    expect(parseHostForShare('s-abcd1234.example.com', shareCfg)).toEqual({
      kind: 'share',
      token: 'abcd1234',
    });

    const dShareCfg = { baseDomain: 'example.com', hostPrefix: 'd-' };
    expect(parseHostForShare('d-abcd1234.example.com', dShareCfg)).toEqual({
      kind: 'share',
      token: 'abcd1234',
    });
    expect(parseHostForShare('r-abcdefghijklmnop123456.example.com', dShareCfg)).toEqual({
      kind: 'remote_dev',
      token: 'abcdefghijklmnop123456',
    });
  });
});

describe('RemotePreviewService', () => {
  it('validates targets, reuses leases per (owner, port), isolates owners, and revokes on owner delete', async () => {
    const izzyHome = await makeTempHome();
    const settingsStore = new MobileSettingsStore(izzyHome);
    const service = new RemotePreviewService({
      settingsStore,
      getDaemonPort: () => 41931,
      getMcpBridgePort: () => 42000,
    });

    expect(() => service.resolvePreview('dev_1', 'http://localhost:5173/')).toThrow('尚未配置分享域名');

    settingsStore.setShareDomainConfig({ baseDomain: 'example.com', hostPrefix: 's-' });
    expect(() => service.resolvePreview('dev_1', 'http://example.com:5173/')).toThrow();
    expect(() => service.resolvePreview('dev_1', 'http://localhost:41931/')).toThrow();
    expect(() => service.resolvePreview('dev_1', 'http://localhost:42000/')).toThrow();
    expect(() => service.resolvePreview('dev_1', 'https://localhost:5173/')).toThrow();

    const first = service.resolvePreview('dev_1', 'http://127.0.0.1:5173/app?tab=1');
    const second = service.resolvePreview('dev_1', 'http://localhost:5173/settings');
    const otherOwner = service.resolvePreview('dev_2', 'http://localhost:5173/app');

    expect(first.proxyOrigin).toBe(second.proxyOrigin);
    expect(second.proxyUrl).toBe(`${first.proxyOrigin}/settings`);
    expect(second.canonicalUrl).toBe('http://localhost:5173/settings');
    expect(otherOwner.proxyOrigin).not.toBe(first.proxyOrigin);

    const token1 = new URL(first.proxyOrigin).hostname.split('.')[0]!.slice(2);
    const token2 = new URL(otherOwner.proxyOrigin).hostname.split('.')[0]!.slice(2);
    expect(service.resolveActiveLeaseByToken(token1)).not.toBeNull();
    service.revokeOwner('dev_1');
    expect(service.resolveActiveLeaseByToken(token1)).toBeNull();
    expect(service.resolveActiveLeaseByToken(token2)).not.toBeNull();
  });
});

describe('RemotePreviewGateway + dispatcher + HTTP lifecycle', () => {
  it('injects annotator runtime, serves scripts, strips izzy_device cookie, allows HMR WS, and revokes on device delete', async () => {
    const devServer = http.createServer((req, res) => {
      if (req.url === '/cookie-check') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(String(req.headers.cookie ?? ''));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1>Dev App</h1></body></html>');
    });
    const devWss = new WebSocketServer({ noServer: true });
    devServer.on('upgrade', (req, socket, head) => {
      devWss.handleUpgrade(req, socket, head, (ws) => {
        ws.on('message', (msg) => ws.send(`hmr:${msg.toString()}`));
      });
    });
    await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', resolve));
    const devPort = (devServer.address() as AddressInfo).port;
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          devWss.close();
          devServer.close(() => resolve());
        }),
    );

    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'daemon-tok', autoServeTailscale: false }),
    );
    closers.push(() => container.close());

    await container.app.request('/api/mobile/remote/share-domain', {
      method: 'PUT',
      headers: { authorization: 'Bearer daemon-tok', 'content-type': 'application/json' },
      body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
    });

    // Unauthenticated resolve fails with 401
    const unauthRes = await container.app.request('/api/remote-preview/resolve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://localhost:${devPort}/` }),
    });
    expect(unauthRes.status).toBe(401);

    // Pair a mobile device and resolve through cookie auth
    const startPair = await container.app.request('/api/mobile/pair/start', {
      method: 'POST',
      headers: { authorization: 'Bearer daemon-tok' },
    });
    const { pairing } = (await startPair.json()) as { pairing: { code: string } };
    const exchange = await container.app.request('/api/mobile/pair/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: pairing.code, label: 'Test Phone' }),
    });
    const { device } = (await exchange.json()) as { device: { id: string } };
    const deviceCookie = (exchange.headers.get('set-cookie') ?? '').split(';')[0]!;

    const resolveRes = await container.app.request('/api/remote-preview/resolve', {
      method: 'POST',
      headers: { cookie: deviceCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://localhost:${devPort}/hello` }),
    });
    expect(resolveRes.status).toBe(200);
    const resolved = (await resolveRes.json()) as {
      proxyOrigin: string;
      proxyUrl: string;
      canonicalUrl: string;
      port: number;
    };
    const proxyHost = new URL(resolved.proxyOrigin).host;
    const token = proxyHost.split('.')[0]!.slice(2);
    expect(resolved.port).toBe(devPort);
    expect(resolved.canonicalUrl).toBe(`http://localhost:${devPort}/hello`);

    const server = http.createServer(
      createShareNodeRequestListener({
        mainListener: getRequestListener(container.app.fetch),
        getDomainConfig: () => container.shareService.getDomainConfig(),
        shareGateway: container.shareModule.shareGateway,
        remotePreviewGateway: container.remotePreviewGateway,
      }),
    );
    const upgradeGuard = createShareUpgradeGuard({
      getDomainConfig: () => container.shareService.getDomainConfig(),
      shareGateway: container.shareModule.shareGateway,
      remotePreviewGateway: container.remotePreviewGateway,
    });
    server.on('upgrade', (req, socket, head) => {
      if (!upgradeGuard(req, socket, head)) socket.destroy();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const gwPort = (server.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    // HTML injection + privacy headers
    const htmlRes = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>(
      (resolve, reject) => {
        http
          .get(
            {
              host: '127.0.0.1',
              port: gwPort,
              path: '/',
              headers: { host: proxyHost },
            },
            (res) => {
              let body = '';
              res.on('data', (c) => (body += c.toString()));
              res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
            },
          )
          .on('error', reject);
      },
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['referrer-policy']).toBe('no-referrer');
    expect(htmlRes.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(htmlRes.body).toContain('/__izzy_dev__/annotator.js?v=');

    // Annotator and snapshot helper script routes
    const annotatorRes = await container.remotePreviewGateway.handleHttp(
      token,
      new Request(`${resolved.proxyOrigin}/__izzy_dev__/annotator.js`),
      new URL(`${resolved.proxyOrigin}/__izzy_dev__/annotator.js`),
    );
    expect(annotatorRes.status).toBe(200);
    expect(await annotatorRes.text()).toContain('izzy:web-annotator:connect');

    const helperRes = await container.remotePreviewGateway.handleHttp(
      token,
      new Request(`${resolved.proxyOrigin}/__izzy_dev__/snapshot-helper.js`),
      new URL(`${resolved.proxyOrigin}/__izzy_dev__/snapshot-helper.js`),
    );
    expect(helperRes.status).toBe(200);

    // Strips izzy_device cookie upstream
    const cookieRes = await container.remotePreviewGateway.handleHttp(
      token,
      new Request(`${resolved.proxyOrigin}/cookie-check`, {
        headers: { cookie: 'izzy_device=secret; app_sid=abc' },
      }),
      new URL(`${resolved.proxyOrigin}/cookie-check`),
    );
    expect(await cookieRes.text()).toBe('app_sid=abc');

    // Allows HMR WebSocket upgrades
    const hmrEcho = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${gwPort}/`, 'vite-hmr', {
        headers: { host: proxyHost },
      });
      ws.on('open', () => ws.send('ping'));
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString());
      });
      ws.on('error', reject);
    });
    expect(hmrEcho).toBe('hmr:ping');

    // Deleting the paired device revokes the remote preview lease immediately
    const delRes = await container.app.request(`/api/mobile/devices/${device.id}`, {
      method: 'DELETE',
      headers: { authorization: 'Bearer daemon-tok' },
    });
    expect(delRes.status).toBe(204);

    const revokedGwRes = await container.remotePreviewGateway.handleHttp(
      token,
      new Request(`${resolved.proxyOrigin}/`),
      new URL(`${resolved.proxyOrigin}/`),
    );
    expect(revokedGwRes.status).toBe(404);

    // Sanity check standalone gateway with custom loopback proxy
    const standalone = new RemotePreviewGateway(container.remotePreviewService, createLoopbackProxy());
    expect(standalone).toBeDefined();
  });
});
