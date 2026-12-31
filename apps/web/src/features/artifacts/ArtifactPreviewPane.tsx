import { startTransition, useEffect, useMemo, useState } from 'react';
import type { ArtifactMeta } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { openExternalUrl } from '@/api/desktopBridge';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { ImageArtifactView, VideoArtifactView } from '@/components/patterns/MediaArtifactViews';
import { SandboxedHtmlFrame } from '@/components/patterns/SandboxedHtmlFrame';
import { ShareCommentsDrawer } from '@/features/shares/ShareCommentsDrawer';
import { ShareHeaderControls } from '@/features/shares/ShareHeaderControls';
import { useShareSurfaceSync } from '@/features/shares/useShareSurfaceSync';
import { useHtmlIframeAnnotator } from '@/features/web-annotations/transports/useHtmlIframeAnnotator';
import { useWebAnnotationSurface } from '@/features/web-annotations/useWebAnnotationSurface';
import { WebAnnotationHeaderControls } from '@/features/web-annotations/WebAnnotationHeaderControls';
import { WebAnnotationHoverPopover } from '@/features/web-annotations/WebAnnotationHoverPopover';
import { WebAnnotationInputPopover } from '@/features/web-annotations/WebAnnotationInputPopover';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
} from '@/lib/mediaDelivery';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { useWorkspaceMediaAdapter } from './useWorkspaceMediaAdapter';

export interface ArtifactPreviewPaneProps {
  artifact: ArtifactMeta;
  isActive?: boolean;
}

function PreviewBodySkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="h-5 w-2/5 rounded-md bg-muted" />
      <div className="h-3.5 w-full rounded bg-muted/80" />
      <div className="h-3.5 w-11/12 rounded bg-muted/80" />
      <div className="h-3.5 w-4/5 rounded bg-muted/65" />
      <div className="mt-2 h-24 w-full rounded-xl bg-muted/50" />
      <div className="h-3.5 w-5/6 rounded bg-muted/65" />
      <div className="h-3.5 w-2/3 rounded bg-muted/60" />
    </div>
  );
}

/**
 * Shared artifact preview body with lazy content fetching, deferred heavy mount, and optional origin-session jump bar.
 */
export function ArtifactPreviewPane({ artifact, isActive = true }: ArtifactPreviewPaneProps) {
  const theme = useWorkbenchStore((s) => s.theme);
  const artifactContentById = useWorkbenchStore((s) => s.artifactContentById);
  const ensureArtifactContent = useWorkbenchStore((s) => s.ensureArtifactContent);
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);
  const [bodyReady, setBodyReady] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (bodyReady) return;
    const rafId = window.requestAnimationFrame(() => {
      startTransition(() => {
        setBodyReady(true);
      });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [bodyReady]);

  const mediaAdapter = useWorkspaceMediaAdapter({
    workspaceId: artifact.workspaceId,
    readOnly: false,
  });

  const resolvedPreviewUrl = useMemo(
    () =>
      artifact.kind === 'html' && artifact.previewUrl
        ? daemonClient.resolveAssetUrl(artifact.previewUrl)
        : undefined,
    [artifact.kind, artifact.previewUrl],
  );

  useEffect(() => {
    if (
      isActive &&
      (artifact.kind === 'markdown' || (artifact.kind === 'html' && !resolvedPreviewUrl))
    ) {
      void ensureArtifactContent(artifact.id);
    }
  }, [
    isActive,
    artifact.id,
    artifact.kind,
    artifact.latestVersionId,
    artifact.updatedAt,
    ensureArtifactContent,
    resolvedPreviewUrl,
  ]);

  const content = artifactContentById[artifact.id];
  const resolved = useMemo(
    () => ({ ...artifact, rawUrl: daemonClient.resolveAssetUrl(artifact.rawUrl) }),
    [artifact],
  );
  const imageDelivery = useMemo(
    () =>
      artifact.kind === 'image'
        ? resolveRemoteDetailImageUrl(
            artifact.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: isRemoteMediaMode(),
              width: getCurrentDetailImageWidth(false),
              mimeType: artifact.mimeType,
            },
          )
        : undefined,
    [artifact.kind, artifact.mimeType, artifact.rawUrl],
  );
  const videoDelivery = useMemo(
    () =>
      artifact.kind === 'video'
        ? resolveVideoDelivery(
            artifact.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: isRemoteMediaMode(),
              mediaCapabilities,
              getMediaMeta: (urlPath, signal) => daemonClient.getArtifactMediaMeta(urlPath, signal),
            },
          )
        : undefined,
    [artifact.kind, artifact.rawUrl, mediaCapabilities],
  );
  const htmlSource = useMemo(
    () => ({
      kind: 'artifact_html' as const,
      sourceKey: `artifact:${artifact.id}`,
      artifactId: artifact.id,
      ...(artifact.latestVersionId ? { versionId: artifact.latestVersionId } : {}),
      title: artifact.title,
      ...(artifact.sourcePath ? { sourcePath: artifact.sourcePath } : {}),
    }),
    [artifact.id, artifact.latestVersionId, artifact.sourcePath, artifact.title],
  );
  const iframeAnnotator = useHtmlIframeAnnotator();
  const sharesById = useWorkbenchStore((s) => s.sharesById);
  const shareIds = useWorkbenchStore((s) => s.shareIdsByWorkspace[artifact.workspaceId]);
  const openShareDialog = useWorkbenchStore((s) => s.openShareDialog);
  const surfaceKey = `artifact:${artifact.id}`;
  const openShareId = useWorkbenchStore((s) => s.openCommentsShareIdBySurface[surfaceKey] ?? null);
  const setOpenCommentsShareForSurface = useWorkbenchStore((s) => s.setOpenCommentsShareForSurface);
  const artifactShares = useMemo(
    () =>
      (shareIds ?? [])
        .map((id) => sharesById[id])
        .filter((sh): sh is NonNullable<typeof sh> =>
          Boolean(sh && sh.target.kind === 'artifact_html' && sh.target.artifactId === artifact.id),
        ),
    [artifact.id, shareIds, sharesById],
  );
  const activeShare =
    artifactShares.find((s) => s.id === openShareId) ??
    artifactShares.find((s) => s.status === 'active') ??
    artifactShares[0] ??
    null;
  const totalShareComments = artifactShares.reduce((sum, s) => sum + s.totalCommentCount, 0);
  const unreadShareComments = artifactShares.reduce((sum, s) => sum + s.unreadCommentCount, 0);
  const shareSync = useShareSurfaceSync({
    transport: iframeAnnotator.transport,
    activeShare,
    currentRoutePath: '/',
    isActive: isActive && artifact.kind === 'html' && bodyReady,
  });
  const webAnnotation = useWebAnnotationSurface({
    workspaceKey: artifact.workspaceId,
    source: htmlSource,
    transport: iframeAnnotator.transport,
    isActive: isActive && artifact.kind === 'html' && bodyReady,
    syncToken: resolvedPreviewUrl ?? artifact.id,
    extraPins: shareSync.externalPins,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {resolved.kind === 'html' ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          {bodyReady ? (
            <SandboxedHtmlFrame
              artifact={resolved}
              previewUrl={resolvedPreviewUrl}
              content={content}
              fillHeight
              framed={false}
              onOpenInBrowser={openUrlInBrowser}
              iframeRef={iframeAnnotator.iframeRef}
              onIframeLoad={iframeAnnotator.onIframeLoad}
              transformPreviewUrl={iframeAnnotator.transformPreviewUrl}
              transformSrcDoc={iframeAnnotator.transformSrcDoc}
              headerExtraActions={
                <div className="flex items-center gap-1.5">
                  <WebAnnotationHeaderControls
                    annotateMode={webAnnotation.annotateMode}
                    annotationCount={webAnnotation.sourceCommentCount}
                    onToggleMode={webAnnotation.toggleAnnotateMode}
                    onClearAll={webAnnotation.clearSourceAnnotations}
                  />
                  <ShareHeaderControls
                    isShared={Boolean(activeShare && activeShare.status === 'active')}
                    commentCount={totalShareComments}
                    unreadCount={unreadShareComments}
                    commentsOpen={openShareId !== null}
                    onOpenShare={() =>
                      openShareDialog({
                        workspaceId: artifact.workspaceId,
                        target: {
                          kind: 'artifact_html',
                          artifactId: artifact.id,
                          versionMode: 'follow_latest',
                        },
                        ...(activeShare ? { existingShareId: activeShare.id } : {}),
                      })
                    }
                    onToggleComments={() => {
                      if (!activeShare) return;
                      setOpenCommentsShareForSurface(
                        surfaceKey,
                        openShareId ? null : activeShare.id,
                      );
                    }}
                  />
                </div>
              }
            />
          ) : (
            <div className="px-5 py-4">
              <PreviewBodySkeleton />
            </div>
          )}
          <ShareCommentsDrawer
            open={openShareId !== null}
            shares={artifactShares}
            activeShareId={openShareId}
            onSelectShare={(id) => setOpenCommentsShareForSurface(surfaceKey, id)}
            onClose={() => setOpenCommentsShareForSurface(surfaceKey, null)}
            currentRoutePath="/"
            currentArtifactVersionId={artifact.latestVersionId}
            matchedElementKeys={shareSync.matchedElementKeys}
            onFocusComment={shareSync.focusComment}
            onPreviewImage={setLightboxArtifact}
          />
          <WebAnnotationInputPopover
            pendingPick={webAnnotation.pendingPick}
            onSave={webAnnotation.savePendingComment}
            onCancel={webAnnotation.cancelPendingPick}
          />
          <WebAnnotationHoverPopover
            hoveredPin={webAnnotation.hoveredPin}
            group={webAnnotation.hoveredGroup}
            onDeleteComment={webAnnotation.deleteHoveredComment}
            onPointerEnter={webAnnotation.keepHoverPopoverOpen}
            onPointerLeave={webAnnotation.scheduleCloseHoverPopover}
          />
        </div>
      ) : resolved.kind === 'markdown' ? (
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-4">
          {bodyReady ? (
            <MarkdownProse
              content={content ?? ''}
              theme={theme}
              mediaAdapter={mediaAdapter}
              onOpenUrl={openUrlInBrowser}
              onOpenExternalUrl={openExternalUrl}
            />
          ) : (
            <PreviewBodySkeleton />
          )}
        </div>
      ) : resolved.kind === 'image' ? (
        <ImageArtifactView
          artifact={resolved}
          previewUrl={imageDelivery?.previewUrl}
          sizeBytes={artifact.sizeBytes}
          allowLoadOriginal={Boolean(imageDelivery?.allowLoadOriginal)}
          fillHeight
          framed={false}
          onPreview={setLightboxArtifact}
        />
      ) : resolved.kind === 'video' ? (
        <VideoArtifactView
          artifact={resolved}
          isRemote={videoDelivery?.isRemote}
          posterUrl={videoDelivery?.posterUrl}
          previewStreamUrl={videoDelivery?.previewStreamUrl}
          sizeBytes={artifact.sizeBytes}
          fetchMediaMeta={videoDelivery?.fetchMediaMeta}
          fillHeight
          framed={false}
          active={isActive}
          autoPlay={!videoDelivery?.isRemote}
        />
      ) : null}
    </div>
  );
}
