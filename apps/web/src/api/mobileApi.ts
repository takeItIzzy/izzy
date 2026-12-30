import type {
  AuthMeResponse,
  BrowseDirectoriesQuery,
  BrowseDirectoriesResponse,
  ConfigureTailscaleServeResponse,
  CreatePairingSessionRequest,
  CreatePairingSessionResponse,
  DeletePushSubscriptionRequest,
  ExchangePairingCodeRequest,
  ExchangePairingCodeResponse,
  ListPairedDevicesResponse,
  PushPublicKeyResponse,
  RegisterPushSubscriptionRequest,
  ResolveRemotePreviewRequest,
  ResolveRemotePreviewResponse,
  SaveRemoteOriginRequest,
} from '@izzy/shared';
import { daemonClient } from './daemonClient';

export const mobileApi = {
  startPairing(input: CreatePairingSessionRequest = {}): Promise<CreatePairingSessionResponse> {
    return daemonClient.requestJson('/api/mobile/pair/start', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  exchangePairingCode(input: ExchangePairingCodeRequest): Promise<ExchangePairingCodeResponse> {
    return daemonClient.requestJson('/api/mobile/pair/exchange', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getAuthMe(): Promise<AuthMeResponse> {
    return daemonClient.requestJson('/api/mobile/auth/me');
  },

  logout(): Promise<void> {
    return daemonClient.requestVoid('/api/mobile/auth/logout', { method: 'POST' });
  },

  listDevices(): Promise<ListPairedDevicesResponse> {
    return daemonClient.requestJson('/api/mobile/devices');
  },

  revokeDevice(deviceId: string): Promise<void> {
    return daemonClient.requestVoid(`/api/mobile/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    });
  },

  browseDirectories(query: BrowseDirectoriesQuery = {}): Promise<BrowseDirectoriesResponse> {
    const params = new URLSearchParams();
    if (query.path) params.set('path', query.path);
    if (query.q) params.set('q', query.q);
    if (query.limit !== undefined) params.set('limit', String(query.limit));
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return daemonClient.requestJson(`/api/directories/browse${suffix}`);
  },

  getPushPublicKey(): Promise<PushPublicKeyResponse> {
    return daemonClient.requestJson('/api/mobile/push/public-key');
  },

  registerPushSubscription(input: RegisterPushSubscriptionRequest): Promise<void> {
    return daemonClient.requestVoid('/api/mobile/push/subscription', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  deletePushSubscription(input: DeletePushSubscriptionRequest): Promise<void> {
    return daemonClient.requestVoid('/api/mobile/push/subscription', {
      method: 'DELETE',
      body: JSON.stringify(input),
    });
  },

  saveRemoteOrigin(input: SaveRemoteOriginRequest): Promise<void> {
    return daemonClient.requestVoid('/api/mobile/remote/origin', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  enableTailscaleServe(): Promise<ConfigureTailscaleServeResponse> {
    return daemonClient.requestJson('/api/mobile/remote/tailscale-serve', {
      method: 'POST',
    });
  },

  resolveRemotePreview(input: ResolveRemotePreviewRequest): Promise<ResolveRemotePreviewResponse> {
    return daemonClient.requestJson('/api/remote-preview/resolve', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
