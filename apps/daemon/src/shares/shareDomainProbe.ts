import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isLoopbackShareBaseDomain,
  type ShareDomainConfig,
  type ShareDomainProbeReason,
  type VerifyShareDomainResponse,
} from '@izzy/shared';

const PROBE_PATH = '/__izzy_share__/probe';
const DEFAULT_PROBE_TTL_MS = 15_000;
const DEFAULT_FETCH_TIMEOUT_MS = 4_500;

interface ActiveProbeEntry {
  readonly nonce: string;
  readonly expiresAt: number;
}

function normalizeHostNoPort(rawHost: string | undefined): string {
  if (!rawHost) return '';
  const first = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  return first.replace(/:\d+$/, '');
}

function readEffectiveHost(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-host'];
  return normalizeHostNoPort(Array.isArray(fwd) ? fwd[0] : fwd || req.headers.host);
}

export class ShareDomainProbeRegistry {
  private readonly entries = new Map<string, ActiveProbeEntry>();

  register(
    expectedHost: string,
    ttlMs = DEFAULT_PROBE_TTL_MS,
  ): { readonly nonce: string; dispose(): void } {
    const key = normalizeHostNoPort(expectedHost);
    const nonce = crypto.randomBytes(16).toString('hex');
    const now = Date.now();
    for (const [k, v] of this.entries) {
      if (v.expiresAt <= now) this.entries.delete(k);
    }
    this.entries.set(key, { nonce, expiresAt: now + ttlMs });
    return {
      nonce,
      dispose: () => {
        const cur = this.entries.get(key);
        if (cur?.nonce === nonce) {
          this.entries.delete(key);
        }
      },
    };
  }

  tryHandle(rawHost: string | undefined, req: IncomingMessage, res: ServerResponse): boolean {
    if (this.entries.size === 0) return false;
    if ((req.method ?? 'GET').toUpperCase() !== 'GET') return false;
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== PROBE_PATH) return false;

    const host = normalizeHostNoPort(rawHost) || readEffectiveHost(req);
    const entry = this.entries.get(host);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) this.entries.delete(host);
      return false;
    }

    const body = JSON.stringify({ ok: true, nonce: entry.nonce });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': String(Buffer.byteLength(body)),
    });
    res.end(body);
    return true;
  }
}

function classifyFetchError(err: unknown): {
  readonly reason: ShareDomainProbeReason;
  readonly detail: string;
} {
  const errObj = err as {
    name?: string;
    message?: string;
    code?: string;
    cause?: { code?: string; message?: string };
  } | null;
  const name = errObj?.name ?? '';
  const code = String(errObj?.cause?.code ?? errObj?.code ?? '').toUpperCase();
  const detail = String(errObj?.cause?.message ?? errObj?.message ?? err).slice(0, 240);

  if (name === 'TimeoutError' || name === 'AbortError' || code === 'ETIMEDOUT') {
    return { reason: 'timeout', detail };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'NXDOMAIN') {
    return { reason: 'dns_not_found', detail };
  }
  if (
    code.startsWith('ERR_TLS_') ||
    code.startsWith('ERR_SSL_') ||
    code.startsWith('CERT_') ||
    code.startsWith('UNABLE_TO_VERIFY_') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'HOSTNAME_MISMATCH' ||
    /certificate|ssl|tls/i.test(detail)
  ) {
    return { reason: 'tls_error', detail };
  }
  return { reason: 'network_error', detail };
}

export async function verifyShareDomain(
  config: ShareDomainConfig,
  registry: ShareDomainProbeRegistry,
  opts?: {
    readonly protocol?: 'http' | 'https';
    readonly port?: number;
    readonly getDaemonPort?: () => number;
    readonly timeoutMs?: number;
    readonly fetchImpl?: typeof fetch;
  },
): Promise<VerifyShareDomainResponse> {
  const probeToken = `p${crypto.randomBytes(6).toString('hex')}`;
  const probeHost = `${config.hostPrefix}${probeToken}.${config.baseDomain}`.toLowerCase();
  const isLoopback = isLoopbackShareBaseDomain(config.baseDomain);
  const protocol = opts?.protocol ?? (isLoopback ? 'http' : 'https');
  const effectivePort = opts?.port ?? (isLoopback ? opts?.getDaemonPort?.() : undefined);
  const portSuffix = effectivePort ? `:${effectivePort}` : '';
  const url = `${protocol}://${probeHost}${portSuffix}${PROBE_PATH}`;
  const fetchFn = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  const registration = registry.register(probeHost, Math.max(DEFAULT_PROBE_TTL_MS, timeoutMs + 2000));
  const startedAt = Date.now();
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (res.status !== 200) {
      return {
        ok: false,
        probeHost,
        latencyMs,
        reason: 'wrong_target',
        httpStatus: res.status,
      };
    }
    const payload = (await res.json().catch(() => null)) as { ok?: boolean; nonce?: string } | null;
    if (!payload || payload.ok !== true || payload.nonce !== registration.nonce) {
      return {
        ok: false,
        probeHost,
        latencyMs,
        reason: 'wrong_target',
        httpStatus: res.status,
        detail: 'Probe nonce mismatch',
      };
    }
    return { ok: true, probeHost, latencyMs };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const classified = classifyFetchError(err);
    return {
      ok: false,
      probeHost,
      latencyMs,
      reason: classified.reason,
      detail: classified.detail,
    };
  } finally {
    registration.dispose();
  }
}
