import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import path from 'node:path';
import type {
  DesktopHtmlThumbnailData,
  DesktopHtmlThumbnailRequest,
  HtmlThumbnailTheme,
} from '@izzy/shared';
import type { BrowserWindow, Session } from 'electron';

const IDLE_DISPOSE_MS = 30_000;
const LOAD_TIMEOUT_MS = 8_000;
const SETTLE_TIMEOUT_MS = 1_000;
const PARTITION_NAME = 'izzy-html-thumb';
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 1600;
const DEFAULT_QUALITY = 86;

const SETTLE_SCRIPT = `
  Promise.race([
    Promise.resolve(document.fonts && document.fonts.ready).catch(() => {}),
    new Promise((r) => setTimeout(r, 300)),
  ]).then(() =>
    Promise.race([
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      new Promise((r) => setTimeout(r, 250)),
    ])
  );
`;

const BUNDLE_MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

interface ActiveRenderJob {
  readonly token: string;
  readonly html: Buffer;
  readonly bundleRoot?: string;
  readonly entryRel?: string;
}

/**
 * Decodes and validates a relative bundle path, rejecting traversal, backslashes, NUL bytes, and empty segments.
 */
export function decodeBundleRelativePath(rawSubpath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSubpath);
  } catch {
    return null;
  }
  const normalized = decoded.replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.includes('\\')) {
    return null;
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null;
  }
  return segments.join('/');
}

/**
 * Validates that an HTML snapshot path is a non-empty absolute filesystem path.
 */
export function validateHtmlSnapshotPath(filePath: string): string {
  const trimmed = filePath.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    throw new Error('HTML snapshot path must be a non-empty absolute path');
  }
  return trimmed;
}

/**
 * Resolves the background color matching `--popover` in `apps/web/src/styles/tokens.css`.
 */
export function resolveHtmlThumbnailBackgroundColor(theme: HtmlThumbnailTheme): string {
  return theme === 'dark' ? '#262638' : '#ffffff';
}

/**
 * Allows only the renderer's loopback job URL, inline/blob data, `about:blank`, and `https:` resources.
 */
export function isAllowedThumbnailRequestUrl(rawUrl: string, allowedOrigin: string): boolean {
  if (rawUrl === 'about:blank') return true;
  if (allowedOrigin && rawUrl.startsWith(`${allowedOrigin}/`)) return true;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Renders HTML artifact snapshots inside a single serialized, lazy hidden BrowserWindow.
 */
export class DesktopHtmlThumbnailRenderer {
  private server: HttpServer | null = null;
  private serverOrigin = '';
  private activeJob: ActiveRenderJob | null = null;
  private win: BrowserWindow | null = null;
  private configuredSession: Session | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  render(req: DesktopHtmlThumbnailRequest): Promise<DesktopHtmlThumbnailData> {
    if (this.disposed) {
      return Promise.reject(new Error('DesktopHtmlThumbnailRenderer is disposed'));
    }
    const run = this.queue.then(() => this.renderSerial(req));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.clearIdleTimer();
    this.activeJob = null;
    this.destroyWindow();
    const srv = this.server;
    this.server = null;
    this.serverOrigin = '';
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleDispose(): void {
    this.clearIdleTimer();
    if (this.disposed) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.destroyWindow();
    }, IDLE_DISPOSE_MS);
  }

  private destroyWindow(): void {
    const win = this.win;
    this.win = null;
    if (!win || win.isDestroyed()) return;
    try {
      if (win.webContents.debugger.isAttached()) {
        win.webContents.debugger.detach();
      }
    } catch {
      // Ignore detach errors during teardown.
    }
    win.destroy();
  }

  private async ensureServer(): Promise<string> {
    if (this.server && this.serverOrigin) return this.serverOrigin;
    const srv = createServer((req, res) => this.handleServerRequest(req, res));
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = srv.address();
    if (!addr || typeof addr === 'string') {
      srv.close();
      throw new Error('Failed to bind HTML thumbnail loopback server');
    }
    this.server = srv;
    this.serverOrigin = `http://127.0.0.1:${addr.port}`;
    return this.serverOrigin;
  }

  private handleServerRequest(req: IncomingMessage, res: ServerResponse): void {
    void this.handleServerRequestAsync(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal error');
      }
    });
  }

  private async handleServerRequestAsync(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const job = this.activeJob;
    const pathname = (req.url ?? '').split('?', 1)[0] ?? '';
    if (req.method !== 'GET' || !job) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    if (job.bundleRoot && job.entryRel) {
      const prefix = `/${job.token}/`;
      if (!pathname.startsWith(prefix)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const relPath = decodeBundleRelativePath(pathname.slice(prefix.length));
      if (!relPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      if (relPath === job.entryRel) {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': 'sandbox allow-scripts;',
          'Cache-Control': 'no-store',
          'Content-Length': String(job.html.length),
        });
        res.end(job.html);
        return;
      }
      let realTarget: string;
      try {
        realTarget = await fs.realpath(path.resolve(job.bundleRoot, relPath));
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      if (realTarget !== job.bundleRoot && !realTarget.startsWith(`${job.bundleRoot}${path.sep}`)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      const stat = await fs.stat(realTarget).catch(() => null);
      if (!stat?.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(realTarget).toLowerCase();
      const body = await fs.readFile(realTarget);
      res.writeHead(200, {
        'Content-Type': BUNDLE_MIME_TYPES[ext] ?? 'application/octet-stream',
        ...(ext === '.html' || ext === '.htm'
          ? { 'Content-Security-Policy': 'sandbox allow-scripts;' }
          : {}),
        'Cache-Control': 'no-store',
        'Content-Length': String(body.length),
      });
      res.end(body);
      return;
    }

    if (pathname === `/${job.token}`) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': 'sandbox allow-scripts;',
        'Cache-Control': 'no-store',
        'Content-Length': String(job.html.length),
      });
      res.end(job.html);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  private async getOrConfigureSession(): Promise<Session> {
    if (this.configuredSession) return this.configuredSession;
    const { session } = await import('electron');
    const ses = session.fromPartition(PARTITION_NAME, { cache: false });
    ses.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !isAllowedThumbnailRequestUrl(details.url, this.serverOrigin) });
    });
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    this.configuredSession = ses;
    return ses;
  }

  private async ensureWindow(
    width: number,
    height: number,
    theme: HtmlThumbnailTheme,
  ): Promise<BrowserWindow> {
    if (this.win && !this.win.isDestroyed() && this.win.webContents.debugger.isAttached()) {
      return this.win;
    }
    this.destroyWindow();

    const { BrowserWindow } = await import('electron');
    const ses = await this.getOrConfigureSession();
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: false,
      paintWhenInitiallyHidden: true,
      enableLargerThanScreen: true,
      backgroundColor: resolveHtmlThumbnailBackgroundColor(theme),
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('closed', () => {
      if (this.win === win) this.win = null;
    });

    // Electron 35 hangs on CDP Emulation.setEmulatedMedia unless an initial navigation ran first.
    await withTimeout(win.loadURL('about:blank'), LOAD_TIMEOUT_MS, 'HTML thumbnail init');
    win.webContents.debugger.attach('1.3');
    this.win = win;
    return win;
  }

  private async applyTheme(win: BrowserWindow, theme: HtmlThumbnailTheme): Promise<void> {
    const dbg = win.webContents.debugger;
    if (!dbg.isAttached()) dbg.attach('1.3');
    await dbg.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-color-scheme', value: theme }],
    });
  }

  private async renderSerial(req: DesktopHtmlThumbnailRequest): Promise<DesktopHtmlThumbnailData> {
    this.clearIdleTimer();
    const filePath = validateHtmlSnapshotPath(req.filePath);
    const html = await fs.readFile(filePath);
    const theme = req.theme ?? 'light';
    const width = req.width ?? DEFAULT_WIDTH;
    const height = req.height ?? DEFAULT_HEIGHT;
    const quality = req.quality ?? DEFAULT_QUALITY;

    let win: BrowserWindow | null = null;
    try {
      const origin = await this.ensureServer();
      win = await this.ensureWindow(width, height, theme);

      const [curW, curH] = win.getContentSize();
      if (curW !== width || curH !== height) {
        win.setContentSize(width, height);
      }
      win.setBackgroundColor(resolveHtmlThumbnailBackgroundColor(theme));

      const token = crypto.randomBytes(16).toString('hex');
      let targetUrl = `${origin}/${token}`;
      if (req.bundleRoot && req.bundleEntryRel) {
        const realBundleRoot = await fs.realpath(validateHtmlSnapshotPath(req.bundleRoot));
        const entryRel = decodeBundleRelativePath(req.bundleEntryRel.replace(/^\/+/, ''));
        if (!entryRel) {
          throw new Error('Invalid HTML bundle entry path');
        }
        this.activeJob = { token, html, bundleRoot: realBundleRoot, entryRel };
        targetUrl = `${origin}/${token}/${encodeURI(entryRel)}`;
      } else {
        this.activeJob = { token, html };
      }

      await this.applyTheme(win, theme);
      await withTimeout(win.loadURL(targetUrl), LOAD_TIMEOUT_MS, 'HTML thumbnail loadURL');
      // Re-apply after navigation in case the sandboxed CSP header swapped the renderer process.
      await this.applyTheme(win, theme);

      await withTimeout(
        win.webContents.executeJavaScript(SETTLE_SCRIPT).catch(() => undefined),
        SETTLE_TIMEOUT_MS,
        'HTML thumbnail settle',
      ).catch(() => undefined);

      const image = await win.webContents.capturePage();
      if (image.isEmpty()) {
        throw new Error('Captured HTML thumbnail image is empty');
      }
      const jpeg = image.toJPEG(quality);
      const size = image.getSize();
      return {
        mimeType: 'image/jpeg',
        dataBase64: jpeg.toString('base64'),
        width: Math.max(1, size.width),
        height: Math.max(1, size.height),
      };
    } catch (err) {
      this.destroyWindow();
      throw err;
    } finally {
      this.activeJob = null;
      if (this.win && !this.win.isDestroyed()) {
        void this.win.loadURL('about:blank').catch(() => {});
      }
      this.scheduleIdleDispose();
    }
  }
}
