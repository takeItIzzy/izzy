import {
  BrowseDirectoriesQuerySchema,
  CreatePairingSessionRequestSchema,
  DeletePushSubscriptionRequestSchema,
  ExchangePairingCodeRequestSchema,
  RegisterPushSubscriptionRequestSchema,
  SaveRemoteOriginRequestSchema,
  type AuthMeResponse,
  type BrowseDirectoriesResponse,
  type ConfigureTailscaleServeResponse,
  type CreatePairingSessionResponse,
  type ExchangePairingCodeResponse,
  type ListPairedDevicesResponse,
  type PushPublicKeyResponse,
  PutShareDomainConfigRequestSchema,
  ResolveRemotePreviewRequestSchema,
  type ResolveRemotePreviewResponse,
  type ShareDomainConfigResponse,
} from '@izzy/shared';
import { Hono } from 'hono';
import { requireDaemonBearer, type AuthVariables } from '../authMiddleware';
import { resolveTrustedClientIp } from '../clientIp';
import { AppError } from '../errors';
import { parseJsonBody, parseOptionalJsonBody, parseQueryParams } from '../validation';
import type { DirectoryBrowserService } from '../../mobile/directoryBrowserService';
import type { CookieRequestInfo, MobileAuthService } from '../../mobile/mobileAuthService';
import type { MobileSettingsStore } from '../../mobile/mobileSettingsStore';
import type { PushNotificationService } from '../../mobile/pushNotificationService';
import type { PushSubscriptionRepo } from '../../db/repos/pushSubscriptionRepo';
import type { RemotePreviewService } from '../../proxy/remotePreviewService';
import { newShortId } from '../../db/repos/id';

function readCookieRequestInfo(c: {
  req: { header: (name: string) => string | undefined; url: string };
}): CookieRequestInfo {
  let protocol: string | undefined;
  try {
    protocol = new URL(c.req.url).protocol;
  } catch {
    protocol = undefined;
  }
  return {
    host: c.req.header('host'),
    forwardedHost: c.req.header('x-forwarded-host'),
    forwardedProto: c.req.header('x-forwarded-proto'),
    protocol,
  };
}

function resolveClientKey(c: {
  env?: unknown;
  req: { header: (name: string) => string | undefined };
}): string {
  const remoteAddress = (
    c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  )?.incoming?.socket?.remoteAddress;
  return resolveTrustedClientIp((name) => c.req.header(name), remoteAddress, 'local-client');
}

export interface MobileRouteDeps {
  readonly authService: MobileAuthService;
  readonly settingsStore?: MobileSettingsStore;
  readonly directoryBrowser?: DirectoryBrowserService;
  readonly pushService?: PushNotificationService;
  readonly pushRepo?: PushSubscriptionRepo;
  readonly remotePreviewService?: RemotePreviewService;
  readonly onPushSubscriptionsChanged?: () => void;
}

export function createMobileRoutes(deps: MobileRouteDeps): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.post('/mobile/pair/start', requireDaemonBearer, async (c) => {
    const body = await parseOptionalJsonBody(c, CreatePairingSessionRequestSchema);
    const pairing = await deps.authService.startPairing(body.customOrigin);
    const res: CreatePairingSessionResponse = { pairing };
    return c.json(res);
  });

  router.post('/mobile/pair/exchange', async (c) => {
    const body = await parseJsonBody(c, ExchangePairingCodeRequestSchema);
    const userAgent = c.req.header('user-agent') ?? '';
    const { device, rawToken } = deps.authService.exchangeCode({
      code: body.code,
      label: body.label,
      userAgent,
      clientKey: resolveClientKey(c),
    });
    const cookieHeader = deps.authService.buildDeviceCookieHeader(rawToken, readCookieRequestInfo(c));
    c.header('Set-Cookie', cookieHeader);
    const res: ExchangePairingCodeResponse = { device };
    return c.json(res);
  });

  router.get('/mobile/auth/me', (c) => {
    const authCtx = c.get('authContext');
    const device = authCtx.deviceId ? deps.authService.getDevice(authCtx.deviceId) : null;
    const res: AuthMeResponse = {
      principalKind: authCtx.kind,
      device,
      pushSupported: deps.pushService?.isSupported() ?? false,
    };
    return c.json(res);
  });

  router.post('/mobile/auth/logout', (c) => {
    const authCtx = c.get('authContext');
    if (authCtx.kind === 'paired_device' && authCtx.deviceId) {
      deps.authService.revokeDevice(authCtx.deviceId);
    }
    c.header('Set-Cookie', deps.authService.buildClearDeviceCookieHeader(readCookieRequestInfo(c)));
    return c.body(null, 204);
  });

  router.get('/mobile/devices', requireDaemonBearer, (c) => {
    const res: ListPairedDevicesResponse = {
      devices: deps.authService.listDevices(),
    };
    return c.json(res);
  });

  router.delete('/mobile/devices/:id', requireDaemonBearer, (c) => {
    const id = c.req.param('id');
    const revoked = deps.authService.revokeDevice(id);
    if (!revoked) {
      throw new AppError(404, 'NOT_FOUND', `Paired device not found: ${id}`);
    }
    return c.body(null, 204);
  });

  router.put('/mobile/remote/origin', requireDaemonBearer, async (c) => {
    const body = await parseJsonBody(c, SaveRemoteOriginRequestSchema);
    deps.authService.saveRemoteOrigin(body.origin);
    return c.body(null, 204);
  });

  if (deps.settingsStore) {
    const settingsStore = deps.settingsStore;
    router.get('/mobile/remote/share-domain', (c) => {
      const res: ShareDomainConfigResponse = { config: settingsStore.getShareDomainConfig() };
      return c.json(res);
    });

    router.put('/mobile/remote/share-domain', requireDaemonBearer, async (c) => {
      const body = await parseJsonBody(c, PutShareDomainConfigRequestSchema);
      settingsStore.setShareDomainConfig(body.config);
      return c.body(null, 204);
    });
  }

  if (deps.remotePreviewService) {
    const remotePreviewService = deps.remotePreviewService;
    router.post('/remote-preview/resolve', async (c) => {
      const authCtx = c.get('authContext');
      const ownerKey =
        authCtx.kind === 'paired_device' && authCtx.deviceId ? authCtx.deviceId : 'daemon_bearer';
      const body = await parseJsonBody(c, ResolveRemotePreviewRequestSchema);
      const res: ResolveRemotePreviewResponse = remotePreviewService.resolvePreview(
        ownerKey,
        body.url,
      );
      return c.json(res);
    });
  }

  router.post('/mobile/remote/tailscale-serve', requireDaemonBearer, async (c) => {
    const res: ConfigureTailscaleServeResponse = await deps.authService.enableTailscaleServe();
    return c.json(res);
  });

  if (deps.directoryBrowser) {
    const browser = deps.directoryBrowser;
    router.get('/directories/browse', async (c) => {
      const query = parseQueryParams(c, BrowseDirectoriesQuerySchema);
      const res: BrowseDirectoriesResponse = await browser.browse(query);
      return c.json(res);
    });
  }

  if (deps.pushService && deps.pushRepo) {
    const pushService = deps.pushService;
    const pushRepo = deps.pushRepo;

    router.get('/mobile/push/public-key', (c) => {
      const res: PushPublicKeyResponse = { publicKey: pushService.getPublicKey() };
      return c.json(res);
    });

    router.put('/mobile/push/subscription', async (c) => {
      const authCtx = c.get('authContext');
      if (authCtx.kind !== 'paired_device' || !authCtx.deviceId) {
        throw new AppError(403, 'FORBIDDEN', 'Paired device credential required');
      }
      const body = await parseJsonBody(c, RegisterPushSubscriptionRequestSchema);
      pushRepo.upsert({
        id: newShortId('psh'),
        deviceId: authCtx.deviceId,
        endpoint: body.endpoint,
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
        now: Date.now(),
      });
      deps.onPushSubscriptionsChanged?.();
      return c.body(null, 204);
    });

    router.delete('/mobile/push/subscription', async (c) => {
      const authCtx = c.get('authContext');
      if (authCtx.kind !== 'paired_device' || !authCtx.deviceId) {
        throw new AppError(403, 'FORBIDDEN', 'Paired device credential required');
      }
      const body = await parseJsonBody(c, DeletePushSubscriptionRequestSchema);
      pushRepo.deleteByEndpoint(body.endpoint, authCtx.deviceId);
      deps.onPushSubscriptionsChanged?.();
      return c.body(null, 204);
    });
  }

  return router;
}
