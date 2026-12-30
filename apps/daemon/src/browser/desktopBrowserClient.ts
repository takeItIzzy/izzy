import {
  DesktopBrowserRpcResponseSchema,
  type DesktopBrowserErrorCode,
  type DesktopBrowserRpcRequest,
} from '@izzy/shared';

export class DesktopBrowserRpcError extends Error {
  constructor(
    readonly code: DesktopBrowserErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DesktopBrowserRpcError';
  }
}

export interface DesktopBrowserClient {
  readonly isAvailable: boolean;
  call<T = unknown>(req: DesktopBrowserRpcRequest, timeoutMs?: number): Promise<T>;
}

const DEFAULT_RPC_TIMEOUT_MS = 35_000;

export class UnavailableDesktopBrowserClient implements DesktopBrowserClient {
  readonly isAvailable = false;

  async call<T = unknown>(_req: DesktopBrowserRpcRequest): Promise<T> {
    throw new DesktopBrowserRpcError(
      'UNAVAILABLE',
      'Built-in browser automation requires the Izzy desktop app (Electron shell). It is unavailable in standalone daemon/web mode.',
    );
  }
}

export class HttpDesktopBrowserClient implements DesktopBrowserClient {
  readonly isAvailable = true;

  constructor(
    private readonly endpointUrl: string,
    private readonly bearerToken: string,
  ) {}

  async call<T = unknown>(
    req: DesktopBrowserRpcRequest,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.bearerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(req),
        signal: controller.signal,
      });

      const json = await res.json();
      const parsed = DesktopBrowserRpcResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new DesktopBrowserRpcError(
          'CDP_ERROR',
          `Invalid desktop browser bridge response (HTTP ${res.status})`,
        );
      }
      if (!parsed.data.ok) {
        throw new DesktopBrowserRpcError(parsed.data.code, parsed.data.message);
      }
      return parsed.data.data as T;
    } catch (err) {
      if (err instanceof DesktopBrowserRpcError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new DesktopBrowserRpcError(
          'TIMEOUT',
          `Desktop browser bridge timed out after ${timeoutMs}ms`,
        );
      }
      throw new DesktopBrowserRpcError(
        'UNAVAILABLE',
        `Failed to reach desktop browser bridge: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
