import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { StoredShareRow } from '../../db/repos/shareRepo';
import { createLoopbackProxy } from '../../proxy/loopbackProxy';
import type { LocalServerShareProxy } from '../shareGateway';

const SHARE_STRIP_COOKIES = ['__izzy_share_auth=', 'izzy_device='] as const;

export function createLocalServerProxy(runtimeScriptUrl: string): LocalServerShareProxy {
  const proxy = createLoopbackProxy();
  return {
    handleHttp(share: StoredShareRow, req: Request, url: URL): Promise<Response> {
      return proxy.handleHttp(
        {
          port: share.localPort ?? 0,
          forwardHmrWs: share.forwardHmrWs,
          injectScriptUrl: runtimeScriptUrl,
          stripCookiePrefixes: SHARE_STRIP_COOKIES,
        },
        req,
        url,
      );
    },
    handleUpgrade(
      share: StoredShareRow,
      req: IncomingMessage,
      clientSocket: Duplex,
      head: Buffer,
    ): void {
      proxy.handleUpgrade(
        {
          port: share.localPort ?? 0,
          forwardHmrWs: share.forwardHmrWs,
          stripCookiePrefixes: SHARE_STRIP_COOKIES,
        },
        req,
        clientSocket,
        head,
      );
    },
  };
}
