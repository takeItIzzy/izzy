import { startTransition, useEffect, useMemo, useState } from 'react';
import type {
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  LocalPreviewContentResponse,
} from '@izzy/shared';
import { ArrowLeft } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { canRevealInFinder, openExternalUrl } from '@/api/desktopBridge';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { LocalFileTrigger } from '@/components/patterns/LocalFileTrigger';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { ImageArtifactView, VideoArtifactView } from '@/components/patterns/MediaArtifactViews';
import { SandboxedHtmlFrame } from '@/components/patterns/SandboxedHtmlFrame';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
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
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { revealLocalTargetInFinder } from './localFileActions';
import { useWorkspaceMediaAdapter } from './useWorkspaceMediaAdapter';

export interface EphemeralLocalPreviewSheetProps {
  readonly workspaceId: string;
  readonly preview: LocalFilePreviewDescriptor;
  readonly isActive?: boolean;
  readonly onBack: () => void;
}

function PreviewBodySkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="h-5 w-2/5 rounded-md bg-muted" />
      <div className="h-3.5 w-full rounded bg-muted/80" />
      <div className="h-3.5 w-11/12 rounded bg-muted/80" />
      <div className="h-3.5 w-4/5 rounded bg-muted/65" />
    </div>
  );
}

/**
 * Ephemeral read-only preview sheet for local files opened from chat links
 * without persisting them into the workspace artifact canvas.
 */
export function EphemeralLocalPreviewSheet({
  workspaceId,
  preview,
  isActive = true,
  onBack,
}: EphemeralLocalPreviewSheetProps) {
  const { isDesktop, needsTrafficLightInset } = useRightDrawerShell();
  const theme = useWorkbenchStore((s) => s.theme);
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);
  const [loadedContent, setLoadedContent] = useState<{
    readonly url: string;
    readonly text: string;
  } | null>(null);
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

  const contentUrl = preview.contentUrl;
  const resolvedPreviewUrl = useMemo(
    () =>
      preview.kind === 'html' && preview.previewUrl
        ? daemonClient.resolveAssetUrl(preview.previewUrl)
        : undefined,
    [preview.kind, preview.previewUrl],
  );

  useEffect(() => {
    if (
      !isActive ||
      !contentUrl ||
      (preview.kind !== 'markdown' && !(preview.kind === 'html' && !resolvedPreviewUrl))
    ) {
      return;
    }
    let cancelled = false;
    daemonClient
      .requestJson<LocalPreviewContentResponse>(contentUrl)
      .then((res) => {
        if (!cancelled) {
          setLoadedContent({ url: contentUrl, text: res.content });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [contentUrl, isActive, preview.kind, resolvedPreviewUrl]);

  const content = contentUrl && loadedContent?.url === contentUrl ? loadedContent.text : undefined;
  const mediaAdapter = useWorkspaceMediaAdapter({ workspaceId, readOnly: true });
  const handleReveal = canRevealInFinder()
    ? () => void revealLocalTargetInFinder(workspaceId, preview.filePath)
    : undefined;

  const viewArtifact = useMemo<ArtifactMeta>(
    () => ({
      id: `ephemeral:${preview.filePath}`,
      workspaceId,
      sessionId: '',
      kind: preview.kind,
      title: preview.title,
      sourcePath: preview.filePath,
      mimeType: preview.mimeType,
      sizeBytes: preview.sizeBytes,
      rawUrl: daemonClient.resolveAssetUrl(preview.rawUrl),
      ...(preview.contentUrl ? { contentUrl: preview.contentUrl } : {}),
      ...(resolvedPreviewUrl ? { previewUrl: resolvedPreviewUrl } : {}),
      createdAt: 0,
      updatedAt: 0,
    }),
    [preview, resolvedPreviewUrl, workspaceId],
  );
  const imageDelivery = useMemo(
    () =>
      preview.kind === 'image'
        ? resolveRemoteDetailImageUrl(
            preview.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: isRemoteMediaMode(),
              width: getCurrentDetailImageWidth(false),
              mimeType: preview.mimeType,
            },
          )
        : undefined,
    [preview.kind, preview.mimeType, preview.rawUrl],
  );
  const videoDelivery = useMemo(
    () =>
      preview.kind === 'video'
        ? resolveVideoDelivery(
            preview.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: isRemoteMediaMode(),
              mediaCapabilities,
              getMediaMeta: (urlPath, signal) => daemonClient.getArtifactMediaMeta(urlPath, signal),
            },
          )
        : undefined,
    [mediaCapabilities, preview.kind, preview.rawUrl],
  );
  const htmlSource = useMemo(
    () => ({
      kind: 'ephemeral_html' as const,
      sourceKey: `ephemeral:${preview.filePath}`,
      title: preview.title,
      filePath: preview.filePath,
    }),
    [preview.filePath, preview.title],
  );
  const iframeAnnotator = useHtmlIframeAnnotator();
  const webAnnotation = useWebAnnotationSurface({
    workspaceKey: workspaceId,
    source: htmlSource,
    transport: iframeAnnotator.transport,
    isActive: isActive && viewArtifact.kind === 'html' && bodyReady,
    syncToken: resolvedPreviewUrl ?? preview.filePath,
  });

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        className={cn(
          'flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-2.5',
          isDesktop &&
            'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          needsTrafficLightInset && 'pl-[62px]',
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <RightDrawerExpandButton />
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="返回画布"
                onClick={onBack}
                className="shrink-0 text-secondary-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              返回画布
            </TooltipContent>
          </Tooltip>

          <ArtifactTypeIcon kind={preview.kind} />
          <div className="flex min-w-0 flex-1 items-center">
            <LocalFileTrigger
              displayPath={preview.filePath}
              side="bottom"
              onRevealInFinder={handleReveal}
            >
              <span className="desktop-no-drag max-w-full truncate text-[12.5px] font-medium text-foreground">
                {preview.title}
              </span>
            </LocalFileTrigger>
          </div>
        </div>
      </div>

      {viewArtifact.kind === 'html' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {bodyReady ? (
            <SandboxedHtmlFrame
              artifact={viewArtifact}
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
                <WebAnnotationHeaderControls
                  annotateMode={webAnnotation.annotateMode}
                  annotationCount={webAnnotation.sourceCommentCount}
                  onToggleMode={webAnnotation.toggleAnnotateMode}
                  onClearAll={webAnnotation.clearSourceAnnotations}
                />
              }
            />
          ) : (
            <div className="px-5 py-4">
              <PreviewBodySkeleton />
            </div>
          )}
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
      ) : viewArtifact.kind === 'markdown' ? (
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
      ) : viewArtifact.kind === 'image' ? (
        <ImageArtifactView
          artifact={viewArtifact}
          previewUrl={imageDelivery?.previewUrl}
          sizeBytes={preview.sizeBytes}
          allowLoadOriginal={Boolean(imageDelivery?.allowLoadOriginal)}
          fillHeight
          framed={false}
          onPreview={setLightboxArtifact}
        />
      ) : viewArtifact.kind === 'video' ? (
        <VideoArtifactView
          artifact={viewArtifact}
          isRemote={videoDelivery?.isRemote}
          posterUrl={videoDelivery?.posterUrl}
          previewStreamUrl={videoDelivery?.previewStreamUrl}
          sizeBytes={preview.sizeBytes}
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
