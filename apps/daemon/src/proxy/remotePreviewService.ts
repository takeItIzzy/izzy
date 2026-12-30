import crypto from 'node:crypto';
import {
  isLoopbackShareBaseDomain,
  resolveRemoteDevHostPrefix,
  type ResolveRemotePreviewResponse,
} from '@izzy/shared';
import { AppError } from '../http/errors';
import type { MobileSettingsStore } from '../mobile/mobileSettingsStore';

const TOKEN_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const DEFAULT_TOKEN_LENGTH = 22;
const DEFAULT_TTL_MS = 12 * 60 * 60_000;
const MAX_LEASES_PER_OWNER = 16;

export interface RemotePreviewLease {
  readonly token: string;
  readonly ownerKey: string;
  readonly port: number;
  readonly hostPrefix: string;
  expiresAt: number;
  lastUsedAt: number;
}

export interface RemotePreviewServiceDeps {
  readonly settingsStore: MobileSettingsStore;
  readonly getDaemonPort?: () => number;
  readonly getMcpBridgePort?: () => number | null;
  readonly now?: () => number;
  readonly ttlMs?: number;
}

function generateCapabilityToken(length = DEFAULT_TOKEN_LENGTH): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TOKEN_ALPHABET[bytes[i]! % TOKEN_ALPHABET.length]!;
  }
  return out;
}

function parseLoopbackTarget(rawUrl: string): { readonly port: number; readonly pathSuffix: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', '无效的开发服务器地址');
  }
  if (parsed.protocol !== 'http:') {
    throw new AppError(400, 'VALIDATION_ERROR', '仅支持 http:// 本机开发服务器地址');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') {
    throw new AppError(400, 'VALIDATION_ERROR', '仅支持代理本机 loopback 地址');
  }
  if (!parsed.port) {
    throw new AppError(400, 'VALIDATION_ERROR', '开发服务器地址必须包含端口号');
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new AppError(400, 'VALIDATION_ERROR', '端口必须在 1024 到 65535 之间');
  }
  const pathSuffix = `${parsed.pathname}${parsed.search}${parsed.hash}` || '/';
  return { port, pathSuffix };
}

export class RemotePreviewService {
  private readonly leasesByToken = new Map<string, RemotePreviewLease>();
  private readonly now: () => number;
  private readonly ttlMs: number;

  constructor(private readonly deps: RemotePreviewServiceDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.ttlMs = deps.ttlMs ?? DEFAULT_TTL_MS;
  }

  resolvePreview(ownerKey: string, rawUrl: string): ResolveRemotePreviewResponse {
    const { port, pathSuffix } = parseLoopbackTarget(rawUrl);
    const daemonPort = this.deps.getDaemonPort?.();
    const mcpPort = this.deps.getMcpBridgePort?.();
    if (port === daemonPort || (mcpPort && port === mcpPort)) {
      throw new AppError(400, 'VALIDATION_ERROR', `禁止代理 Izzy 服务自身端口 ${port}`);
    }

    const cfg = this.deps.settingsStore.getShareDomainConfig();
    if (!cfg) {
      throw new AppError(422, 'VALIDATION_ERROR', '尚未配置分享域名');
    }

    const ts = this.now();
    this.sweepExpired(ts);

    const hostPrefix = resolveRemoteDevHostPrefix(cfg.hostPrefix);
    let lease: RemotePreviewLease | undefined;
    for (const candidate of this.leasesByToken.values()) {
      if (
        candidate.ownerKey === ownerKey &&
        candidate.port === port &&
        candidate.hostPrefix === hostPrefix
      ) {
        lease = candidate;
        break;
      }
    }

    if (lease) {
      lease.lastUsedAt = ts;
      lease.expiresAt = ts + this.ttlMs;
    } else {
      this.evictIfOverCap(ownerKey);
      let token = generateCapabilityToken();
      while (this.leasesByToken.has(token)) {
        token = generateCapabilityToken();
      }
      lease = {
        token,
        ownerKey,
        port,
        hostPrefix,
        lastUsedAt: ts,
        expiresAt: ts + this.ttlMs,
      };
      this.leasesByToken.set(token, lease);
    }

    const proxyOrigin = isLoopbackShareBaseDomain(cfg.baseDomain)
      ? `http://${lease.hostPrefix}${lease.token}.${cfg.baseDomain}:${daemonPort ?? 41931}`
      : `https://${lease.hostPrefix}${lease.token}.${cfg.baseDomain}`;

    return {
      proxyOrigin,
      proxyUrl: `${proxyOrigin}${pathSuffix}`,
      canonicalUrl: `http://localhost:${port}${pathSuffix}`,
      port,
      expiresAt: lease.expiresAt,
    };
  }

  resolveActiveLeaseByToken(rawToken: string): RemotePreviewLease | null {
    const normalized = rawToken.trim().toLowerCase();
    if (!/^[a-z0-9]{16,32}$/.test(normalized)) return null;
    const lease = this.leasesByToken.get(normalized);
    if (!lease) return null;
    const ts = this.now();
    if (lease.expiresAt <= ts) {
      this.leasesByToken.delete(normalized);
      return null;
    }
    lease.lastUsedAt = ts;
    lease.expiresAt = ts + this.ttlMs;
    return lease;
  }

  revokeOwner(ownerKey: string): void {
    for (const [token, lease] of this.leasesByToken) {
      if (lease.ownerKey === ownerKey) {
        this.leasesByToken.delete(token);
      }
    }
  }

  private sweepExpired(ts: number): void {
    for (const [token, lease] of this.leasesByToken) {
      if (lease.expiresAt <= ts) {
        this.leasesByToken.delete(token);
      }
    }
  }

  private evictIfOverCap(ownerKey: string): void {
    const owned: RemotePreviewLease[] = [];
    for (const lease of this.leasesByToken.values()) {
      if (lease.ownerKey === ownerKey) owned.push(lease);
    }
    if (owned.length < MAX_LEASES_PER_OWNER) return;
    owned.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    const removeCount = owned.length - MAX_LEASES_PER_OWNER + 1;
    for (let i = 0; i < removeCount; i += 1) {
      this.leasesByToken.delete(owned[i]!.token);
    }
  }
}
