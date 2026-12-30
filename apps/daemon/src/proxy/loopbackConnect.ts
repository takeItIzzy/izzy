import type { LookupAddress } from 'node:dns';
import http, { type ClientRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import net from 'node:net';

const LOOPBACK_ADDRESSES = [
  { address: '127.0.0.1', family: 4 },
  { address: '::1', family: 6 },
] as const;

const LOOPBACK_ATTEMPT_TIMEOUT_MS = 50;

/**
 * Custom DNS lookup locked strictly to local IPv4/IPv6 loopback addresses so Node's
 * Happy Eyeballs (`autoSelectFamily`) works for both `127.0.0.1` and `[::1]` servers
 * without touching OS DNS, `/etc/hosts`, or external proxies.
 */
export const loopbackLookup: net.LookupFunction = (_hostname, options, callback) => {
  process.nextTick(() => {
    if (options && typeof options === 'object' && options.all) {
      (callback as (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void)(
        null,
        LOOPBACK_ADDRESSES.map((entry) => ({ address: entry.address, family: entry.family })),
      );
      return;
    }
    callback(null, '127.0.0.1', 4);
  });
};

const loopbackKeepAliveAgent = new http.Agent({
  keepAlive: true,
  lookup: loopbackLookup,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: LOOPBACK_ATTEMPT_TIMEOUT_MS,
});

export interface LoopbackHttpRequestOptions {
  readonly port: number;
  readonly method?: string;
  readonly path: string;
  readonly headers?: OutgoingHttpHeaders;
  readonly timeout?: number;
  readonly keepAlive?: boolean;
}

export function requestLoopbackHttp(
  opts: LoopbackHttpRequestOptions,
  onResponse?: (res: IncomingMessage) => void,
): ClientRequest {
  const useKeepAlive = opts.keepAlive !== false;
  return http.request(
    {
      host: 'localhost',
      port: opts.port,
      method: opts.method ?? 'GET',
      path: opts.path,
      headers: opts.headers,
      timeout: opts.timeout,
      agent: useKeepAlive ? loopbackKeepAliveAgent : false,
      ...(useKeepAlive
        ? {}
        : {
            createConnection: () =>
              net.createConnection({
                host: 'localhost',
                port: opts.port,
                lookup: loopbackLookup,
                autoSelectFamily: true,
                autoSelectFamilyAttemptTimeout: LOOPBACK_ATTEMPT_TIMEOUT_MS,
              }),
          }),
    },
    onResponse,
  );
}
