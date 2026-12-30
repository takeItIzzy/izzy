import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { isAllowedSameOriginRequest } from '../http/originGuard';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-origin-guard-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('isAllowedSameOriginRequest', () => {
  it('blocks same-site cross-subdomain origins and Sec-Fetch-Site same-site', () => {
    expect(
      isAllowedSameOriginRequest({
        origin: 'https://s-abc12345.example.com',
        host: 'example.com',
        secFetchSite: 'same-site',
      }),
    ).toBe(false);

    expect(
      isAllowedSameOriginRequest({
        origin: 'https://s-abc12345.example.com',
        host: 'example.com',
      }),
    ).toBe(false);
  });

  it('allows exact same-origin, forwarded host match, and loopback origins', () => {
    expect(
      isAllowedSameOriginRequest({
        origin: 'https://example.com',
        host: '127.0.0.1:41931',
        forwardedHost: 'example.com',
        secFetchSite: 'same-origin',
      }),
    ).toBe(true);

    expect(
      isAllowedSameOriginRequest({
        origin: 'http://localhost:5173',
        host: '127.0.0.1:41932',
      }),
    ).toBe(true);
  });
});

describe('HTTP authMiddleware origin guard and share-domain routes', () => {
  it('rejects same-site cookie mutations with 403 and text/plain JSON bodies with 415', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({
        izzyHome,
        token: 'secret-daemon-token',
        autoServeTailscale: false,
      }),
    );

    try {
      const pairing = await container.mobileAuthService.startPairing();
      const pairRes = await container.app.request('/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: pairing.code, label: 'Test Browser' }),
      });
      expect(pairRes.status).toBe(200);
      const setCookie = pairRes.headers.get('set-cookie') ?? '';
      const cookiePair = setCookie.split(';')[0]!;

      const csrfRes = await container.app.request('/api/directories', {
        method: 'POST',
        headers: {
          cookie: cookiePair,
          host: 'example.com',
          origin: 'https://s-demo1234.example.com',
          'sec-fetch-site': 'same-site',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ path: izzyHome }),
      });
      expect(csrfRes.status).toBe(403);

      const textPlainRes = await container.app.request('/api/directories', {
        method: 'POST',
        headers: {
          cookie: cookiePair,
          host: 'example.com',
          origin: 'https://example.com',
          'sec-fetch-site': 'same-origin',
          'content-type': 'text/plain',
        },
        body: JSON.stringify({ path: izzyHome }),
      });
      expect(textPlainRes.status).toBe(415);

      const putDomainForbidden = await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: {
          cookie: cookiePair,
          host: 'example.com',
          origin: 'https://example.com',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });
      expect(putDomainForbidden.status).toBe(403);

      const putDomainOk = await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: {
          authorization: 'Bearer secret-daemon-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });
      expect(putDomainOk.status).toBe(204);

      const getDomainRes = await container.app.request('/api/mobile/remote/share-domain', {
        headers: { cookie: cookiePair },
      });
      expect(getDomainRes.status).toBe(200);
      expect(await getDomainRes.json()).toEqual({
        config: { baseDomain: 'example.com', hostPrefix: 's-' },
      });
    } finally {
      await container.close();
    }
  });
});
