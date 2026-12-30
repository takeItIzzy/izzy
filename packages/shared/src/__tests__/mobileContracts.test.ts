import { describe, expect, it } from 'vitest';
import {
  ApiErrorCodeSchema,
  AuthMeResponseSchema,
  BrowseDirectoriesQuerySchema,
  BrowseDirectoriesResponseSchema,
  ClientWsMessageSchema,
  ConfigureTailscaleServeResponseSchema,
  CreatePairingSessionRequestSchema,
  CreatePairingSessionResponseSchema,
  ExchangePairingCodeRequestSchema,
  ListPairedDevicesResponseSchema,
  PairedDeviceSchema,
  SaveRemoteOriginRequestSchema,
  ServerWsEventSchema,
  TailscaleServeStatusSchema,
  WebPushSubscriptionInputSchema,
} from '../index';

describe('mobile domain & protocol contracts', () => {
  it('validates paired device and pairing session payloads', () => {
    const device = PairedDeviceSchema.parse({
      id: 'dev_abc123',
      label: 'iPhone Safari',
      userAgent: 'Mozilla/5.0 (iPhone)',
      createdAt: 1000,
      lastSeenAt: 2000,
      pushEnabled: false,
    });
    expect(device.label).toBe('iPhone Safari');

    expect(
      CreatePairingSessionRequestSchema.parse({ customOrigin: 'https://mac.tail.ts.net' })
        .customOrigin,
    ).toBe('https://mac.tail.ts.net');
    expect(CreatePairingSessionRequestSchema.safeParse({ customOrigin: 'not-a-url' }).success).toBe(
      false,
    );

    const pairingRes = CreatePairingSessionResponseSchema.parse({
      pairing: {
        code: '048291',
        expiresAt: 120_000,
        ttlMs: 120_000,
        detectedOrigin: 'https://mac.tail.ts.net',
        originSource: 'tailscale',
        lanOrigin: 'http://192.168.1.24:41931',
        tailscaleOrigin: 'https://mac.tail.ts.net',
        savedRemoteOrigin: null,
        tailscaleStatus: 'serving',
      },
    });
    expect(pairingRes.pairing.code).toBe('048291');

    expect(
      CreatePairingSessionResponseSchema.parse({
        pairing: {
          code: '112233',
          expiresAt: 120_000,
          ttlMs: 120_000,
          detectedOrigin: 'http://192.168.1.24:41931',
          originSource: 'lan',
        },
      }).pairing.originSource,
    ).toBe('lan');

    expect(TailscaleServeStatusSchema.parse('installed')).toBe('installed');
    expect(SaveRemoteOriginRequestSchema.parse({ origin: 'https://izzy.example.com' }).origin).toBe(
      'https://izzy.example.com',
    );
    expect(SaveRemoteOriginRequestSchema.parse({ origin: null }).origin).toBeNull();
    expect(
      ConfigureTailscaleServeResponseSchema.parse({
        origin: 'https://mac.tail.ts.net',
        tailscaleStatus: 'serving',
      }).tailscaleStatus,
    ).toBe('serving');

    expect(ExchangePairingCodeRequestSchema.safeParse({ code: '12345' }).success).toBe(false);
    expect(ExchangePairingCodeRequestSchema.safeParse({ code: '12345a' }).success).toBe(false);
    expect(ExchangePairingCodeRequestSchema.safeParse({ code: '123456' }).success).toBe(true);

    expect(
      AuthMeResponseSchema.parse({
        principalKind: 'paired_device',
        device,
        pushSupported: true,
      }).principalKind,
    ).toBe('paired_device');

    expect(ListPairedDevicesResponseSchema.parse({ devices: [device] }).devices).toHaveLength(1);
  });

  it('validates directory browse query/response and push subscription schemas', () => {
    expect(BrowseDirectoriesQuerySchema.parse({ limit: '50', q: 'izzy' })).toEqual({
      limit: 50,
      q: 'izzy',
    });
    expect(BrowseDirectoriesQuerySchema.safeParse({ limit: '500' }).success).toBe(false);

    const browseRes = BrowseDirectoriesResponseSchema.parse({
      rootPath: '/Users/dev',
      currentPath: '/Users/dev/code',
      parentPath: '/Users/dev',
      breadcrumbs: [
        { name: 'dev', path: '/Users/dev' },
        { name: 'code', path: '/Users/dev/code' },
      ],
      entries: [
        {
          name: 'izzy',
          path: '/Users/dev/code/izzy',
          isGitRepo: true,
          hasChildren: true,
          alreadyAdded: false,
        },
      ],
      truncated: false,
    });
    expect(browseRes.entries[0]?.isGitRepo).toBe(true);

    expect(
      WebPushSubscriptionInputSchema.safeParse({
        endpoint: 'https://push.example.com/sub/1',
        keys: { p256dh: 'short', auth: 'short' },
      }).success,
    ).toBe(false);
    expect(
      WebPushSubscriptionInputSchema.safeParse({
        endpoint: 'https://push.example.com/sub/1',
        keys: {
          p256dh: 'B'.repeat(40),
          auth: 'A'.repeat(16),
        },
      }).success,
    ).toBe(true);
  });

  it('exposes new mobile error codes and WS frame types', () => {
    expect(ApiErrorCodeSchema.parse('FORBIDDEN')).toBe('FORBIDDEN');
    expect(ApiErrorCodeSchema.parse('PAIRING_CODE_INVALID')).toBe('PAIRING_CODE_INVALID');
    expect(ApiErrorCodeSchema.parse('PAIRING_RATE_LIMITED')).toBe('PAIRING_RATE_LIMITED');

    expect(
      ClientWsMessageSchema.parse({
        type: 'client_presence',
        visible: true,
        focusedSessionId: 'ses_1',
      }),
    ).toEqual({
      type: 'client_presence',
      visible: true,
      focusedSessionId: 'ses_1',
    });
    expect(
      ServerWsEventSchema.parse({
        eventSeq: 7,
        type: 'mobile_devices_updated',
      }).type,
    ).toBe('mobile_devices_updated');
  });
});
