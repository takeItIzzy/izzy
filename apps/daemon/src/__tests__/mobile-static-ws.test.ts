import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { attachWsUpgrade, isAllowedWsOrigin, WS_CLOSE_DEVICE_REVOKED } from '../http/wsHub';

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString('utf8') }));
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
  });
}

describe('Static Asset Host & WebSocket Security', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('serves static assets with proper cache headers, SPA fallback for /pair, and blocks traversal', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-static-'));
    const dist = path.join(tmp, 'dist');
    const outside = path.join(tmp, 'secret.txt');
    tempDirs.push(tmp);

    await fs.mkdir(path.join(dist, 'assets'), { recursive: true });
    await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html><body>Izzy</body></html>');
    await fs.writeFile(path.join(dist, 'sw.js'), '// sw');
    await fs.writeFile(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1);');
    await fs.writeFile(outside, 'TOP_SECRET');

    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok', webDistDir: dist });
    const container = createDaemonContainer(config);
    containers.push(container);

    const indexRes = await container.app.request(
      new Request('http://127.0.0.1/pair?code=123456', { headers: { accept: 'text/html' } }),
    );
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get('cache-control')).toBe('no-cache');
    expect(await indexRes.text()).toContain('Izzy');

    const assetRes = await container.app.request('http://127.0.0.1/assets/app-abc123.js');
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const swRes = await container.app.request('http://127.0.0.1/sw.js');
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('cache-control')).toBe('no-cache');
    expect(swRes.headers.get('service-worker-allowed')).toBe('/');

    const traversalRes = await container.app.request('http://127.0.0.1/%2e%2e/secret.txt');
    expect([403, 404]).toContain(traversalRes.status);

    const apiMiss = await container.app.request('http://127.0.0.1/api/nonexistent');
    expect(apiMiss.status).toBe(401);
  });

  it('validates WS origin, authenticates via device cookie, tracks presence, and disconnects on revoke', async () => {
    expect(
      isAllowedWsOrigin({
        headers: { origin: 'https://evil.example.com', host: 'mac.tail.ts.net' },
      } as unknown as http.IncomingMessage),
    ).toBe(false);
    expect(
      isAllowedWsOrigin({
        headers: { origin: 'https://mac.tail.ts.net', 'x-forwarded-host': 'mac.tail.ts.net' },
      } as unknown as http.IncomingMessage),
    ).toBe(true);
    expect(
      isAllowedWsOrigin({
        headers: { origin: 'http://localhost:5173', host: '127.0.0.1:41931' },
      } as unknown as http.IncomingMessage),
    ).toBe(true);
    expect(
      isAllowedWsOrigin({
        headers: { origin: 'file://', host: '127.0.0.1:41931' },
      } as unknown as http.IncomingMessage),
    ).toBe(true);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ws-auth-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'host-tok' });
    const container = createDaemonContainer(config, {
      tailscaleDetector: { detectHttpsOrigin: async () => null },
    });
    containers.push(container);

    const server = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    attachWsUpgrade(server, container.eventBus, container.mobileAuthService);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    servers.push(server);
    const { port } = server.address() as AddressInfo;

    // Cross-origin rejected with 403
    const crossOriginWs = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=host-tok`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    const crossOriginErr = await new Promise<string>((resolve) => {
      crossOriginWs.once('unexpected-response', (_req, res) => resolve(String(res.statusCode)));
      crossOriginWs.once('error', (err) => resolve(err.message));
    });
    expect(crossOriginErr).toBe('403');

    // Electron file:// renderer origin allowed
    const electronWs = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=host-tok`, {
      headers: { Origin: 'file://' },
    });
    await waitForOpen(electronWs);
    const electronClosed = waitForClose(electronWs);
    electronWs.close();
    await electronClosed;

    // Pair device and connect with cookie
    const pairing = await container.mobileAuthService.startPairing();
    const { device, rawToken } = container.mobileAuthService.exchangeCode({
      code: pairing.code,
      userAgent: 'iPhone',
      clientKey: 'test-client',
    });

    const deviceWs = new WebSocket(`ws://127.0.0.1:${port}/api/ws`, {
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        Cookie: `izzy_device=${rawToken}`,
      },
    });
    await waitForOpen(deviceWs);

    // Presence updates foreground focus tracking
    deviceWs.send(
      JSON.stringify({ type: 'client_presence', visible: true, focusedSessionId: 'ses_focus' }),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(container.eventBus.hasActiveFocusedDevice('ses_focus')).toBe(true);
    expect(container.eventBus.hasActiveFocusedDevice('ses_other')).toBe(false);

    deviceWs.send(
      JSON.stringify({ type: 'client_presence', visible: false, focusedSessionId: 'ses_focus' }),
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(container.eventBus.hasActiveFocusedDevice('ses_focus')).toBe(false);

    // Revoking device immediately closes WS with 4001
    const closedPromise = waitForClose(deviceWs);
    expect(container.mobileAuthService.revokeDevice(device.id)).toBe(true);
    const closed = await closedPromise;
    expect(closed.code).toBe(WS_CLOSE_DEVICE_REVOKED);
  });

  it('sends resync_required when client lastEventSeq exceeds daemon seq and replays missed events', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ws-resume-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'host-tok' });
    const container = createDaemonContainer(config, {
      tailscaleDetector: { detectHttpsOrigin: async () => null },
    });
    containers.push(container);

    const server = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    attachWsUpgrade(server, container.eventBus, container.mobileAuthService);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    servers.push(server);
    const { port } = server.address() as AddressInfo;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=host-tok`, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    });
    await waitForOpen(ws);

    const waitNextMessage = () =>
      new Promise<{ eventSeq: number; type: string; tone?: string; message?: string }>((resolve) =>
        ws.once('message', (data) => resolve(JSON.parse(data.toString('utf8')))),
      );

    // Daemon seq is 0; client reporting stale seq 999 (e.g. after daemon restart) must trigger resync
    const resyncPromise = waitNextMessage();
    ws.send(JSON.stringify({ type: 'resume', lastEventSeq: 999 }));
    const resyncMsg = await resyncPromise;
    expect(resyncMsg.type).toBe('resync_required');
    expect(resyncMsg.eventSeq).toBe(0);

    // Publish an event while client replays from seq 0
    const replayPromise = waitNextMessage();
    container.eventBus.publish({ type: 'toast', tone: 'info', message: 'replayed' });
    const liveMsg = await replayPromise;
    expect(liveMsg.type).toBe('toast');
    expect(liveMsg.eventSeq).toBe(1);

    const missedPromise = waitNextMessage();
    ws.send(JSON.stringify({ type: 'resume', lastEventSeq: 0 }));
    const missedMsg = await missedPromise;
    expect(missedMsg.type).toBe('toast');
    expect(missedMsg.eventSeq).toBe(1);
    expect(missedMsg.message).toBe('replayed');

    const closed = waitForClose(ws);
    ws.close();
    await closed;
  });
});
