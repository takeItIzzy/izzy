import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { ShareDomainProbeRegistry, verifyShareDomain } from '../shares/shareDomainProbe';
import { createShareNodeRequestListener } from '../shares/shareHostDispatcher';

const tempDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-domain-probe-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(closers.splice(0).map((fn) => fn()));
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('shareDomainProbe', () => {
  it('verifies loopback Self-Probe end-to-end through createShareNodeRequestListener', async () => {
    const registry = new ShareDomainProbeRegistry();
    const server = http.createServer(
      createShareNodeRequestListener({
        mainListener: (_req, res) => {
          res.writeHead(404);
          res.end('main');
        },
        getDomainConfig: () => null,
        shareGateway: { handleHttp: async () => new Response('nope', { status: 404 }) } as never,
        probeRegistry: registry,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    // Rewrite probe URL host to 127.0.0.1 while keeping Host header equal to probeHost
    const fetchViaLoopback: typeof fetch = (input) => {
      const target = new URL(String(input));
      return new Promise<Response>((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: Number(target.port),
            path: target.pathname,
            method: 'GET',
            headers: { host: target.host },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              resolve(
                new Response(Buffer.concat(chunks), {
                  status: res.statusCode ?? 500,
                  headers: { 'content-type': String(res.headers['content-type'] ?? 'text/plain') },
                }),
              );
            });
          },
        );
        req.on('error', reject);
        req.end();
      });
    };

    const ok = await verifyShareDomain(
      { baseDomain: 'example.com', hostPrefix: 's-' },
      registry,
      { protocol: 'http', port, fetchImpl: fetchViaLoopback },
    );
    expect(ok.ok).toBe(true);
    expect(ok.probeHost).toMatch(/^s-p[a-f0-9]{12}\.example\.com$/);
    expect(ok.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('probes *.localhost with real Node fetch and builds http://s-<token>.localhost:<port>/ URLs', async () => {
    const registry = new ShareDomainProbeRegistry();
    const server = http.createServer(
      createShareNodeRequestListener({
        mainListener: (_req, res) => {
          res.writeHead(404);
          res.end('main');
        },
        getDomainConfig: () => ({ baseDomain: 'localhost', hostPrefix: 's-' }),
        shareGateway: { handleHttp: async () => new Response('nope', { status: 404 }) } as never,
        probeRegistry: registry,
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const res = await verifyShareDomain(
      { baseDomain: 'localhost', hostPrefix: 's-' },
      registry,
      { getDaemonPort: () => port },
    );
    expect(res.ok).toBe(true);
    expect(res.probeHost).toMatch(/^s-p[a-f0-9]{12}\.localhost$/);

    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok-local', autoServeTailscale: false }),
      { getListeningPort: () => port },
    );
    try {
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer tok-local', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'localhost', hostPrefix: 's-' } }),
      });
      const built = container.shareService.buildShareUrl({
        token: 'abc1234567',
        targetKind: 'artifact_html',
        localInitialPath: null,
      });
      expect(built).toBe(`http://s-abc1234567.localhost:${port}/`);
    } finally {
      await container.close();
    }
  });

  it('classifies wrong_target, dns_not_found, tls_error, and timeout accurately', async () => {
    const registry = new ShareDomainProbeRegistry();
    const cfg = { baseDomain: 'example.com', hostPrefix: 's-' };

    const badNonce = await verifyShareDomain(cfg, registry, {
      fetchImpl: async () => new Response(JSON.stringify({ ok: true, nonce: 'wrong' }), { status: 200 }),
    });
    expect(badNonce.ok).toBe(false);
    expect(badNonce.reason).toBe('wrong_target');

    const badStatus = await verifyShareDomain(cfg, registry, {
      fetchImpl: async () => new Response('bad gateway', { status: 502 }),
    });
    expect(badStatus.ok).toBe(false);
    expect(badStatus.reason).toBe('wrong_target');
    expect(badStatus.httpStatus).toBe(502);

    const dnsErr = await verifyShareDomain(cfg, registry, {
      fetchImpl: async () => {
        const err = new TypeError('fetch failed');
        Object.assign(err, { cause: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' } });
        throw err;
      },
    });
    expect(dnsErr.ok).toBe(false);
    expect(dnsErr.reason).toBe('dns_not_found');

    const tlsErr = await verifyShareDomain(cfg, registry, {
      fetchImpl: async () => {
        const err = new TypeError('fetch failed');
        Object.assign(err, { cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID', message: 'cert mismatch' } });
        throw err;
      },
    });
    expect(tlsErr.ok).toBe(false);
    expect(tlsErr.reason).toBe('tls_error');

    const timeoutErr = await verifyShareDomain(cfg, registry, {
      fetchImpl: async () => {
        const err = new Error('timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    });
    expect(timeoutErr.ok).toBe(false);
    expect(timeoutErr.reason).toBe('timeout');
  });

  it('guards POST /api/mobile/remote/share-domain/verify with requireDaemonBearer', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok-secret', autoServeTailscale: false }),
    );
    try {
      const startRes = await container.app.request('/api/mobile/pair/start', {
        method: 'POST',
        headers: { authorization: 'Bearer tok-secret', 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const { pairing } = (await startRes.json()) as { pairing: { code: string } };
      const claimRes = await container.app.request('/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: pairing.code, label: 'Phone' }),
      });
      const cookie = (claimRes.headers.get('set-cookie') ?? '').split(';')[0]!;

      const denied = await container.app.request('/api/mobile/remote/share-domain/verify', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });
      expect(denied.status).toBe(403);
    } finally {
      await container.close();
    }
  });
});
