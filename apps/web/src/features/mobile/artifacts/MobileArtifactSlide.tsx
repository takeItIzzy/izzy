import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArtifactMediaMetaResponse, ArtifactMeta, TextQuoteAnchor } from '@izzy/shared';
import { ImageOff } from 'lucide-react';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { openExternalUrl } from '@/api/desktopBridge';
import { MarkdownProse, type MarkdownMediaAdapter } from '@/components/patterns/MarkdownProse';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { notifyToast } from '@/components/patterns/notifyToast';
import { OriginalImageButton } from '@/components/patterns/OriginalImageButton';
import { SandboxedHtmlFrame } from '@/components/patterns/SandboxedHtmlFrame';
import {
  useOnDemandOriginalImage,
  type OriginalImageStatus,
} from '@/components/patterns/useOnDemandOriginalImage';
import { MediaVideoPlayer, type VideoPlayerUiStateOverride } from '@/components/patterns/video';
import { highlightRegistry } from '@/features/chat/annotations/highlightRegistry';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { formatFileSize } from '@/lib/attachments';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import type { AnchorRectSnapshot } from '@/store/storeTypes';
import { MobileSelectionOverlay } from '../selection/MobileSelectionOverlay';
import { useMobileSelectionEngine } from '../selection/useMobileSelectionEngine';

export interface MobileArtifactSlideProps {
  readonly workspaceId: string;
  readonly artifact: ArtifactMeta;
  readonly rawUrl: string;
  readonly previewUrl?: string;
  readonly imageDisplayUrl?: string;
  readonly allowLoadOriginal?: boolean;
  readonly originalState?: OriginalImageStatus;
  readonly onRequestOriginal?: () => void;
  readonly isRemote?: boolean;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly durationSec?: number;
  readonly previewSizeBytes?: number;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly videoUiStateOverride?: VideoPlayerUiStateOverride;
  readonly isActive: boolean;
  readonly annotatable?: boolean;
  readonly theme: 'light' | 'dark';
  readonly content: string | undefined;
  readonly mediaAdapter: MarkdownMediaAdapter;
  readonly onJumpSession?: (workspaceId: string, sessionId: string) => void;
  readonly onPreviewImage: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onCreateAnnotation?: (
    sessionId: string,
    anchor: TextQuoteAnchor,
    rect: AnchorRectSnapshot,
  ) => void;
}

export function MobileArtifactSlide({
  workspaceId,
  artifact,
  rawUrl,
  previewUrl,
  imageDisplayUrl,
  allowLoadOriginal = false,
  originalState,
  onRequestOriginal,
  isRemote = false,
  posterUrl,
  previewStreamUrl,
  durationSec,
  previewSizeBytes,
  fetchMediaMeta,
  videoUiStateOverride,
  isActive,
  annotatable = true,
  theme,
  content,
  mediaAdapter,
  onJumpSession,
  onPreviewImage,
  onCreateAnnotation,
}: MobileArtifactSlideProps) {
  const nav = useWorkbenchNavigation();
  const handleOpenUrl = useCallback(
    (url: string) => nav.openUrl(url, { workspaceId }),
    [nav, workspaceId],
  );
  const mdHostRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [failedImgUrl, setFailedImgUrl] = useState<string | null>(null);

  const originalImage = useOnDemandOriginalImage({
    previewUrl: imageDisplayUrl,
    originalUrl: rawUrl,
    allowLoadOriginal: Boolean(allowLoadOriginal && artifact.kind === 'image'),
    controlledState: originalState,
    onRequestOriginal,
  });

  const selectionEngine = useMobileSelectionEngine({
    hostRef: mdHostRef,
    enabled: annotatable && isActive && artifact.kind === 'markdown',
  });

  useEffect(() => {
    if (annotatable && !isActive) {
      highlightRegistry.setMobileSelectionRange(null);
    }
  }, [annotatable, isActive]);

  const resolvedArtifact = { ...artifact, rawUrl };

  if (artifact.kind === 'html') {
    if (!isActive) {
      return (
        <div
          data-html-slide-placeholder={artifact.id}
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-border bg-card p-6 text-center shadow-card"
        >
          <ArtifactTypeIcon kind="html" className="size-6" />
          <span className="max-w-full truncate text-[13px] font-medium text-foreground">
            {artifact.title}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
            {formatFileSize(artifact.sizeBytes)}
          </span>
        </div>
      );
    }
    return (
      <SandboxedHtmlFrame
        artifact={resolvedArtifact}
        previewUrl={previewUrl}
        content={content}
        fillHeight
        onOpenInBrowser={openExternalUrl}
      />
    );
  }

  if (artifact.kind === 'markdown') {
    const markdownNode = (
      <MarkdownProse
        content={content ?? ''}
        theme={theme}
        mediaAdapter={mediaAdapter}
        onOpenUrl={handleOpenUrl}
        onOpenExternalUrl={openExternalUrl}
      />
    );
    return (
      <div
        ref={mdHostRef}
        className={cn(
          'relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card',
          annotatable &&
            '[&_[data-annotatable=true]]:select-none [&_[data-annotatable=true]]:[-webkit-touch-callout:none]',
        )}
      >
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain p-4">
          {annotatable ? (
            <div
              data-annotatable="true"
              data-turn-id={artifact.turnId ?? ''}
              data-item-id={`art:${artifact.id}`}
              className="min-w-0"
            >
              {markdownNode}
            </div>
          ) : (
            <div className="min-w-0">{markdownNode}</div>
          )}
        </div>
        {annotatable ? (
          <MobileSelectionOverlay
            selection={isActive ? selectionEngine.selection : null}
            onStartHandleDrag={selectionEngine.startHandleDrag}
            onAnnotate={() => {
              const captured = selectionEngine.captureAnchor();
              selectionEngine.clearSelection();
              if (captured && artifact.turnId) {
                onCreateAnnotation?.(artifact.sessionId, captured.anchor, captured.rect);
                notifyToast('success', '已添加批注');
              }
            }}
            onSideChat={() => {
              selectionEngine.clearSelection();
              onJumpSession?.(workspaceId, artifact.sessionId);
            }}
            onCopy={(quote) => {
              const copyPromise = copyTextToClipboard(quote);
              selectionEngine.clearSelection();
              void copyPromise.then((ok) => {
                notifyToast(ok ? 'success' : 'error', ok ? '已复制' : '复制失败');
              });
            }}
          />
        ) : null}
      </div>
    );
  }

  if (artifact.kind === 'image') {
    const hasImgError = failedImgUrl === originalImage.displayUrl;
    if (hasImgError) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 overflow-hidden rounded-2xl border border-border bg-card p-4 text-[12px] text-muted-foreground shadow-card">
          <ImageOff className="size-4 shrink-0" />
          <span className="truncate">{artifact.title}</span>
        </div>
      );
    }

    const nextPreviewUrl =
      !originalImage.isShowingOriginal && imageDisplayUrl && imageDisplayUrl !== rawUrl
        ? imageDisplayUrl
        : undefined;

    return (
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card p-2 shadow-card">
        <img
          ref={imgRef}
          src={originalImage.displayUrl}
          alt={artifact.title}
          loading={isActive ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={isActive ? undefined : 'low'}
          onError={() => setFailedImgUrl(originalImage.displayUrl)}
          onClick={() => {
            const img = imgRef.current;
            onPreviewImage(
              {
                title: artifact.title,
                url: rawUrl,
                ...(nextPreviewUrl ? { previewUrl: nextPreviewUrl } : {}),
                sizeBytes: artifact.sizeBytes,
                naturalWidth: img?.naturalWidth || undefined,
                naturalHeight: img?.naturalHeight || undefined,
              },
              img,
            );
          }}
          className="max-h-full max-w-full cursor-zoom-in rounded-xl object-contain"
        />
        {originalImage.showOriginalButton ? (
          <div className="absolute top-3 right-3 z-10">
            <OriginalImageButton
              sizeBytes={artifact.sizeBytes}
              loading={originalImage.isLoadingOriginal}
              onClick={originalImage.requestOriginal}
            />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card p-2 shadow-card">
      <MediaVideoPlayer
        src={rawUrl}
        title={artifact.title}
        posterUrl={posterUrl}
        previewStreamUrl={previewStreamUrl}
        isRemote={isRemote}
        sizeBytes={artifact.sizeBytes}
        durationSec={durationSec}
        previewSizeBytes={previewSizeBytes}
        active={isActive}
        autoPlay={false}
        fillHeight
        fetchMediaMeta={fetchMediaMeta}
        uiStateOverride={videoUiStateOverride}
      />
    </div>
  );
}
