import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  SHARE_SNAPSHOT_HELPER_SCRIPT,
  WEB_ANNOTATOR_RUNTIME_SCRIPT,
} from '@izzy/shared';
import type { LoopbackProxy } from './loopbackProxy';
import type { RemotePreviewService } from './remotePreviewService';

const ANNOTATOR_HASH = crypto
  .createHash('sha256')
  .update(WEB_ANNOTATOR_RUNTIME_SCRIPT)
  .digest('hex')
  .slice(0, 12);
const SNAPSHOT_HASH = crypto
  .createHash('sha256')
  .update(SHARE_SNAPSHOT_HELPER_SCRIPT)
  .digest('hex')
  .slice(0, 12);

export const REMOTE_DEV_ANNOTATOR_SCRIPT_URL = `/__izzy_dev__/annotator.js?v=${ANNOTATOR_HASH}`;
export const REMOTE_DEV_SNAPSHOT_HELPER_URL = `/__izzy_dev__/snapshot-helper.js?v=${SNAPSHOT_HASH}`;

const PRIVACY_HEADERS: Readonly<Record<string, string>> = {
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};

const STRIP_COOKIES = ['izzy_device=', '__izzy_share_auth='] as const;

export class RemotePreviewGateway {
  constructor(
    private readonly remotePreviewService: RemotePreviewService,
    private readonly loopbackProxy: LoopbackProxy,
  ) {}

  async handleHttp(token: string, req: Request, url: URL): Promise<Response> {
    const lease = this.remotePreviewService.resolveActiveLeaseByToken(token);
    if (!lease) {
      return new Response('Not Found', {
        status: 404,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          ...PRIVACY_HEADERS,
        },
      });
    }

    if (url.pathname === '/__izzy_dev__/annotator.js') {
      return new Response(WEB_ANNOTATOR_RUNTIME_SCRIPT, {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': url.searchParams.has('v')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          ...PRIVACY_HEADERS,
        },
      });
    }

    if (url.pathname === '/__izzy_dev__/snapshot-helper.js') {
      return new Response(SHARE_SNAPSHOT_HELPER_SCRIPT, {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': url.searchParams.has('v')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          ...PRIVACY_HEADERS,
        },
      });
    }

    return this.loopbackProxy.handleHttp(
      {
        port: lease.port,
        forwardHmrWs: true,
        injectScriptUrl: REMOTE_DEV_ANNOTATOR_SCRIPT_URL,
        stripCookiePrefixes: STRIP_COOKIES,
        extraResponseHeaders: PRIVACY_HEADERS,
      },
      req,
      url,
    );
  }

  handleUpgrade(token: string, req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const lease = this.remotePreviewService.resolveActiveLeaseByToken(token);
    if (!lease) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    this.loopbackProxy.handleUpgrade(
      {
        port: lease.port,
        forwardHmrWs: true,
        stripCookiePrefixes: STRIP_COOKIES,
      },
      req,
      socket,
      head,
    );
  }
}
