import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { TailscaleServeStatus } from '@izzy/shared';
import type { TailscaleOriginDetector } from './authTypes';

const execFileAsync = promisify(execFile);
const CACHE_TTL_MS = 30_000;
const EXEC_TIMEOUT_MS = 2_000;
const MACOS_TAILSCALE_BIN = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

interface TailscaleStatusJson {
  Self?: {
    DNSName?: string;
  };
}

interface TailscaleServeConfigJson {
  Web?: Record<
    string,
    {
      Handlers?: Record<string, { Proxy?: string }>;
    }
  >;
}

function resolveTailscaleBin(): string {
  if (fs.existsSync(MACOS_TAILSCALE_BIN)) {
    return MACOS_TAILSCALE_BIN;
  }
  return 'tailscale';
}

function parseDnsOrigin(stdout: string): string | null {
  const parsed = JSON.parse(stdout) as TailscaleStatusJson;
  const rawDns = parsed.Self?.DNSName?.trim().replace(/\.+$/, '') ?? '';
  if (rawDns && /^[a-z0-9.-]+$/i.test(rawDns) && rawDns.includes('.')) {
    return `https://${rawDns}`;
  }
  return null;
}

function inspectServeJson(
  stdout: string,
  port: number,
): { readonly matchesPort: boolean; readonly hasOtherServeConfig: boolean } {
  let matchesPort = false;
  let hasAnyHandler = false;
  const targetPattern = new RegExp(`^https?://(127\\.0\\.0\\.1|localhost|\\[::1\\]):${port}(/|$)`, 'i');

  try {
    const parsed = JSON.parse(stdout) as TailscaleServeConfigJson;
    const web = parsed.Web;
    if (web && typeof web === 'object') {
      for (const entry of Object.values(web)) {
        const handlers = entry?.Handlers;
        if (!handlers || typeof handlers !== 'object') continue;
        for (const handler of Object.values(handlers)) {
          const proxy = handler?.Proxy?.trim();
          if (!proxy) continue;
          hasAnyHandler = true;
          if (targetPattern.test(proxy)) {
            matchesPort = true;
          }
        }
      }
    }
  } catch {
    return { matchesPort: false, hasOtherServeConfig: false };
  }

  return {
    matchesPort,
    hasOtherServeConfig: hasAnyHandler && !matchesPort,
  };
}

export class CliTailscaleOriginDetector implements TailscaleOriginDetector {
  private cached: {
    readonly origin: string | null;
    readonly status: TailscaleServeStatus;
    readonly hasOtherServeConfig: boolean;
    readonly port: number | null;
    readonly expiresAt: number;
  } | null = null;

  constructor(private readonly now: () => number = () => Date.now()) {}

  async detectHttpsOrigin(): Promise<string | null> {
    const info = await this.inspectServeDetailed(0);
    return info.origin;
  }

  async inspectServe(
    port: number,
  ): Promise<{ readonly origin: string | null; readonly status: TailscaleServeStatus }> {
    const info = await this.inspectServeDetailed(port);
    return { origin: info.origin, status: info.status };
  }

  async ensureAutoServe(port: number): Promise<string | null> {
    if (port <= 0) return null;
    const info = await this.inspectServeDetailed(port);
    if (info.status === 'serving' && info.origin) {
      return info.origin;
    }
    if (info.status === 'installed' && !info.hasOtherServeConfig) {
      try {
        return await this.enableServe(port);
      } catch {
        return null;
      }
    }
    return null;
  }

  async enableServe(port: number): Promise<string> {
    if (port <= 0) {
      throw new Error('服务端口尚未就绪');
    }
    const bin = resolveTailscaleBin();
    await execFileAsync(bin, ['serve', '--bg', `http://127.0.0.1:${port}`], {
      timeout: 10_000,
    });
    this.cached = null;
    const info = await this.inspectServeDetailed(port);
    if (!info.origin) {
      throw new Error('Tailscale 未返回有效 HTTPS 域名');
    }
    return info.origin;
  }

  private async inspectServeDetailed(port: number): Promise<{
    readonly origin: string | null;
    readonly status: TailscaleServeStatus;
    readonly hasOtherServeConfig: boolean;
  }> {
    const ts = this.now();
    if (this.cached && ts < this.cached.expiresAt && this.cached.port === port) {
      return {
        origin: this.cached.origin,
        status: this.cached.status,
        hasOtherServeConfig: this.cached.hasOtherServeConfig,
      };
    }

    const bin = resolveTailscaleBin();
    let origin: string | null = null;
    let status: TailscaleServeStatus = 'unavailable';
    let hasOtherServeConfig = false;

    try {
      const { stdout } = await execFileAsync(bin, ['status', '--json'], {
        timeout: EXEC_TIMEOUT_MS,
      });
      origin = parseDnsOrigin(stdout);
      if (origin) {
        status = 'installed';
      }
    } catch {
      origin = null;
      status = 'unavailable';
    }

    if (origin && port > 0) {
      try {
        const { stdout } = await execFileAsync(bin, ['serve', 'status', '--json'], {
          timeout: EXEC_TIMEOUT_MS,
        });
        const inspected = inspectServeJson(stdout, port);
        hasOtherServeConfig = inspected.hasOtherServeConfig;
        if (inspected.matchesPort) {
          status = 'serving';
        }
      } catch {
        // Tailscale installed but serve not configured yet
      }
    }

    this.cached = { origin, status, hasOtherServeConfig, port, expiresAt: ts + CACHE_TTL_MS };
    return { origin, status, hasOtherServeConfig };
  }
}
