import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AuthMeResponseSchema,
  BootstrapResponseSchema,
  CreatePairingSessionResponseSchema,
  ExchangePairingCodeResponseSchema,
  ListPairedDevicesResponseSchema,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { DEVICE_COOKIE_NAME, PAIRING_TTL_MS } from '../mobile/mobileAuthService';
import type { ProviderAdapter } from '../providers/types';

function createStubAdapter(provider: 'codex' | 'antigravity'): ProviderAdapter {
  return {
    id: provider,
    capabilities: { nativeFork: false, nativeSteer: false, nativeSystemPromptAppend: true, mcpInjection: true, nativeImageInput: true },
    checkHealth: async () => ({ provider, available: true, authenticated: true }),
    listModels: async () => [{ id: `${provider}-stub`, provider, label: provider, familyLabel: provider, thinkingOptions: [{ id: 'high', label: 'High' }], defaultThinking: 'high', supportsVision: true }],
    openSession: async (input) => ({ provider, providerSessionId: `ps_${input.productSessionId}`, cwd: input.cwd, modelId: input.modelId, thinkingLevel: input.thinkingLevel, accessMode: input.accessMode }),
    sendTurn: async function* () {},
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  return setCookie!.split(';')[0]!;
}

describe('Mobile Pairing & Dual-Track Auth HTTP', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      await c.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  async function setup(
    token = 'host-bearer-secret',
    opts?: {
      readonly tailscaleOrigin?: string | null;
      readonly lanOrigin?: string | null;
      readonly tailscaleStatus?: 'serving' | 'installed' | 'unavailable';
    },
  ) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mobile-auth-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token });
    const tsOrigin = opts?.tailscaleOrigin === undefined ? 'https://mac.tail123.ts.net' : opts.tailscaleOrigin;
    const container = createDaemonContainer(config, {
      adapters: { codex: createStubAdapter('codex'), antigravity: createStubAdapter('antigravity') },
      lanOriginProvider: opts?.lanOrigin !== undefined ? () => opts.lanOrigin! : undefined,
      getListeningPort: () => 41931,
      tailscaleDetector: opts?.tailscaleStatus
        ? {
            detectHttpsOrigin: async () => tsOrigin,
            inspectServe: async () => ({ origin: tsOrigin, status: opts.tailscaleStatus! }),
          }
        : {
            detectHttpsOrigin: async () => tsOrigin,
          },
    });
    containers.push(container);
    return container;
  }

  function bearerReq(token: string, urlPath: string, init: RequestInit = {}): Request {
    return new Request(`http://127.0.0.1:41931${urlPath}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
  }

  it('supports single-use 6-digit pairing, HttpOnly cookie auth, host-only guards, and revocation', async () => {
    const c = await setup('host-secret');

    // Start pairing (host only)
    const startRes = await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }));
    expect(startRes.status).toBe(200);
    const { pairing } = CreatePairingSessionResponseSchema.parse(await startRes.json());
    expect(pairing.code).toMatch(/^\d{6}$/);
    expect(pairing.detectedOrigin).toBe('https://mac.tail123.ts.net');
    expect(pairing.originSource).toBe('tailscale');
    expect(pairing.ttlMs).toBe(PAIRING_TTL_MS);

    // Exchange via Tailscale HTTPS forwarded header -> Secure must be set
    const exchangeRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
          host: 'mac.tail123.ts.net',
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '100.64.0.9',
        },
        body: JSON.stringify({ code: pairing.code }),
      }),
    );
    expect(exchangeRes.status).toBe(200);
    const setCookie = exchangeRes.headers.get('set-cookie');
    expect(setCookie).toContain(`${DEVICE_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');

    const { device } = ExchangePairingCodeResponseSchema.parse(await exchangeRes.json());
    expect(device.label).toBe('iPhone Safari');

    // Raw token hash stored in DB, never plaintext token
    const cookiePair = extractCookiePair(setCookie);
    const rawToken = decodeURIComponent(cookiePair.split('=')[1]!);
    const storedRow = c.db.sqlite
      .prepare('SELECT token_hash FROM paired_devices WHERE id = ?')
      .get(device.id) as { token_hash: string };
    expect(storedRow.token_hash).not.toBe(rawToken);
    expect(storedRow.token_hash).toHaveLength(64);

    // Code is single-use
    const replayRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.9' },
        body: JSON.stringify({ code: pairing.code }),
      }),
    );
    expect(replayRes.status).toBe(401);
    expect(((await replayRes.json()) as { error: { code: string } }).error.code).toBe(
      'PAIRING_CODE_INVALID',
    );

    // Device cookie can access regular APIs and /api/mobile/auth/me
    const meRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/auth/me', {
        headers: { cookie: cookiePair },
      }),
    );
    expect(meRes.status).toBe(200);
    const me = AuthMeResponseSchema.parse(await meRes.json());
    expect(me.principalKind).toBe('paired_device');
    expect(me.device?.id).toBe(device.id);

    const bootRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/bootstrap', {
        headers: { cookie: cookiePair },
      }),
    );
    expect(bootRes.status).toBe(200);
    const boot = BootstrapResponseSchema.parse(await bootRes.json());
    expect(boot.auth?.principalKind).toBe('paired_device');
    expect(boot.auth?.device?.id).toBe(device.id);
    expect(boot.auth?.pushSupported).toBe(true);
    expect(boot.pairedDevices).toBeUndefined();

    const hostBootRes = await c.app.request(bearerReq('host-secret', '/api/bootstrap'));
    expect(hostBootRes.status).toBe(200);
    const hostBoot = BootstrapResponseSchema.parse(await hostBootRes.json());
    expect(hostBoot.pairedDevices).toHaveLength(1);
    expect(hostBoot.pairedDevices?.[0]?.id).toBe(device.id);

    // Device cookie CANNOT access host-only endpoints (403 FORBIDDEN)
    for (const [method, urlPath] of [
      ['POST', '/api/mobile/pair/start'],
      ['GET', '/api/mobile/devices'],
      ['DELETE', `/api/mobile/devices/${device.id}`],
    ] as const) {
      const forbiddenRes = await c.app.request(
        new Request(`http://127.0.0.1:41931${urlPath}`, {
          method,
          headers: { cookie: cookiePair },
        }),
      );
      expect(forbiddenRes.status).toBe(403);
    }

    // Host lists and revokes device -> subsequent cookie requests return 401
    const listRes = await c.app.request(bearerReq('host-secret', '/api/mobile/devices'));
    expect(listRes.status).toBe(200);
    expect(ListPairedDevicesResponseSchema.parse(await listRes.json()).devices).toHaveLength(1);

    const revokeRes = await c.app.request(
      bearerReq('host-secret', `/api/mobile/devices/${device.id}`, { method: 'DELETE' }),
    );
    expect(revokeRes.status).toBe(204);

    const afterRevokeRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/bootstrap', {
        headers: { cookie: cookiePair },
      }),
    );
    expect(afterRevokeRes.status).toBe(401);
  });

  it('exempts Secure cookie flag only on non-HTTPS loopback and supports self logout', async () => {
    const c = await setup('host-secret');
    const startRes = await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }));
    const { pairing } = CreatePairingSessionResponseSchema.parse(await startRes.json());

    const exchangeRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '127.0.0.1:41931',
        },
        body: JSON.stringify({ code: pairing.code, label: 'Local Test' }),
      }),
    );
    expect(exchangeRes.status).toBe(200);
    const setCookie = exchangeRes.headers.get('set-cookie')!;
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toContain('Secure');

    const cookiePair = extractCookiePair(setCookie);
    const logoutRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/auth/logout', {
        method: 'POST',
        headers: { cookie: cookiePair, host: '127.0.0.1:41931' },
      }),
    );
    expect(logoutRes.status).toBe(204);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    const afterLogout = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/auth/me', {
        headers: { cookie: cookiePair },
      }),
    );
    expect(afterLogout.status).toBe(401);
  });

  it('enforces rate limiting and invalidates pairing code after repeated failures', async () => {
    const c = await setup('host-secret');
    const startRes = await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }));
    const { pairing } = CreatePairingSessionResponseSchema.parse(await startRes.json());
    const wrongCode = pairing.code === '000000' ? '999999' : '000000';

    for (let i = 0; i < 5; i++) {
      const res = await c.app.request(
        new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.77' },
          body: JSON.stringify({ code: wrongCode }),
        }),
      );
      expect(res.status).toBe(401);
    }

    const lockedRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.77' },
        body: JSON.stringify({ code: pairing.code }),
      }),
    );
    expect(lockedRes.status).toBe(429);
    const body = (await lockedRes.json()) as {
      error: { code: string; details?: { retryAfterSec?: number } };
    };
    expect(body.error.code).toBe('PAIRING_RATE_LIMITED');
    expect(body.error.details?.retryAfterSec).toBeGreaterThan(0);

    // Code itself was invalidated even for a different client IP
    const otherClientRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.88' },
        body: JSON.stringify({ code: pairing.code }),
      }),
    );
    expect(otherClientRes.status).toBe(401);
  });

  it('falls back to LAN origin out-of-the-box, omits Secure on LAN HTTP, and persists custom remote origin (host-only)', async () => {
    const c = await setup('host-secret', {
      tailscaleOrigin: null,
      tailscaleStatus: 'unavailable',
      lanOrigin: 'http://192.168.1.24:41931',
    });

    const startRes = await c.app.request(
      bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }),
    );
    expect(startRes.status).toBe(200);
    const { pairing } = CreatePairingSessionResponseSchema.parse(await startRes.json());
    expect(pairing.originSource).toBe('lan');
    expect(pairing.detectedOrigin).toBe('http://192.168.1.24:41931');
    expect(pairing.lanOrigin).toBe('http://192.168.1.24:41931');
    expect(pairing.tailscaleStatus).toBe('unavailable');

    // LAN plain HTTP omits Secure flag so mobile browsers persist HttpOnly cookie
    const lanExchange = await c.app.request(
      new Request('http://192.168.1.24:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: '192.168.1.24:41931',
        },
        body: JSON.stringify({ code: pairing.code, label: 'LAN iPhone' }),
      }),
    );
    expect(lanExchange.status).toBe(200);
    const lanCookie = lanExchange.headers.get('set-cookie')!;
    expect(lanCookie).toContain('HttpOnly');
    expect(lanCookie).toContain('SameSite=Strict');
    expect(lanCookie).not.toContain('Secure');

    // Paired device cannot change saved remote origin
    const forbiddenSave = await c.app.request(
      new Request('http://192.168.1.24:41931/api/mobile/remote/origin', {
        method: 'PUT',
        headers: {
          cookie: extractCookiePair(lanCookie),
          'content-type': 'application/json',
        },
        body: JSON.stringify({ origin: 'https://evil.example.com' }),
      }),
    );
    expect(forbiddenSave.status).toBe(403);

    // Host persists custom remote origin -> next startPairing returns it
    const saveRes = await c.app.request(
      bearerReq('host-secret', '/api/mobile/remote/origin', {
        method: 'PUT',
        body: JSON.stringify({ origin: 'https://izzy.example.com/some/path' }),
      }),
    );
    expect(saveRes.status).toBe(204);

    const startAfterSave = await c.app.request(
      bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }),
    );
    const savedInfo = CreatePairingSessionResponseSchema.parse(await startAfterSave.json()).pairing;
    expect(savedInfo.savedRemoteOrigin).toBe('https://izzy.example.com');
    expect(savedInfo.originSource).toBe('manual');
    expect(savedInfo.detectedOrigin).toBe('https://izzy.example.com');

    // Clearing saved remote origin falls back to LAN again
    const clearRes = await c.app.request(
      bearerReq('host-secret', '/api/mobile/remote/origin', {
        method: 'PUT',
        body: JSON.stringify({ origin: null }),
      }),
    );
    expect(clearRes.status).toBe(204);
    const startAfterClear = await c.app.request(
      bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }),
    );
    const clearedInfo = CreatePairingSessionResponseSchema.parse(await startAfterClear.json()).pairing;
    expect(clearedInfo.savedRemoteOrigin).toBeNull();
    expect(clearedInfo.originSource).toBe('lan');
  });

  it('prefers saved remote origin over Tailscale Serve, falls back to Tailscale when cleared, and delegates auto-serve keepalive', async () => {
    let autoServedPort: number | null = null;
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mobile-auto-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'host-secret' });
    const c = createDaemonContainer(config, {
      lanOriginProvider: () => 'http://192.168.1.24:41931',
      getListeningPort: () => 41931,
      tailscaleDetector: {
        detectHttpsOrigin: async () => 'https://mac.tail123.ts.net',
        inspectServe: async () => ({
          origin: 'https://mac.tail123.ts.net',
          status: 'serving',
        }),
        ensureAutoServe: async (port) => {
          autoServedPort = port;
          return 'https://mac.tail123.ts.net';
        },
      },
    });
    containers.push(c);

    expect(await c.mobileAuthService.ensureTailscaleAutoServe()).toBe('https://mac.tail123.ts.net');
    expect(autoServedPort).toBe(41931);

    await c.app.request(
      bearerReq('host-secret', '/api/mobile/remote/origin', {
        method: 'PUT',
        body: JSON.stringify({ origin: 'https://izzy.example.com' }),
      }),
    );
    const withCustom = CreatePairingSessionResponseSchema.parse(
      await (
        await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }))
      ).json(),
    ).pairing;
    expect(withCustom.originSource).toBe('manual');
    expect(withCustom.detectedOrigin).toBe('https://izzy.example.com');

    await c.app.request(
      bearerReq('host-secret', '/api/mobile/remote/origin', {
        method: 'PUT',
        body: JSON.stringify({ origin: null }),
      }),
    );
    const fallbackTs = CreatePairingSessionResponseSchema.parse(
      await (
        await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }))
      ).json(),
    ).pairing;
    expect(fallbackTs.originSource).toBe('tailscale');
    expect(fallbackTs.detectedOrigin).toBe('https://mac.tail123.ts.net');
  });

  it('ignores spoofed X-Forwarded-For from direct non-loopback sockets during pairing exchange', async () => {
    const c = await setup('host-secret');
    const startRes = await c.app.request(bearerReq('host-secret', '/api/mobile/pair/start', { method: 'POST' }));
    const { pairing } = CreatePairingSessionResponseSchema.parse(await startRes.json());
    const wrongCode = pairing.code === '000000' ? '999999' : '000000';
    const nonLoopbackEnv = { incoming: { socket: { remoteAddress: '::ffff:192.168.1.42' } } };

    for (let i = 0; i < 5; i += 1) {
      const res = await c.app.request(
        new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${i + 1}` },
          body: JSON.stringify({ code: wrongCode }),
        }),
        undefined,
        nonLoopbackEnv,
      );
      expect(res.status).toBe(401);
    }

    const lockedRes = await c.app.request(
      new Request('http://127.0.0.1:41931/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.200' },
        body: JSON.stringify({ code: wrongCode }),
      }),
      undefined,
      nonLoopbackEnv,
    );
    expect(lockedRes.status).toBe(429);
  });
});
