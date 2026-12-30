import crypto from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import {
  DesktopBrowserRpcRequestSchema,
  DesktopHtmlThumbnailRequestSchema,
  DesktopNotifyRequestSchema,
  type DesktopBrowserErrorCode,
  type DesktopBrowserRpcResponse,
  type DesktopHtmlThumbnailData,
  type DesktopHtmlThumbnailRequest,
  type DesktopNotifyRequest,
  type DesktopPresenceSnapshot,
} from '@izzy/shared';
import { webContents, type WebContents } from 'electron';
import { executeAct, executeEvaluate, executeInspect, executeScreenshot } from './browserActions';
import type { BrowserRegistry } from './browserRegistry';
import type { CdpSessionPool } from './cdpSession';

export interface DesktopBrowserBridgeInfo {
  readonly url: string;
  readonly token: string;
}

function tokenEquals(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Loopback-only, Bearer-authenticated RPC bridge allowing the Izzy daemon to control
 * workspace-scoped guest webContents without exposing a global Chrome debugging port.
 */
export class DesktopBrowserBridge {
  private readonly token = crypto.randomBytes(32).toString('hex');
  private server: HttpServer | null = null;
  private boundUrl: string | null = null;

  constructor(
    private readonly registry: BrowserRegistry,
    private readonly cdpPool: CdpSessionPool,
    private readonly desktopHost?: {
      readonly getPresence: () => DesktopPresenceSnapshot;
      readonly showNotification: (
        req: DesktopNotifyRequest,
      ) => Promise<{ readonly shown: boolean }> | { readonly shown: boolean };
      readonly renderHtmlThumbnail?: (
        req: DesktopHtmlThumbnailRequest,
      ) => Promise<DesktopHtmlThumbnailData>;
    },
  ) {}

  getInfo(): DesktopBrowserBridgeInfo {
    if (!this.boundUrl) {
      throw new Error('DesktopBrowserBridge is not started yet');
    }
    return { url: this.boundUrl, token: this.token };
  }

  async start(): Promise<DesktopBrowserBridgeInfo> {
    if (this.boundUrl) return this.getInfo();

    this.server = createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = this.server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('DesktopBrowserBridge failed to bind loopback TCP port');
    }
    this.boundUrl = `http://127.0.0.1:${addr.port}/browser/rpc`;
    return this.getInfo();
  }

  async close(): Promise<void> {
    this.boundUrl = null;
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  private resolveGuestOrThrow(workspaceId: string): WebContents {
    const wcId = this.registry.getWebContentsId(workspaceId);
    if (wcId === null) {
      throw Object.assign(new Error(`Workspace browser is not mounted: ${workspaceId}`), {
        bridgeCode: 'NOT_MOUNTED' as DesktopBrowserErrorCode,
      });
    }
    const wc = webContents.fromId(wcId);
    if (!wc || wc.isDestroyed()) {
      this.registry.unregisterByWebContentsId(wcId);
      throw Object.assign(new Error(`Workspace browser webContents destroyed: ${workspaceId}`), {
        bridgeCode: 'NOT_MOUNTED' as DesktopBrowserErrorCode,
      });
    }
    return wc;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const isBrowserRpc = req.url === '/browser/rpc' && req.method === 'POST';
    const isDesktopPresence = req.url === '/desktop/presence' && req.method === 'GET';
    const isDesktopNotify = req.url === '/desktop/notify' && req.method === 'POST';
    const isDesktopHtmlThumb = req.url === '/desktop/render-html-thumbnail' && req.method === 'POST';
    if (!isBrowserRpc && !isDesktopPresence && !isDesktopNotify && !isDesktopHtmlThumb) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'VALIDATION_ERROR', message: 'Not found' }));
      return;
    }

    const auth = req.headers.authorization ?? '';
    const presented = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!presented || !tokenEquals(this.token, presented)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'UNAVAILABLE', message: 'Unauthorized' }));
      return;
    }

    if (isDesktopPresence) {
      if (!this.desktopHost) {
        this.sendJson(res, 503, {
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Desktop host presence unavailable',
        });
        return;
      }
      this.sendJson(res, 200, { ok: true, data: this.desktopHost.getPresence() });
      return;
    }

    if (isDesktopNotify) {
      if (!this.desktopHost) {
        this.sendJson(res, 503, {
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Desktop host notifications unavailable',
        });
        return;
      }
      const bodyText = await this.readBody(req);
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(bodyText);
      } catch {
        this.sendJson(res, 400, { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid JSON' });
        return;
      }
      const parsed = DesktopNotifyRequestSchema.safeParse(parsedJson);
      if (!parsed.success) {
        this.sendJson(res, 400, {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        });
        return;
      }
      const data = await this.desktopHost.showNotification(parsed.data);
      this.sendJson(res, 200, { ok: true, data });
      return;
    }

    if (isDesktopHtmlThumb) {
      if (!this.desktopHost?.renderHtmlThumbnail) {
        this.sendJson(res, 503, {
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Desktop HTML thumbnail renderer unavailable',
        });
        return;
      }
      const bodyText = await this.readBody(req);
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(bodyText);
      } catch {
        this.sendJson(res, 400, { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid JSON' });
        return;
      }
      const parsed = DesktopHtmlThumbnailRequestSchema.safeParse(parsedJson);
      if (!parsed.success) {
        this.sendJson(res, 400, {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        });
        return;
      }
      try {
        const data = await this.desktopHost.renderHtmlThumbnail(parsed.data);
        this.sendJson(res, 200, { ok: true, data });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.sendJson(res, 500, { ok: false, code: 'CDP_ERROR', message });
      }
      return;
    }

    const bodyText = await this.readBody(req);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(bodyText);
    } catch {
      this.sendJson(res, 400, { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid JSON' });
      return;
    }

    const parsed = DesktopBrowserRpcRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.sendJson(res, 400, {
        ok: false,
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
      return;
    }

    const rpc = parsed.data;
    try {
      if (rpc.op === 'check_mounted') {
        const wcId =
          rpc.waitMs && rpc.waitMs > 0
            ? await this.registry.waitForMount(rpc.workspaceId, rpc.waitMs)
            : this.registry.getWebContentsId(rpc.workspaceId);
        const wc = wcId !== null ? webContents.fromId(wcId) : undefined;
        const alive = Boolean(wc && !wc.isDestroyed());
        this.sendJson(res, 200, {
          ok: true,
          data: alive
            ? { mounted: true, webContentsId: wcId!, url: wc!.getURL() || 'about:blank' }
            : { mounted: false },
        });
        return;
      }

      if (rpc.op === 'clear_partition') {
        const cleared = await this.registry.clearWorkspacePartition(rpc.workspaceId);
        this.sendJson(res, 200, { ok: true, data: { cleared } });
        return;
      }

      const wc = this.resolveGuestOrThrow(rpc.workspaceId);
      const cdp = this.cdpPool.getOrCreate(wc);

      if (rpc.op === 'inspect') {
        const data = await executeInspect(wc, cdp, rpc);
        this.sendJson(res, 200, { ok: true, data });
        return;
      }
      if (rpc.op === 'screenshot') {
        const data = await executeScreenshot(wc, cdp, rpc);
        this.sendJson(res, 200, { ok: true, data });
        return;
      }
      if (rpc.op === 'act') {
        const data = await executeAct(wc, cdp, rpc);
        this.sendJson(res, 200, { ok: true, data });
        return;
      }
      if (rpc.op === 'evaluate') {
        const data = await executeEvaluate(wc, cdp, rpc);
        this.sendJson(res, 200, { ok: true, data });
        return;
      }
    } catch (err) {
      const code =
        (err as { bridgeCode?: DesktopBrowserErrorCode }).bridgeCode ??
        (err instanceof Error && err.message.includes('timed out') ? 'TIMEOUT' : 'CDP_ERROR');
      const message = err instanceof Error ? err.message : String(err);
      this.sendJson(res, code === 'NOT_MOUNTED' ? 404 : 500, { ok: false, code, message });
    }
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private sendJson(res: ServerResponse, status: number, body: DesktopBrowserRpcResponse): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
}
