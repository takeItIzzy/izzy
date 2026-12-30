import type { IncomingMessage } from 'node:http';
import { Readable, type Duplex } from 'node:stream';
import zlib from 'node:zlib';
import { injectScriptIntoHtml } from '@izzy/shared';
import { requestLoopbackHttp } from './loopbackConnect';
import {
  buildUpstreamRequestHeaders,
  isHmrWebSocketRequest,
  rewriteDownstreamResponseHeaders,
} from './proxyHeaderPolicy';

const MAX_HTML_INJECT_BYTES = 5 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 30_000;

export interface LoopbackProxyTarget {
  readonly port: number;
  readonly forwardHmrWs: boolean;
  readonly injectScriptUrl?: string;
  readonly stripCookiePrefixes?: readonly string[];
  readonly extraResponseHeaders?: Readonly<Record<string, string>>;
}

export interface LoopbackProxy {
  handleHttp(target: LoopbackProxyTarget, req: Request, url: URL): Promise<Response>;
  handleUpgrade(
    target: LoopbackProxyTarget,
    req: IncomingMessage,
    clientSocket: Duplex,
    head: Buffer,
  ): void;
}

function renderOfflineHtml(port: number, extraHeaders?: Readonly<Record<string, string>>): Response {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本地服务未运行</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;background:#f8fafc;color:#0f172a;padding:24px}.card{max-width:360px;width:100%;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;text-align:center}h1{font-size:16px;margin:0 0 8px}p{font-size:13px;color:#64748b;margin:0}</style></head><body><div class="card"><h1>本地服务未运行</h1><p>无法连接到本机端口 ${port}，请确认开发服务器已启动。</p></div></body></html>`;
  return new Response(html, {
    status: 502,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders ?? {}),
    },
  });
}

function decompressBuffer(buf: Buffer, encoding: string): Buffer {
  const enc = encoding.toLowerCase();
  if (enc === 'gzip') return zlib.gunzipSync(buf);
  if (enc === 'deflate') return zlib.inflateSync(buf);
  if (enc === 'br') return zlib.brotliDecompressSync(buf);
  return buf;
}

function isHttpsReq(req: Request): boolean {
  const fwd = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (fwd === 'https') return true;
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function createLoopbackProxy(): LoopbackProxy {
  return {
    async handleHttp(target: LoopbackProxyTarget, req: Request, url: URL): Promise<Response> {
      const targetPort = target.port;
      if (!targetPort || targetPort < 1024 || targetPort > 65535) {
        return new Response('Bad Proxy Target', {
          status: 502,
          headers: target.extraResponseHeaders,
        });
      }

      const upstreamHeaders = buildUpstreamRequestHeaders(req.headers, targetPort, {
        acceptIdentityForHtml: Boolean(target.injectScriptUrl),
        stripCookiePrefixes: target.stripCookiePrefixes,
      });
      const method = req.method.toUpperCase();
      const hasBody = method !== 'GET' && method !== 'HEAD';
      const bodyBuf = hasBody ? Buffer.from(await req.arrayBuffer()) : undefined;
      if (bodyBuf) {
        upstreamHeaders['content-length'] = String(bodyBuf.length);
      }

      let upstreamRes: IncomingMessage;
      try {
        upstreamRes = await new Promise<IncomingMessage>((resolve, reject) => {
          const proxyReq = requestLoopbackHttp(
            {
              port: targetPort,
              method,
              path: `${url.pathname}${url.search}`,
              headers: upstreamHeaders,
              timeout: UPSTREAM_TIMEOUT_MS,
            },
            resolve,
          );
          proxyReq.on('timeout', () => proxyReq.destroy(new Error('Upstream timeout')));
          proxyReq.on('error', reject);
          if (bodyBuf && bodyBuf.length > 0) {
            proxyReq.write(bodyBuf);
          }
          proxyReq.end();
        });
      } catch {
        return renderOfflineHtml(targetPort, target.extraResponseHeaders);
      }

      const status = upstreamRes.statusCode ?? 502;
      const contentType = String(upstreamRes.headers['content-type'] ?? '').toLowerCase();
      const contentLengthHeader = Number(upstreamRes.headers['content-length'] ?? NaN);
      const isHttps = isHttpsReq(req);

      const shouldAttemptInject =
        Boolean(target.injectScriptUrl) &&
        method !== 'HEAD' &&
        contentType.includes('text/html') &&
        (Number.isNaN(contentLengthHeader) || contentLengthHeader <= MAX_HTML_INJECT_BYTES);

      if (!shouldAttemptInject) {
        const resHeaders = rewriteDownstreamResponseHeaders(upstreamRes.headers, {
          isHtmlModified: false,
          targetPort,
          isHttps,
          extraHeaders: target.extraResponseHeaders,
        });
        if (method === 'HEAD' || status === 204 || status === 304) {
          upstreamRes.resume();
          return new Response(null, { status, headers: resHeaders });
        }
        const stream = Readable.toWeb(upstreamRes) as ReadableStream<Uint8Array>;
        return new Response(stream, { status, headers: resHeaders });
      }

      // Buffer bounded HTML body (<= 5MB); overflow falls back to raw pass-through without injection.
      const chunks: Buffer[] = [];
      let total = 0;
      let overflowed = false;
      for await (const rawChunk of upstreamRes) {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as Uint8Array);
        total += chunk.length;
        chunks.push(chunk);
        if (total > MAX_HTML_INJECT_BYTES) {
          overflowed = true;
          break;
        }
      }

      if (overflowed) {
        const resHeaders = rewriteDownstreamResponseHeaders(upstreamRes.headers, {
          isHtmlModified: false,
          targetPort,
          isHttps,
          extraHeaders: target.extraResponseHeaders,
        });
        const prefix = Buffer.concat(chunks);
        const restStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(prefix));
            upstreamRes.on('data', (c: Buffer) => controller.enqueue(new Uint8Array(c)));
            upstreamRes.on('end', () => controller.close());
            upstreamRes.on('error', (err) => controller.error(err));
          },
          cancel() {
            upstreamRes.destroy();
          },
        });
        return new Response(restStream, { status, headers: resHeaders });
      }

      const rawBuf = Buffer.concat(chunks);
      const encoding = String(upstreamRes.headers['content-encoding'] ?? '');
      let htmlText: string;
      try {
        htmlText = decompressBuffer(rawBuf, encoding).toString('utf8');
      } catch {
        const resHeaders = rewriteDownstreamResponseHeaders(upstreamRes.headers, {
          isHtmlModified: false,
          targetPort,
          isHttps,
          extraHeaders: target.extraResponseHeaders,
        });
        return new Response(new Uint8Array(rawBuf), { status, headers: resHeaders });
      }

      const injected = injectScriptIntoHtml(
        htmlText,
        `<script src="${target.injectScriptUrl!}" defer></script>`,
      );
      const resHeaders = rewriteDownstreamResponseHeaders(upstreamRes.headers, {
        isHtmlModified: true,
        targetPort,
        isHttps,
        extraHeaders: target.extraResponseHeaders,
      });
      return new Response(injected, { status, headers: resHeaders });
    },

    handleUpgrade(
      target: LoopbackProxyTarget,
      req: IncomingMessage,
      clientSocket: Duplex,
      head: Buffer,
    ): void {
      const targetPort = target.port;
      if (!targetPort || targetPort < 1024 || targetPort > 65535) {
        clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      const reqUrl = req.url ?? '/';
      if (!target.forwardHmrWs && isHmrWebSocketRequest(reqUrl, req.headers['sec-websocket-protocol'])) {
        clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        clientSocket.destroy();
        return;
      }

      const upstreamHeaders = buildUpstreamRequestHeaders(req.headers, targetPort, {
        keepUpgrade: true,
        stripCookiePrefixes: target.stripCookiePrefixes,
      });

      const upstreamReq = requestLoopbackHttp({
        port: targetPort,
        method: req.method ?? 'GET',
        path: reqUrl,
        headers: upstreamHeaders,
        keepAlive: false,
      });

      upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
        const lines = [
          `HTTP/1.1 ${upstreamRes.statusCode ?? 101} ${upstreamRes.statusMessage ?? 'Switching Protocols'}`,
        ];
        for (const [k, v] of Object.entries(upstreamRes.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) {
            for (const item of v) lines.push(`${k}: ${item}`);
          } else {
            lines.push(`${k}: ${v}`);
          }
        }
        clientSocket.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (upstreamHead.length > 0) clientSocket.write(upstreamHead);
        if (head.length > 0) upstreamSocket.write(head);

        upstreamSocket.on('error', () => clientSocket.destroy());
        clientSocket.on('error', () => upstreamSocket.destroy());
        upstreamSocket.pipe(clientSocket);
        clientSocket.pipe(upstreamSocket);
      });

      upstreamReq.on('response', (res) => {
        clientSocket.write(
          `HTTP/1.1 ${res.statusCode ?? 502} ${res.statusMessage ?? 'Bad Gateway'}\r\n\r\n`,
        );
        res.resume();
        clientSocket.destroy();
      });

      upstreamReq.on('error', () => {
        if (!clientSocket.destroyed) {
          clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
          clientSocket.destroy();
        }
      });

      clientSocket.on('close', () => upstreamReq.destroy());
      upstreamReq.end();
    },
  };
}
