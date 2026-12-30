import crypto from 'node:crypto';
import type { PairedDevice, PairingSessionInfo, TailscaleServeStatus } from '@izzy/shared';
import { newShortId } from '../db/repos/id';
import {
  type PairedDeviceRepo,
  toPublicPairedDevice,
} from '../db/repos/pairedDeviceRepo';
import { AppError } from '../http/errors';
import type { AuthContext, AuthVerifier, TailscaleOriginDetector } from './authTypes';
import type { MobileSettingsStore } from './mobileSettingsStore';
import { isPrivateLanHost } from './networkDetector';

export const DEVICE_COOKIE_NAME = 'izzy_device';
export const PAIRING_TTL_MS = 120_000;
const DEVICE_COOKIE_MAX_AGE_SEC = 31_536_000;
const TOKEN_CACHE_TTL_MS = 60_000;
const LAST_SEEN_THROTTLE_MS = 60_000;
const MAX_PAIR_FAILURES = 5;
const FAILURE_WINDOW_MS = 5 * 60_000;
const LOCKOUT_MS = 5 * 60_000;

interface ActivePairingSession {
  readonly code: string;
  readonly expiresAt: number;
  failedAttempts: number;
}

interface FailureBucket {
  attempts: number;
  windowStart: number;
  lockedUntil: number;
}

interface CachedTokenEntry {
  readonly deviceId: string;
  readonly expiresAt: number;
}

export interface CookieRequestInfo {
  readonly host?: string;
  readonly forwardedHost?: string;
  readonly forwardedProto?: string;
  readonly protocol?: string;
}

export function constantTimeEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function hashDeviceToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const value = part.slice(eq + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function deriveDeviceLabelFromUserAgent(userAgent: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes('iphone')) return 'iPhone Safari';
  if (ua.includes('ipad')) return 'iPad Safari';
  if (ua.includes('android')) return 'Android Browser';
  if (ua.includes('macintosh') || ua.includes('mac os x')) return 'Mac Browser';
  return '远程浏览器';
}

function shouldMarkCookieSecure(reqInfo: CookieRequestInfo): boolean {
  const forwardedProto = reqInfo.forwardedProto?.split(',')[0]?.trim().toLowerCase();
  const isHttps = forwardedProto === 'https' || reqInfo.protocol === 'https:';
  if (isHttps) return true;
  const effectiveHost = (reqInfo.forwardedHost ?? reqInfo.host ?? '').split(',')[0]?.trim() ?? '';
  const isLoopback = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(effectiveHost);
  if (isLoopback || isPrivateLanHost(effectiveHost)) return false;
  return true;
}

export class MobileAuthService implements AuthVerifier {
  private activePairing: ActivePairingSession | null = null;
  private readonly tokenCache = new Map<string, CachedTokenEntry>();
  private readonly lastSeenWrittenAt = new Map<string, number>();
  private readonly failuresByClient = new Map<string, FailureBucket>();
  private readonly now: () => number;
  private readonly getPushDeviceIds?: () => ReadonlySet<string>;
  private readonly getLanOrigin?: () => string | null;
  private readonly getListeningPort?: () => number;
  private readonly settingsStore?: MobileSettingsStore;
  private readonly onDeviceRevoked?: (deviceId: string) => void;
  private readonly onDevicesChanged?: () => void;

  constructor(
    private readonly daemonToken: string,
    private readonly deviceRepo: PairedDeviceRepo,
    private readonly tailscaleDetector: TailscaleOriginDetector,
    options: {
      readonly now?: () => number;
      readonly getPushDeviceIds?: () => ReadonlySet<string>;
      readonly getLanOrigin?: () => string | null;
      readonly getListeningPort?: () => number;
      readonly settingsStore?: MobileSettingsStore;
      readonly onDeviceRevoked?: (deviceId: string) => void;
      readonly onDevicesChanged?: () => void;
    } = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.getPushDeviceIds = options.getPushDeviceIds;
    this.getLanOrigin = options.getLanOrigin;
    this.getListeningPort = options.getListeningPort;
    this.settingsStore = options.settingsStore;
    this.onDeviceRevoked = options.onDeviceRevoked;
    this.onDevicesChanged = options.onDevicesChanged;
  }

  verifyBearer(token: string): boolean {
    if (!token) return false;
    return constantTimeEqual(this.daemonToken, token);
  }

  verifyDeviceCookie(cookieHeader: string | undefined): AuthContext | null {
    const rawToken = parseCookieValue(cookieHeader, DEVICE_COOKIE_NAME);
    if (!rawToken || rawToken.length < 32) return null;

    const tokenHash = hashDeviceToken(rawToken);
    const ts = this.now();
    const cached = this.tokenCache.get(tokenHash);
    if (cached && ts < cached.expiresAt) {
      this.maybeTouchLastSeen(cached.deviceId, ts);
      return { kind: 'paired_device', deviceId: cached.deviceId };
    }
    if (cached) {
      this.tokenCache.delete(tokenHash);
    }

    const stored = this.deviceRepo.findActiveByTokenHash(tokenHash);
    if (!stored) return null;

    this.tokenCache.set(tokenHash, {
      deviceId: stored.id,
      expiresAt: ts + TOKEN_CACHE_TTL_MS,
    });
    this.maybeTouchLastSeen(stored.id, ts);
    return { kind: 'paired_device', deviceId: stored.id };
  }

  verifyHttpRequest(opts: {
    readonly authorization?: string;
    readonly queryToken?: string;
    readonly cookie?: string;
  }): AuthContext | null {
    const authHeader = opts.authorization ?? '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const presented = bearer || opts.queryToken?.trim() || '';
    if (presented && this.verifyBearer(presented)) {
      return { kind: 'daemon_bearer', deviceId: null };
    }
    return this.verifyDeviceCookie(opts.cookie);
  }

  async startPairing(customOrigin?: string): Promise<PairingSessionInfo> {
    const ts = this.now();
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const expiresAt = ts + PAIRING_TTL_MS;
    this.activePairing = { code, expiresAt, failedAttempts: 0 };

    const port = this.getListeningPort?.() ?? 0;
    const lanOrigin = this.getLanOrigin?.() ?? null;
    const savedRemoteOrigin = this.settingsStore?.getSavedRemoteOrigin() ?? null;

    let tailscaleOrigin: string | null = null;
    let tailscaleStatus: TailscaleServeStatus = 'unavailable';
    if (this.tailscaleDetector.inspectServe) {
      const inspected = await this.tailscaleDetector.inspectServe(port);
      tailscaleOrigin = inspected.origin;
      tailscaleStatus = inspected.status;
    } else {
      tailscaleOrigin = await this.tailscaleDetector.detectHttpsOrigin();
      tailscaleStatus = tailscaleOrigin ? 'serving' : 'unavailable';
    }

    const baseInfo = {
      code,
      expiresAt,
      ttlMs: PAIRING_TTL_MS,
      lanOrigin,
      tailscaleOrigin,
      savedRemoteOrigin,
      tailscaleStatus,
    };

    const trimmedCustom = customOrigin?.trim();
    if (trimmedCustom) {
      return {
        ...baseInfo,
        detectedOrigin: trimmedCustom.replace(/\/+$/, ''),
        originSource: 'manual',
      };
    }

    if (savedRemoteOrigin) {
      return {
        ...baseInfo,
        detectedOrigin: savedRemoteOrigin,
        originSource: 'manual',
      };
    }

    if (tailscaleOrigin && tailscaleStatus === 'serving') {
      return {
        ...baseInfo,
        detectedOrigin: tailscaleOrigin,
        originSource: 'tailscale',
      };
    }

    if (lanOrigin) {
      return {
        ...baseInfo,
        detectedOrigin: lanOrigin,
        originSource: 'lan',
      };
    }

    return {
      ...baseInfo,
      detectedOrigin: null,
      originSource: 'none',
    };
  }

  saveRemoteOrigin(origin: string | null): void {
    this.settingsStore?.setSavedRemoteOrigin(origin);
  }

  async ensureTailscaleAutoServe(): Promise<string | null> {
    const port = this.getListeningPort?.() ?? 0;
    if (!this.tailscaleDetector.ensureAutoServe || port <= 0) {
      return null;
    }
    return this.tailscaleDetector.ensureAutoServe(port);
  }

  async enableTailscaleServe(): Promise<{ origin: string; tailscaleStatus: TailscaleServeStatus }> {
    const port = this.getListeningPort?.() ?? 0;
    if (!this.tailscaleDetector.enableServe) {
      throw new AppError(400, 'VALIDATION_ERROR', '当前环境不支持自动开启 Tailscale Serve');
    }
    try {
      const origin = await this.tailscaleDetector.enableServe(port);
      return { origin, tailscaleStatus: 'serving' };
    } catch (err) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : '开启 Tailscale Serve 失败',
      );
    }
  }

  exchangeCode(input: {
    readonly code: string;
    readonly label?: string;
    readonly userAgent: string;
    readonly clientKey: string;
  }): { readonly device: PairedDevice; readonly rawToken: string } {
    const ts = this.now();
    const bucket = this.getOrResetBucket(input.clientKey, ts);
    if (bucket.lockedUntil > ts) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.lockedUntil - ts) / 1000));
      throw new AppError(429, 'PAIRING_RATE_LIMITED', '尝试次数过多，请稍后再试', {
        retryAfterSec,
      });
    }

    const session = this.activePairing;
    if (!session || ts >= session.expiresAt) {
      this.activePairing = null;
      this.recordFailure(bucket, ts);
      throw new AppError(401, 'PAIRING_CODE_INVALID', '配对码无效或已过期');
    }

    if (!constantTimeEqual(session.code, input.code)) {
      session.failedAttempts += 1;
      if (session.failedAttempts >= MAX_PAIR_FAILURES) {
        this.activePairing = null;
      }
      this.recordFailure(bucket, ts);
      throw new AppError(401, 'PAIRING_CODE_INVALID', '配对码无效或已过期');
    }

    // Consume immediately (single-use)
    this.activePairing = null;
    this.failuresByClient.delete(input.clientKey);

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashDeviceToken(rawToken);
    const label = input.label?.trim() || deriveDeviceLabelFromUserAgent(input.userAgent);
    const stored = this.deviceRepo.insert({
      id: newShortId('dev'),
      label: label.slice(0, 80),
      tokenHash,
      userAgent: input.userAgent.slice(0, 300),
      createdAt: ts,
      lastSeenAt: ts,
    });
    this.tokenCache.set(tokenHash, { deviceId: stored.id, expiresAt: ts + TOKEN_CACHE_TTL_MS });
    this.lastSeenWrittenAt.set(stored.id, ts);
    this.onDevicesChanged?.();

    return {
      device: toPublicPairedDevice(stored, false),
      rawToken,
    };
  }

  listDevices(): PairedDevice[] {
    return this.deviceRepo.listActive(this.getPushDeviceIds?.());
  }

  getDevice(id: string): PairedDevice | null {
    const stored = this.deviceRepo.findActiveById(id);
    if (!stored) return null;
    return toPublicPairedDevice(stored, Boolean(this.getPushDeviceIds?.().has(stored.id)));
  }

  revokeDevice(id: string): boolean {
    const ts = this.now();
    const revoked = this.deviceRepo.revoke(id, ts);
    if (!revoked) return false;
    for (const [hash, entry] of this.tokenCache.entries()) {
      if (entry.deviceId === id) {
        this.tokenCache.delete(hash);
      }
    }
    this.lastSeenWrittenAt.delete(id);
    this.onDeviceRevoked?.(id);
    this.onDevicesChanged?.();
    return true;
  }

  buildDeviceCookieHeader(rawToken: string, reqInfo: CookieRequestInfo): string {
    const parts = [
      `${DEVICE_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
      `Max-Age=${DEVICE_COOKIE_MAX_AGE_SEC}`,
    ];
    if (shouldMarkCookieSecure(reqInfo)) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  buildClearDeviceCookieHeader(reqInfo: CookieRequestInfo): string {
    const parts = [`${DEVICE_COOKIE_NAME}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'];
    if (shouldMarkCookieSecure(reqInfo)) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  private maybeTouchLastSeen(deviceId: string, ts: number): void {
    const prev = this.lastSeenWrittenAt.get(deviceId) ?? 0;
    if (ts - prev < LAST_SEEN_THROTTLE_MS) return;
    this.lastSeenWrittenAt.set(deviceId, ts);
    this.deviceRepo.touchLastSeen(deviceId, ts);
  }

  private getOrResetBucket(clientKey: string, ts: number): FailureBucket {
    const existing = this.failuresByClient.get(clientKey);
    if (!existing) {
      const fresh: FailureBucket = { attempts: 0, windowStart: ts, lockedUntil: 0 };
      this.failuresByClient.set(clientKey, fresh);
      return fresh;
    }
    if (existing.lockedUntil <= ts && ts - existing.windowStart > FAILURE_WINDOW_MS) {
      existing.attempts = 0;
      existing.windowStart = ts;
      existing.lockedUntil = 0;
    }
    return existing;
  }

  private recordFailure(bucket: FailureBucket, ts: number): void {
    bucket.attempts += 1;
    if (bucket.attempts >= MAX_PAIR_FAILURES) {
      bucket.lockedUntil = ts + LOCKOUT_MS;
    }
  }
}
