import { useEffect, useRef } from 'react';
import type { ArtifactMeta, ArtifactVersionMeta } from '@izzy/shared';
import { ChevronRight, ExternalLink, PanelRight } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { canRevealInFinder } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { LocalFileContextMenu, LocalPathTooltip } from '@/components/patterns/LocalFileTrigger';
import { MediaPreviewCard } from '@/components/patterns/MediaPreviewCard';
import {
  openHtmlArtifactInBrowser,
  SandboxedHtmlFrame,
} from '@/components/patterns/SandboxedHtmlFrame';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
} from '@/lib/mediaDelivery';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { useNearViewport } from '@/lib/useNearViewport';
import { useViewportMode } from '@/lib/viewportMode';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { resolveArtifactDisplayPath, revealArtifactInFinder } from './localFileActions';

function markdownExcerpt(content: string): string {
  return content
    .split('\n')
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .replace(/^>\s*/, '')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 2)
    .join(' · ');
}

export function InlineArtifactCard({
  artifact,
  pinnedVersion,
  mobile,
  onOpenArtifact,
}: {
  artifact: ArtifactMeta;
  pinnedVersion?: ArtifactVersionMeta;
  mobile?: boolean;
  onOpenArtifact?: (artifactId: string) => void;
}) {
  const nav = useWorkbenchNavigation();
  const viewportMode = useViewportMode();
  const isMobile = mobile ?? (nav.host === 'mobile' || viewportMode === 'mobile');
  const handleOpen = (artifactId: string) => {
    if (onOpenArtifact) onOpenArtifact(artifactId);
    else nav.openArtifact(artifactId, { workspaceId: artifact.workspaceId });
  };
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const ensureArtifactContent = useWorkbenchStore((s) => s.ensureArtifactContent);
  const workspace = useWorkbenchStore((s) => s.workspacesById[artifact.workspaceId]);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);
  const contentCacheKey = pinnedVersion ? `${artifact.id}:${pinnedVersion.id}` : artifact.id;
  const cachedContent = useWorkbenchStore((s) => s.artifactContentById[contentCacheKey]);
  const pathInfo = resolveArtifactDisplayPath(artifact, workspace);
  const handleReveal = canRevealInFinder()
    ? () => void revealArtifactInFinder(artifact.workspaceId, artifact.id, pinnedVersion?.id)
    : undefined;

  const cardRef = useRef<HTMLDivElement>(null);
  const isNearViewport = useNearViewport(cardRef, { rootMargin: '300px 0px' });

  const effectivePreviewUrl = pinnedVersion?.previewUrl ?? artifact.previewUrl;
  const resolvedPreviewUrl =
    artifact.kind === 'html' && effectivePreviewUrl
      ? daemonClient.resolveAssetUrl(effectivePreviewUrl)
      : undefined;

  useEffect(() => {
    if (!isNearViewport) return;
    if (
      artifact.kind === 'markdown' ||
      (artifact.kind === 'html' && !resolvedPreviewUrl && !isMobile)
    ) {
      void ensureArtifactContent(artifact.id, pinnedVersion?.id);
    }
  }, [
    artifact.id,
    artifact.kind,
    artifact.latestVersionId,
    artifact.updatedAt,
    isMobile,
    isNearViewport,
    pinnedVersion?.id,
    ensureArtifactContent,
    resolvedPreviewUrl,
  ]);

  const effectiveSizeBytes = pinnedVersion?.sizeBytes ?? artifact.sizeBytes;
  const effectiveRawUrl = pinnedVersion?.rawUrl ?? artifact.rawUrl;
  const effectiveUpdatedAt = pinnedVersion?.createdAt ?? artifact.updatedAt;
  const sizeLabel = formatFileSize(effectiveSizeBytes);
  const resolvedArtifact = {
    ...artifact,
    rawUrl: daemonClient.resolveAssetUrl(effectiveRawUrl),
    sizeBytes: effectiveSizeBytes,
    updatedAt: effectiveUpdatedAt,
  };

  if (artifact.kind === 'markdown') {
    const excerpt = cachedContent ? markdownExcerpt(cachedContent) : '';
    return (
      <div ref={cardRef} className="my-2">
        <LocalFileContextMenu onRevealInFinder={handleReveal}>
          <Button
            variant="outline"
            onClick={() => handleOpen(artifact.id)}
            className="h-auto w-full justify-between gap-3 rounded-2xl border-border bg-card px-3.5 py-3 text-left font-normal whitespace-normal shadow-card hover:border-border-strong hover:bg-secondary"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <ArtifactTypeIcon kind={artifact.kind} />
                <LocalPathTooltip
                  displayPath={pathInfo.displayPath}
                  statusHint={pathInfo.archivedHint}
                >
                  <span className="min-w-0 overflow-x-clip overflow-y-visible text-ellipsis whitespace-nowrap text-[12.5px] leading-5 font-medium text-foreground [text-box:trim-both_cap_alphabetic]">
                    {artifact.title}
                  </span>
                </LocalPathTooltip>
                <span className="shrink-0 font-mono text-[11px] leading-none text-muted-foreground tabular-nums [text-box:trim-both_cap_alphabetic]">
                  {sizeLabel}
                </span>
              </div>
              {excerpt ? (
                <p className="mt-1 line-clamp-2 pl-5.5 text-[12px] leading-snug text-secondary-foreground">
                  {excerpt}
                </p>
              ) : null}
            </div>
            {isMobile ? (
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <PanelRight className="size-3.5 shrink-0 text-muted-foreground" />
            )}
          </Button>
        </LocalFileContextMenu>
      </div>
    );
  }

  if (artifact.kind === 'image' || artifact.kind === 'video') {
    const isRemote = isRemoteMediaMode();
    const lightboxDetail =
      artifact.kind === 'image'
        ? resolveRemoteDetailImageUrl(
            effectiveRawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote,
              width: getCurrentDetailImageWidth(),
              mimeType: artifact.mimeType,
            },
          )
        : undefined;
    const videoDelivery =
      artifact.kind === 'video'
        ? resolveVideoDelivery(
            effectiveRawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote,
              mediaCapabilities,
              getMediaMeta: (urlPath, signal) => daemonClient.getArtifactMediaMeta(urlPath, signal),
            },
          )
        : undefined;
    return (
      <MediaPreviewCard
        kind={artifact.kind}
        title={artifact.title}
        url={resolvedArtifact.rawUrl}
        previewUrl={
          artifact.kind === 'image'
            ? daemonClient.resolveAssetUrl(effectiveRawUrl, { thumbWidth: 720, format: 'webp' })
            : undefined
        }
        lightboxPreviewUrl={lightboxDetail?.previewUrl}
        isRemote={videoDelivery?.isRemote}
        posterUrl={videoDelivery?.posterUrl}
        previewStreamUrl={videoDelivery?.previewStreamUrl}
        fetchMediaMeta={videoDelivery?.fetchMediaMeta}
        sizeBytes={effectiveSizeBytes}
        status="ready"
        compact
        displayPath={pathInfo.displayPath}
        archivedHint={pathInfo.archivedHint}
        onRevealInFinder={handleReveal}
        onPreview={artifact.kind === 'image' ? setLightboxArtifact : undefined}
        openActionVariant={isMobile ? 'preview' : 'drawer'}
        onOpenPreview={() => handleOpen(artifact.id)}
      />
    );
  }

  if (isMobile) {
    return (
      <div ref={cardRef} className="my-2">
        <LocalFileContextMenu onRevealInFinder={handleReveal}>
          <Button
            type="button"
            variant="outline"
            data-inline-html-card="compact"
            onClick={() => handleOpen(artifact.id)}
            className="h-auto min-h-12 w-full justify-between gap-3 rounded-2xl border-border bg-card px-3.5 py-3 text-left font-normal whitespace-normal shadow-card hover:border-border-strong hover:bg-secondary active:translate-y-0"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <ArtifactTypeIcon kind={artifact.kind} />
              <LocalPathTooltip
                displayPath={pathInfo.displayPath}
                statusHint={pathInfo.archivedHint}
              >
                <span className="min-w-0 overflow-x-clip overflow-y-visible text-ellipsis whitespace-nowrap text-[12.5px] leading-5 font-medium text-foreground [text-box:trim-both_cap_alphabetic]">
                  {artifact.title}
                </span>
              </LocalPathTooltip>
              <span className="shrink-0 font-mono text-[11px] leading-none text-muted-foreground tabular-nums [text-box:trim-both_cap_alphabetic]">
                {sizeLabel}
              </span>
            </div>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </Button>
        </LocalFileContextMenu>
      </div>
    );
  }

  return (
    <div
      ref={cardRef}
      className="my-2 overflow-hidden rounded-2xl border border-border bg-card shadow-card"
    >
      <LocalFileContextMenu onRevealInFinder={handleReveal}>
        <div className="flex min-h-10 select-none items-center justify-between gap-2 border-b border-border px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <ArtifactTypeIcon kind={artifact.kind} />
            <LocalPathTooltip displayPath={pathInfo.displayPath} statusHint={pathInfo.archivedHint}>
              <span className="min-w-0 overflow-x-clip overflow-y-visible text-ellipsis whitespace-nowrap text-[12.5px] leading-5 font-medium text-foreground [text-box:trim-both_cap_alphabetic]">
                {artifact.title}
              </span>
            </LocalPathTooltip>
            <span className="shrink-0 font-mono text-[11px] leading-none text-muted-foreground tabular-nums [text-box:trim-both_cap_alphabetic]">
              {sizeLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              title="内置浏览器打开"
              aria-label="内置浏览器打开"
              onClick={() =>
                openHtmlArtifactInBrowser(
                  (url) => nav.openUrl(url, { workspaceId: artifact.workspaceId }),
                  resolvedPreviewUrl,
                  resolvedArtifact.rawUrl,
                  cachedContent ?? '',
                )
              }
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              title="在右侧预览"
              aria-label="在右侧预览"
              onClick={() => handleOpen(artifact.id)}
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              <PanelRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </LocalFileContextMenu>

      {isNearViewport ? (
        <SandboxedHtmlFrame
          artifact={resolvedArtifact}
          previewUrl={resolvedPreviewUrl}
          content={cachedContent}
          heightClass="h-[320px]"
          framed={false}
          showHeader={false}
        />
      ) : (
        <div className="h-[320px] bg-background" />
      )}
    </div>
  );
}
