import fsp from 'node:fs/promises';
import { Hono, type Context } from 'hono';
import {
  PatchArtifactsCanvasLayoutRequestSchema,
  ResolveLocalPathRequestSchema,
  ResolveWorkspaceMediaRequestSchema,
  type LocalPreviewContentResponse,
} from '@izzy/shared';
import type { ArtifactService } from '../../artifacts/artifactService';
import type { LocalFileRevealService } from '../../artifacts/localFileRevealService';
import { isRealPathAllowedInContainment } from '../../artifacts/localPathPolicy';
import type { LocalPreviewRegistry } from '../../artifacts/localPreviewRegistry';
import {
  parseImageFormat,
  parseThumbnailWidth,
  type ImageProcessor,
} from '../../media/imageProcessor';
import { isVideoMimeType, type VideoProcessor } from '../../media/videoProcessor';
import { AppError } from '../errors';
import {
  isHtmlMimeType,
  parseHtmlThumbnailTheme,
  type HtmlThumbnailResolver,
} from '../htmlThumbnail';
import { serveFileWithRange } from '../rangeStream';
import { parseJsonBody } from '../validation';

const IMMUTABLE_CACHE_CONTROL = 'private, max-age=31536000, immutable';

async function serveArtifactMediaRaw(
  c: Context,
  opts: {
    readonly filePath: string;
    readonly mimeType: string;
    readonly defaultCacheControl: string;
    readonly imageProcessor?: ImageProcessor;
    readonly videoProcessor?: VideoProcessor;
  },
): Promise<Response> {
  if (isVideoMimeType(opts.mimeType)) {
    const wantPreview = c.req.query('quality') === 'preview';
    const resolved =
      wantPreview && opts.videoProcessor
        ? await opts.videoProcessor.resolvePreviewVideo(opts.filePath, opts.mimeType)
        : { filePath: opts.filePath, mimeType: opts.mimeType, variant: 'original' as const };
    const cacheControl =
      wantPreview && resolved.variant === 'original' ? 'no-store' : opts.defaultCacheControl;
    return serveFileWithRange(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      cacheControl,
      extraHeaders: { 'X-Izzy-Media-Variant': resolved.variant },
    });
  }

  const width = parseThumbnailWidth(c.req.query('w'));
  const format = parseImageFormat(c.req.query('fmt'));
  const resolved =
    (width || format) && opts.imageProcessor
      ? await opts.imageProcessor.resolve(opts.filePath, opts.mimeType, { width, format })
      : { filePath: opts.filePath, mimeType: opts.mimeType };
  return serveFileWithRange(c, {
    filePath: resolved.filePath,
    mimeType: resolved.mimeType,
    cacheControl: opts.defaultCacheControl,
  });
}

async function serveArtifactPoster(
  c: Context,
  opts: {
    readonly filePath: string;
    readonly mimeType: string;
    readonly cacheControl: string;
    readonly videoProcessor?: VideoProcessor;
  },
): Promise<Response> {
  if (!isVideoMimeType(opts.mimeType)) {
    throw new AppError(404, 'NOT_FOUND', 'Poster is only available for video artifacts');
  }
  const width = parseThumbnailWidth(c.req.query('w')) ?? 480;
  const format = parseImageFormat(c.req.query('fmt'));
  const resolved = opts.videoProcessor
    ? await opts.videoProcessor.resolvePoster(opts.filePath, opts.mimeType, width, format)
    : null;
  if (!resolved) {
    throw new AppError(404, 'NOT_FOUND', 'Video poster unavailable');
  }
  return serveFileWithRange(c, {
    filePath: resolved.filePath,
    mimeType: resolved.mimeType,
    cacheControl: opts.cacheControl,
  });
}

async function serveArtifactMediaMeta(
  c: Context,
  opts: {
    readonly filePath: string;
    readonly mimeType: string;
    readonly videoProcessor?: VideoProcessor;
  },
): Promise<Response> {
  if (!isVideoMimeType(opts.mimeType) || !opts.videoProcessor) {
    throw new AppError(404, 'NOT_FOUND', 'Media metadata is only available for video artifacts');
  }
  const meta = await opts.videoProcessor.probeMediaMeta(opts.filePath, opts.mimeType);
  return c.json(meta, 200, { 'Cache-Control': 'no-store' });
}

export function createArtifactRoutes(
  artifactService: ArtifactService,
  imageProcessor?: ImageProcessor,
  localFileRevealService?: LocalFileRevealService,
  htmlThumbnails?: HtmlThumbnailResolver,
  localPreviewRegistry?: LocalPreviewRegistry,
  videoProcessor?: VideoProcessor,
): Hono {
  const router = new Hono();

  router.get('/workspaces/:id/artifacts', (c) => {
    return c.json(artifactService.listWorkspaceArtifactsWithBindings(c.req.param('id')));
  });

  router.patch('/workspaces/:id/artifacts/layout', async (c) => {
    const body = await parseJsonBody(c, PatchArtifactsCanvasLayoutRequestSchema);
    const artifacts = artifactService.updateCanvasLayouts(c.req.param('id'), body.updates);
    return c.json({ artifacts });
  });

  router.post('/workspaces/:id/artifacts/resolve', async (c) => {
    const body = await parseJsonBody(c, ResolveWorkspaceMediaRequestSchema);
    const result = await artifactService.ingestLocalRefs({
      workspaceId: c.req.param('id'),
      refs: body.refs,
      readOnly: body.readOnly,
      turnId: body.turnId,
      skipRepoMetaMarkdown: true,
      allowedKinds: ['image', 'video'],
      allowUserSpace: false,
    });
    return c.json({
      resolved: result.resolved,
      unresolved: result.unresolved,
      ...(result.turnBindings.length > 0 ? { turnBindings: result.turnBindings } : {}),
    });
  });

  if (localFileRevealService) {
    router.post('/workspaces/:id/local-path/resolve', async (c) => {
      const body = await parseJsonBody(c, ResolveLocalPathRequestSchema);
      const result = await localFileRevealService.resolve(c.req.param('id'), body);
      return c.json(result);
    });
  }

  if (localPreviewRegistry) {
    const resolveAllowedGrantFile = async (grantId: string) => {
      const grant = localPreviewRegistry.get(grantId);
      if (!grant) {
        throw new AppError(404, 'NOT_FOUND', `Local preview grant not found: ${grantId}`);
      }
      const realFile = await fsp.realpath(grant.filePath).catch(() => null);
      if (!realFile) {
        throw new AppError(404, 'NOT_FOUND', 'Local preview file no longer exists');
      }
      if (!isRealPathAllowedInContainment(realFile, grant.rootReal, grant.policyConfig)) {
        throw new AppError(403, 'FORBIDDEN', 'Local preview path is blocked by policy');
      }
      const stat = await fsp.stat(realFile).catch(() => null);
      if (!stat?.isFile()) {
        throw new AppError(404, 'NOT_FOUND', 'Local preview file no longer exists');
      }
      return { grant, realFile, stat };
    };

    router.get('/local-preview/:grantId/raw', async (c) => {
      const { grant, realFile } = await resolveAllowedGrantFile(c.req.param('grantId'));
      return serveArtifactMediaRaw(c, {
        filePath: realFile,
        mimeType: grant.mimeType,
        defaultCacheControl: 'no-store',
        imageProcessor,
        videoProcessor,
      });
    });

    router.get('/local-preview/:grantId/poster', async (c) => {
      const { grant, realFile } = await resolveAllowedGrantFile(c.req.param('grantId'));
      return serveArtifactPoster(c, {
        filePath: realFile,
        mimeType: grant.mimeType,
        cacheControl: 'no-store',
        videoProcessor,
      });
    });

    router.get('/local-preview/:grantId/media-meta', async (c) => {
      const { grant, realFile } = await resolveAllowedGrantFile(c.req.param('grantId'));
      return serveArtifactMediaMeta(c, {
        filePath: realFile,
        mimeType: grant.mimeType,
        videoProcessor,
      });
    });

    router.get('/local-preview/:grantId/content', async (c) => {
      const { grant, realFile, stat } = await resolveAllowedGrantFile(c.req.param('grantId'));
      if (grant.kind !== 'markdown' && grant.kind !== 'html') {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Local preview of kind "${grant.kind}" does not expose text content`,
        );
      }
      const content = await fsp.readFile(realFile, 'utf8');
      const payload: LocalPreviewContentResponse = {
        content,
        mimeType: grant.mimeType,
        sizeBytes: stat.size,
        updatedAt: Math.trunc(stat.mtimeMs),
      };
      return c.json(payload, 200, { 'Cache-Control': 'no-store' });
    });
  }

  router.get('/artifacts/:id/versions/:versionId/content', async (c) => {
    const { etag, payload } = await artifactService.readTextContent(
      c.req.param('id'),
      c.req.param('versionId'),
    );
    const ifNoneMatch = c.req.header('if-none-match');
    const headers = { ETag: etag, 'Cache-Control': IMMUTABLE_CACHE_CONTROL };
    if (ifNoneMatch && ifNoneMatch === etag) {
      return c.body(null, 304, headers);
    }
    return c.json(payload, 200, headers);
  });

  router.get('/artifacts/:id/content', async (c) => {
    const { etag, payload } = await artifactService.readTextContent(c.req.param('id'));
    const ifNoneMatch = c.req.header('if-none-match');
    const headers = { ETag: etag, 'Cache-Control': 'no-cache' };
    if (ifNoneMatch && ifNoneMatch === etag) {
      return c.body(null, 304, headers);
    }
    return c.json(payload, 200, headers);
  });

  router.get('/artifacts/:id/versions/:versionId/raw', async (c) => {
    const version = artifactService.getStoredArtifactVersion(
      c.req.param('id'),
      c.req.param('versionId'),
    );
    return serveArtifactMediaRaw(c, {
      filePath: version.snapshotPath,
      mimeType: version.mimeType,
      defaultCacheControl: IMMUTABLE_CACHE_CONTROL,
      imageProcessor,
      videoProcessor,
    });
  });

  router.get('/artifacts/:id/versions/:versionId/poster', async (c) => {
    const version = artifactService.getStoredArtifactVersion(
      c.req.param('id'),
      c.req.param('versionId'),
    );
    return serveArtifactPoster(c, {
      filePath: version.snapshotPath,
      mimeType: version.mimeType,
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      videoProcessor,
    });
  });

  router.get('/artifacts/:id/versions/:versionId/media-meta', async (c) => {
    const version = artifactService.getStoredArtifactVersion(
      c.req.param('id'),
      c.req.param('versionId'),
    );
    return serveArtifactMediaMeta(c, {
      filePath: version.snapshotPath,
      mimeType: version.mimeType,
      videoProcessor,
    });
  });

  router.get('/artifacts/:id/versions/:versionId/thumbnail', async (c) => {
    const version = artifactService.getStoredArtifactVersion(
      c.req.param('id'),
      c.req.param('versionId'),
    );
    if (!isHtmlMimeType(version.mimeType)) {
      throw new AppError(404, 'NOT_FOUND', 'Thumbnail is only available for HTML artifacts');
    }
    const theme = parseHtmlThumbnailTheme(c.req.query('theme'));
    const resolved = htmlThumbnails
      ? await htmlThumbnails.resolve(version.snapshotPath, theme, {
          bundleRoot: version.bundleRoot,
          bundleEntryRel: version.bundleEntryRel,
        })
      : null;
    if (!resolved) {
      return c.json(
        { error: { code: 'UNAVAILABLE', message: 'HTML thumbnail renderer unavailable' } },
        503,
        { 'Cache-Control': 'no-store' },
      );
    }
    return serveFileWithRange(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
  });

  router.get('/artifacts/:id/thumbnail', async (c) => {
    const artifact = artifactService.getStoredArtifact(c.req.param('id'));
    if (artifact.kind !== 'html' && !isHtmlMimeType(artifact.mimeType)) {
      throw new AppError(404, 'NOT_FOUND', 'Thumbnail is only available for HTML artifacts');
    }
    const theme = parseHtmlThumbnailTheme(c.req.query('theme'));
    let bundle: { bundleRoot?: string; bundleEntryRel?: string } | undefined;
    if (artifact.latestVersionId) {
      try {
        const latestVersion = artifactService.getStoredArtifactVersion(
          artifact.id,
          artifact.latestVersionId,
        );
        bundle = {
          bundleRoot: latestVersion.bundleRoot,
          bundleEntryRel: latestVersion.bundleEntryRel,
        };
      } catch {
        // Fallback to snapshotPath without bundle metadata.
      }
    }
    const resolved = htmlThumbnails
      ? await htmlThumbnails.resolve(artifact.snapshotPath, theme, bundle)
      : null;
    if (!resolved) {
      return c.json(
        { error: { code: 'UNAVAILABLE', message: 'HTML thumbnail renderer unavailable' } },
        503,
        { 'Cache-Control': 'no-store' },
      );
    }
    return serveFileWithRange(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      cacheControl: 'no-store',
    });
  });

  router.get('/artifacts/:id/poster', async (c) => {
    const artifact = artifactService.getStoredArtifact(c.req.param('id'));
    return serveArtifactPoster(c, {
      filePath: artifact.snapshotPath,
      mimeType: artifact.mimeType,
      cacheControl: 'no-store',
      videoProcessor,
    });
  });

  router.get('/artifacts/:id/media-meta', async (c) => {
    const artifact = artifactService.getStoredArtifact(c.req.param('id'));
    return serveArtifactMediaMeta(c, {
      filePath: artifact.snapshotPath,
      mimeType: artifact.mimeType,
      videoProcessor,
    });
  });

  router.get('/artifacts/:id/raw', async (c) => {
    const artifact = artifactService.getStoredArtifact(c.req.param('id'));
    return serveArtifactMediaRaw(c, {
      filePath: artifact.snapshotPath,
      mimeType: artifact.mimeType,
      defaultCacheControl: 'no-store',
      imageProcessor,
      videoProcessor,
    });
  });

  return router;
}
