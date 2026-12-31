import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DesktopBrowserRpcResponseSchema,
  DesktopHtmlThumbnailDataSchema,
  type DesktopHtmlThumbnailData,
  type DesktopHtmlThumbnailRequest,
  type HtmlThumbnailTheme,
} from '@izzy/shared';
import type { ResolvedAssetFile } from '../media/imageProcessor';

export const HTML_THUMB_WIDTH = 1280;
export const HTML_THUMB_HEIGHT = 1600;
export const HTML_THUMB_QUALITY = 86;

const RENDER_TIMEOUT_MS = 15_000;
const HTML_THUMB_CACHE_VERSION = 'v1';

export function parseHtmlThumbnailTheme(raw: string | undefined): HtmlThumbnailTheme {
  return raw?.trim().toLowerCase() === 'dark' ? 'dark' : 'light';
}

export function isHtmlMimeType(mimeType: string): boolean {
  const base = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return base === 'text/html';
}

export interface HtmlThumbnailRendererClient {
  readonly isAvailable: boolean;
  render(req: DesktopHtmlThumbnailRequest): Promise<DesktopHtmlThumbnailData | null>;
}

export class UnavailableHtmlThumbnailRendererClient implements HtmlThumbnailRendererClient {
  readonly isAvailable = false;

  async render(_req: DesktopHtmlThumbnailRequest): Promise<DesktopHtmlThumbnailData | null> {
    return null;
  }
}

export class HttpHtmlThumbnailRendererClient implements HtmlThumbnailRendererClient {
  readonly isAvailable = true;
  private readonly baseOrigin: string;

  constructor(
    browserBridgeUrl: string,
    private readonly bearerToken: string,
  ) {
    this.baseOrigin = new URL(browserBridgeUrl).origin;
  }

  async render(req: DesktopHtmlThumbnailRequest): Promise<DesktopHtmlThumbnailData | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RENDER_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseOrigin}/desktop/render-html-thumbnail`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.bearerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(req),
        signal: controller.signal,
      });
      if (!res.ok) {
        return null;
      }
      const json = await res.json();
      const envelope = DesktopBrowserRpcResponseSchema.safeParse(json);
      if (!envelope.success || !envelope.data.ok) {
        return null;
      }
      const data = DesktopHtmlThumbnailDataSchema.safeParse(envelope.data.data);
      return data.success ? data.data : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createDefaultHtmlThumbnailRenderer(config: {
  readonly desktopBrowserBridgeUrl?: string;
  readonly desktopBrowserBridgeToken?: string;
}): HtmlThumbnailRendererClient {
  if (config.desktopBrowserBridgeUrl && config.desktopBrowserBridgeToken) {
    return new HttpHtmlThumbnailRendererClient(
      config.desktopBrowserBridgeUrl,
      config.desktopBrowserBridgeToken,
    );
  }
  return new UnavailableHtmlThumbnailRendererClient();
}

export interface HtmlThumbnailBundleRef {
  readonly bundleRoot?: string;
  readonly bundleEntryRel?: string;
}

export interface HtmlThumbnailResolver {
  resolve(
    filePath: string,
    theme: HtmlThumbnailTheme,
    bundle?: HtmlThumbnailBundleRef,
  ): Promise<ResolvedAssetFile | null>;
}

export function createDefaultHtmlThumbnailResolver(
  config: {
    readonly izzyHome: string;
    readonly desktopBrowserBridgeUrl?: string;
    readonly desktopBrowserBridgeToken?: string;
  },
  overrideRenderer?: HtmlThumbnailRendererClient,
): HtmlThumbnailResolver {
  return createHtmlThumbnailResolver({
    cacheDir: path.join(config.izzyHome, 'cache', 'html-thumbs'),
    renderer: overrideRenderer ?? createDefaultHtmlThumbnailRenderer(config),
  });
}

export function createHtmlThumbnailResolver(opts: {
  readonly cacheDir: string;
  readonly renderer: HtmlThumbnailRendererClient;
  readonly width?: number;
  readonly height?: number;
  readonly quality?: number;
}): HtmlThumbnailResolver {
  const {
    cacheDir,
    renderer,
    width = HTML_THUMB_WIDTH,
    height = HTML_THUMB_HEIGHT,
    quality = HTML_THUMB_QUALITY,
  } = opts;
  const inFlight = new Map<string, Promise<ResolvedAssetFile | null>>();

  return {
    async resolve(
      filePath: string,
      theme: HtmlThumbnailTheme,
      bundle?: HtmlThumbnailBundleRef,
    ): Promise<ResolvedAssetFile | null> {
      let stat;
      try {
        stat = await fs.stat(filePath);
      } catch {
        return null;
      }
      if (!stat.isFile()) {
        return null;
      }

      const bundleRoot = bundle?.bundleRoot && bundle?.bundleEntryRel ? bundle.bundleRoot : '';
      const bundleEntryRel = bundle?.bundleRoot && bundle?.bundleEntryRel ? bundle.bundleEntryRel : '';
      const key = createHash('sha256')
        .update(
          `${HTML_THUMB_CACHE_VERSION}\0${filePath}\0${stat.mtimeMs}\0${stat.size}\0${theme}\0${width}x${height}\0${bundleRoot}\0${bundleEntryRel}`,
        )
        .digest('hex')
        .slice(0, 24);
      const cachePath = path.join(cacheDir, `${key}.jpg`);

      try {
        const cachedStat = await fs.stat(cachePath);
        if (cachedStat.isFile() && cachedStat.size > 0) {
          return { filePath: cachePath, mimeType: 'image/jpeg' };
        }
      } catch {
        // Cache miss
      }

      if (!renderer.isAvailable) {
        return null;
      }

      const pending = inFlight.get(cachePath);
      if (pending) return pending;

      const buildPromise = (async (): Promise<ResolvedAssetFile | null> => {
        const tmpPath = path.join(
          cacheDir,
          `.tmp-${key}-${randomBytes(4).toString('hex')}.jpg`,
        );
        try {
          const result = await renderer.render({
            filePath,
            ...(bundleRoot && bundleEntryRel ? { bundleRoot, bundleEntryRel } : {}),
            theme,
            width,
            height,
            quality,
          });
          if (!result || !result.dataBase64) {
            return null;
          }
          const buf = Buffer.from(result.dataBase64, 'base64');
          if (buf.length === 0) {
            return null;
          }
          await fs.mkdir(cacheDir, { recursive: true });
          await fs.writeFile(tmpPath, buf);
          await fs.rename(tmpPath, cachePath);
          return { filePath: cachePath, mimeType: 'image/jpeg' };
        } catch {
          await fs.unlink(tmpPath).catch(() => {});
          return null;
        } finally {
          inFlight.delete(cachePath);
        }
      })();

      inFlight.set(cachePath, buildPromise);
      return buildPromise;
    },
  };
}
