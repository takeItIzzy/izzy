import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ArtifactMeta } from '@izzy/shared';
import { ImageOff, Play } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { buildHtmlIframeKey } from '@/components/patterns/SandboxedHtmlFrame';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const MARKDOWN_PREVIEW_CHAR_LIMIT = 1500;
const HTML_VIRTUAL_WIDTH = 1280;

export function buildHtmlThumbnailPath(
  artifact: Pick<ArtifactMeta, 'id' | 'rawUrl' | 'latestVersionId' | 'updatedAt'>,
  theme: 'light' | 'dark',
): string {
  const basePath = /\/raw(?=$|\?)/.test(artifact.rawUrl)
    ? artifact.rawUrl.replace(/\/raw(?=$|\?)/, '/thumbnail')
    : artifact.latestVersionId
      ? `/api/artifacts/${encodeURIComponent(artifact.id)}/versions/${encodeURIComponent(artifact.latestVersionId)}/thumbnail`
      : `/api/artifacts/${encodeURIComponent(artifact.id)}/thumbnail`;
  const sep = basePath.includes('?') ? '&' : '?';
  const versionBust = artifact.latestVersionId ? '' : `&v=${artifact.updatedAt}`;
  return `${basePath}${sep}theme=${theme}${versionBust}`;
}

export interface ArtifactThumbnailPreviewProps {
  readonly artifact: ArtifactMeta;
  readonly isVisible: boolean;
  readonly previewSize?: { readonly width: number; readonly height: number };
  readonly markdownScale?: number;
  readonly playButtonSize?: 'sm' | 'md';
}

function PreviewSkeleton() {
  return (
    <div className="flex h-full flex-col gap-2.5 p-3.5">
      <div className="h-3 w-3/5 rounded bg-muted" />
      <div className="h-2.5 w-full rounded bg-muted/75" />
      <div className="h-2.5 w-11/12 rounded bg-muted/75" />
      <div className="h-2.5 w-4/5 rounded bg-muted/60" />
      <div className="mt-1 h-2.5 w-full rounded bg-muted/50" />
      <div className="h-2.5 w-2/3 rounded bg-muted/50" />
    </div>
  );
}

export const ArtifactThumbnailPreview = memo(function ArtifactThumbnailPreview({
  artifact,
  isVisible,
  previewSize,
  markdownScale = 0.56,
  playButtonSize = 'md',
}: ArtifactThumbnailPreviewProps) {
  const theme = useWorkbenchStore((s) => s.theme);
  const content = useWorkbenchStore((s) => s.artifactContentById[artifact.id]);
  const ensureArtifactContent = useWorkbenchStore((s) => s.ensureArtifactContent);

  const htmlContainerRef = useRef<HTMLDivElement>(null);
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [failedImgUrl, setFailedImgUrl] = useState<string | null>(null);
  const [loadedHtmlThumbUrl, setLoadedHtmlThumbUrl] = useState<string | null>(null);
  const [failedHtmlThumbUrl, setFailedHtmlThumbUrl] = useState<string | null>(null);

  const resolvedRawUrl = useMemo(
    () =>
      daemonClient.resolveAssetUrl(
        artifact.rawUrl,
        artifact.kind === 'image' ? { thumbWidth: 480 } : undefined,
      ),
    [artifact.kind, artifact.rawUrl],
  );

  const resolvedPreviewUrl = useMemo(
    () =>
      artifact.kind === 'html' && artifact.previewUrl
        ? daemonClient.resolveAssetUrl(artifact.previewUrl)
        : undefined,
    [artifact.kind, artifact.previewUrl],
  );

  const resolvedHtmlThumbUrl = useMemo(
    () =>
      artifact.kind === 'html'
        ? daemonClient.resolveAssetUrl(
            buildHtmlThumbnailPath(
              {
                id: artifact.id,
                rawUrl: artifact.rawUrl,
                latestVersionId: artifact.latestVersionId,
                updatedAt: artifact.updatedAt,
              },
              theme,
            ),
          )
        : '',
    [
      artifact.id,
      artifact.kind,
      artifact.latestVersionId,
      artifact.rawUrl,
      artifact.updatedAt,
      theme,
    ],
  );
  const useHtmlIframeFallback =
    artifact.kind === 'html' && failedHtmlThumbUrl === resolvedHtmlThumbUrl;
  const isHtmlThumbLoaded = loadedHtmlThumbUrl === resolvedHtmlThumbUrl;

  useEffect(() => {
    if (!isVisible) return;
    if (
      artifact.kind === 'markdown' ||
      (artifact.kind === 'html' && useHtmlIframeFallback && !resolvedPreviewUrl)
    ) {
      void ensureArtifactContent(artifact.id);
    }
  }, [
    artifact.id,
    artifact.kind,
    artifact.latestVersionId,
    artifact.updatedAt,
    ensureArtifactContent,
    isVisible,
    resolvedPreviewUrl,
    useHtmlIframeFallback,
  ]);

  useEffect(() => {
    if (artifact.kind !== 'html' || !useHtmlIframeFallback || previewSize || !isVisible) return;
    const node = htmlContainerRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setMeasuredSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [artifact.kind, isVisible, previewSize, useHtmlIframeFallback]);

  const effectiveSize = previewSize ?? measuredSize;
  const htmlScale = Math.max(0.1, effectiveSize.width / HTML_VIRTUAL_WIDTH);
  const canMountHtmlFrame =
    artifact.kind === 'html' &&
    useHtmlIframeFallback &&
    isVisible &&
    effectiveSize.width > 0 &&
    effectiveSize.height > 0;
  const htmlIframeKey =
    canMountHtmlFrame && resolvedPreviewUrl
      ? resolvedPreviewUrl
      : canMountHtmlFrame && content !== undefined
        ? buildHtmlIframeKey(artifact.id, artifact.updatedAt, content)
        : null;

  const markdownExcerpt = useMemo(
    () => (content !== undefined ? content.slice(0, MARKDOWN_PREVIEW_CHAR_LIMIT) : ''),
    [content],
  );

  if (artifact.kind === 'markdown') {
    if (!isVisible || content === undefined) {
      return <PreviewSkeleton />;
    }
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none h-full w-full overflow-hidden select-none"
        style={{
          maskImage: 'linear-gradient(to bottom, var(--foreground) 82%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, var(--foreground) 82%, transparent 100%)',
        }}
      >
        <div
          style={{
            width: `${(100 / markdownScale).toFixed(3)}%`,
            transform: `scale(${markdownScale})`,
            transformOrigin: 'top left',
          }}
          className="px-4 py-3"
        >
          <MarkdownProse content={markdownExcerpt} theme={theme} lightweight />
        </div>
      </div>
    );
  }

  if (artifact.kind === 'html') {
    if (!isVisible) {
      return (
        <div ref={htmlContainerRef} className="relative h-full w-full overflow-hidden bg-popover">
          <PreviewSkeleton />
        </div>
      );
    }
    if (!useHtmlIframeFallback) {
      return (
        <div ref={htmlContainerRef} className="relative h-full w-full overflow-hidden bg-popover">
          {!isHtmlThumbLoaded ? (
            <div className="absolute inset-0">
              <PreviewSkeleton />
            </div>
          ) : null}
          <img
            src={resolvedHtmlThumbUrl}
            alt={artifact.title}
            draggable={false}
            loading="lazy"
            decoding="async"
            onLoad={() => setLoadedHtmlThumbUrl(resolvedHtmlThumbUrl)}
            onError={() => setFailedHtmlThumbUrl(resolvedHtmlThumbUrl)}
            className={cn(
              'pointer-events-none block h-auto w-full select-none transition-opacity duration-150',
              isHtmlThumbLoaded ? 'opacity-100' : 'opacity-0',
            )}
          />
        </div>
      );
    }
    return (
      <div ref={htmlContainerRef} className="relative h-full w-full overflow-hidden bg-popover">
        {htmlIframeKey !== null ? (
          <>
            {resolvedPreviewUrl ? (
              <iframe
                key={htmlIframeKey}
                title={artifact.title}
                sandbox="allow-scripts"
                src={resolvedPreviewUrl}
                loading="lazy"
                tabIndex={-1}
                style={{
                  width: `${HTML_VIRTUAL_WIDTH}px`,
                  height: `${Math.ceil(effectiveSize.height / htmlScale)}px`,
                  transform: `scale(${htmlScale})`,
                  transformOrigin: 'top left',
                }}
                className="pointer-events-none block border-0 bg-popover"
              />
            ) : (
              <iframe
                key={htmlIframeKey}
                title={artifact.title}
                sandbox="allow-scripts"
                srcDoc={content}
                tabIndex={-1}
                style={{
                  width: `${HTML_VIRTUAL_WIDTH}px`,
                  height: `${Math.ceil(effectiveSize.height / htmlScale)}px`,
                  transform: `scale(${htmlScale})`,
                  transformOrigin: 'top left',
                }}
                className="pointer-events-none block border-0 bg-popover"
              />
            )}
            <div aria-hidden="true" className="absolute inset-0 z-10" />
          </>
        ) : (
          <PreviewSkeleton />
        )}
      </div>
    );
  }

  if (artifact.kind === 'image') {
    if (failedImgUrl === resolvedRawUrl) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-background text-muted-foreground">
          <ImageOff className="size-6" />
        </div>
      );
    }
    return (
      <img
        src={resolvedRawUrl}
        alt={artifact.title}
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => setFailedImgUrl(resolvedRawUrl)}
        className="pointer-events-none block h-full w-full object-cover select-none"
      />
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-media-scrim">
      <video
        src={isVisible ? resolvedRawUrl : undefined}
        muted
        playsInline
        preload={isVisible ? 'metadata' : 'none'}
        tabIndex={-1}
        className="pointer-events-none block h-full w-full object-cover"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <span
          className={cn(
            'flex items-center justify-center rounded-full border border-border-strong/50 bg-card/85 text-foreground shadow-card backdrop-blur-sm',
            playButtonSize === 'sm' ? 'size-8' : 'size-10',
          )}
        >
          <Play
            className={cn('ml-0.5 fill-current', playButtonSize === 'sm' ? 'size-3.5' : 'size-4')}
          />
        </span>
      </div>
    </div>
  );
});
