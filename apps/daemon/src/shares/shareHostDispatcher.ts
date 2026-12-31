import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { Readable } from 'node:stream';
import { resolveRemoteDevHostPrefix, type ShareDomainConfig } from '@izzy/shared';
import type { RemotePreviewGateway } from '../proxy/remotePreviewGateway';
import type { ShareDomainProbeRegistry } from './shareDomainProbe';
import type { ShareGateway } from './shareGateway';

export type ShareHostMatch =
  | { readonly kind: 'main' }
  | { readonly kind: 'share'; readonly token: string }
  | { readonly kind: 'remote_dev'; readonly token: string }
  | { readonly kind: 'unknown_subdomain' };

export function parseHostForShare(
  rawHost: string | undefined,
  domainConfig: ShareDomainConfig | null,
): ShareHostMatch {
  if (!domainConfig || !rawHost) return { kind: 'main' };
  const firstHost = rawHost.split(',')[0]?.trim().toLowerCase() ?? '';
  const hostNoPort = firstHost.replace(/:\d+$/, '');
  const base = domainConfig.baseDomain.toLowerCase();
  if (!hostNoPort || hostNoPort === base) {
    return { kind: 'main' };
  }
  const suffix = `.${base}`;
  if (!hostNoPort.endsWith(suffix)) {
    return { kind: 'main' };
  }
  const label = hostNoPort.slice(0, hostNoPort.length - suffix.length);
  if (!label || label.includes('.')) {
    return { kind: 'unknown_subdomain' };
  }
  const prefix = domainConfig.hostPrefix.toLowerCase();
  if (prefix && label.startsWith(prefix)) {
    const token = label.slice(prefix.length);
    if (/^[a-z0-9]{8,32}$/.test(token)) {
      return { kind: 'share', token };
    }
    return { kind: 'unknown_subdomain' };
  }
  const remotePrefix = resolveRemoteDevHostPrefix(prefix);
  if (label.startsWith(remotePrefix)) {
    const token = label.slice(remotePrefix.length);
    if (/^[a-z0-9]{16,32}$/.test(token)) {
      return { kind: 'remote_dev', token };
    }
    return { kind: 'unknown_subdomain' };
  }
  if (!prefix && /^[a-z0-9]{8,32}$/.test(label)) {
    return { kind: 'share', token: label };
  }
  return { kind: 'unknown_subdomain' };
}

function readEffectiveHost(req: IncomingMessage): string | undefined {
  const fwd = req.headers['x-forwarded-host'];
  return (Array.isArray(fwd) ? fwd[0] : fwd) ?? req.headers.host;
}

function buildWebRequestFromNode(req: IncomingMessage, host: string): Request {
  const protoHeader = req.headers['x-forwarded-proto'];
  const protoRaw = Array.isArray(protoHeader) ? protoHeader[0] : protoHeader;
  const proto = protoRaw?.split(',')[0]?.trim().toLowerCase() === 'https' ? 'https' : 'http';
  const url = `${proto}://${host}${req.url ?? '/'}`;
  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      for (const item of val) headers.append(key, item);
    } else {
      headers.set(key, val);
    }
  }
  const method = (req.method ?? 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' } : {}),
  };
  return new Request(url, init);
}

async function writeWebResponseToNode(webRes: Response, res: ServerResponse): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') {
      const existing = headers[key];
      headers[key] = Array.isArray(existing)
        ? [...existing, value]
        : existing
          ? [existing, value]
          : [value];
    } else {
      headers[key] = value;
    }
  });
  res.writeHead(webRes.status, headers);
  if (!webRes.body) {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(webRes.body as unknown as import('node:stream/web').ReadableStream);
  await new Promise<void>((resolve) => {
    nodeStream.on('end', resolve);
    nodeStream.on('error', () => {
      if (!res.destroyed) res.destroy();
      resolve();
    });
    res.on('close', resolve);
    nodeStream.pipe(res);
  });
}

export function createShareNodeRequestListener(opts: {
  readonly mainListener: (req: IncomingMessage, res: ServerResponse) => void;
  readonly getDomainConfig: () => ShareDomainConfig | null;
  readonly shareGateway: ShareGateway;
  readonly remotePreviewGateway?: RemotePreviewGateway;
  readonly probeRegistry?: ShareDomainProbeRegistry;
}) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const rawHost = readEffectiveHost(req);
    if (opts.probeRegistry?.tryHandle(rawHost, req, res)) {
      return;
    }
    const match = parseHostForShare(rawHost, opts.getDomainConfig());
    if (match.kind === 'main') {
      opts.mainListener(req, res);
      return;
    }
    if (match.kind === 'unknown_subdomain') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const host = (rawHost?.split(',')[0]?.trim() || 'localhost').toLowerCase();
    const webReq = buildWebRequestFromNode(req, host);
    const url = new URL(webReq.url);
    const handler =
      match.kind === 'remote_dev'
        ? opts.remotePreviewGateway
          ? opts.remotePreviewGateway.handleHttp(match.token, webReq, url)
          : Promise.resolve(new Response('Not Found', { status: 404 }))
        : opts.shareGateway.handleHttp(match.token, webReq, url, {
            remoteAddress: req.socket?.remoteAddress,
          });
    void handler
      .then((webRes) => writeWebResponseToNode(webRes, res))
      .catch((err) => {
        console.error('[share-gateway] unhandled error:', err);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        }
        res.end('Internal Server Error');
      });
  };
}

export function createShareUpgradeGuard(opts: {
  readonly getDomainConfig: () => ShareDomainConfig | null;
  readonly shareGateway: ShareGateway;
  readonly remotePreviewGateway?: RemotePreviewGateway;
}) {
  return (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const match = parseHostForShare(readEffectiveHost(req), opts.getDomainConfig());
    if (match.kind === 'main') return false;
    if (match.kind === 'unknown_subdomain') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return true;
    }
    if (match.kind === 'remote_dev') {
      if (!opts.remotePreviewGateway) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return true;
      }
      opts.remotePreviewGateway.handleUpgrade(match.token, req, socket, head);
      return true;
    }
    opts.shareGateway.handleUpgrade(match.token, req, socket, head);
    return true;
  };
}
