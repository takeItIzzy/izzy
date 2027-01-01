import { useRef } from 'react';
import type { ArtifactMediaMetaResponse } from '@izzy/shared';
import { ChevronRight, PanelRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';
import { useNearViewport } from '@/lib/useNearViewport';
import { ArtifactTypeIcon } from './ArtifactTypeIcon';
import { LocalFileContextMenu, LocalPathTooltip } from './LocalFileTrigger';
import { ImageArtifactView, VideoArtifactView } from './MediaArtifactViews';
import type { LightboxItem } from './MediaLightbox';

export type MediaPreviewKind = 'image' | 'video';
export type MediaPreviewStatus = 'ready' | 'resolving' | 'error';
export type MediaPreviewOpenActionVariant = 'drawer' | 'preview';

export interface MediaPreviewCardProps {
  readonly kind: MediaPreviewKind;
  readonly title: string;
  readonly url?: string;
  readonly previewUrl?: string;
  readonly lightboxPreviewUrl?: string;
  readonly sizeBytes?: number;
  readonly allowLoadOriginal?: boolean;
  readonly isRemote?: boolean;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly durationSec?: number;
  readonly previewSizeBytes?: number;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly status?: MediaPreviewStatus;
  readonly compact?: boolean;
  readonly displayPath?: string;
  readonly archivedHint?: string;
  readonly onRevealInFinder?: () => void;
  readonly onPreview?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly openActionVariant?: MediaPreviewOpenActionVariant;
  readonly onOpenPreview?: () => void;
}

/**
 * Unified container card for inline and artifact-drawer image/video previews.
 */
export function MediaPreviewCard({
  kind,
  title,
  url,
  previewUrl,
  lightboxPreviewUrl,
  sizeBytes,
  allowLoadOriginal,
  isRemote,
  posterUrl,
  previewStreamUrl,
  durationSec,
  previewSizeBytes,
  fetchMediaMeta,
  status = 'ready',
  compact = true,
  displayPath,
  archivedHint,
  onRevealInFinder,
  onPreview,
  openActionVariant = 'drawer',
  onOpenPreview,
}: MediaPreviewCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const isNearViewport = useNearViewport(cardRef, { rootMargin: '300px 0px', once: true });
  const sizeLabel = sizeBytes !== undefined ? formatFileSize(sizeBytes) : null;

  return (
    <div
      ref={cardRef}
      className="my-2 overflow-hidden rounded-2xl border border-border shadow-card"
    >
      <LocalFileContextMenu onRevealInFinder={onRevealInFinder}>
        <div className="flex min-h-10 select-none items-center justify-between gap-2 border-b border-border bg-card px-3.5 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <ArtifactTypeIcon kind={kind} />
            <LocalPathTooltip displayPath={displayPath} statusHint={archivedHint}>
              <span className="min-w-0 overflow-x-clip overflow-y-visible text-ellipsis whitespace-nowrap text-[12.5px] leading-5 font-medium text-foreground [text-box:trim-both_cap_alphabetic]">
                {title}
              </span>
            </LocalPathTooltip>
            {sizeLabel ? (
              <span className="shrink-0 font-mono text-[11px] leading-none text-muted-foreground tabular-nums [text-box:trim-both_cap_alphabetic]">
                {sizeLabel}
              </span>
            ) : null}
          </div>
          {onOpenPreview ? (
            openActionVariant === 'preview' ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                title="打开预览"
                aria-label="打开预览"
                onClick={onOpenPreview}
                className="touch-manipulation text-muted-foreground hover:text-foreground"
              >
                <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                title="在右侧预览"
                aria-label="在右侧预览"
                onClick={onOpenPreview}
                className="text-muted-foreground hover:text-foreground"
              >
                <PanelRight className="size-3.5" />
              </Button>
            )
          ) : null}
        </div>
      </LocalFileContextMenu>

      {status === 'resolving' ? (
        <div className="flex h-[180px] items-center justify-center bg-background text-[12px] text-muted-foreground">
          加载中...
        </div>
      ) : status === 'error' || !url ? (
        <div className="flex items-center gap-2 bg-background px-3.5 py-4 text-[12px] text-muted-foreground">
          <ArtifactTypeIcon kind={kind} />
          <span className="truncate">{title}</span>
        </div>
      ) : kind === 'image' ? (
        <ImageArtifactView
          artifact={{ title, rawUrl: url }}
          previewUrl={previewUrl}
          lightboxPreviewUrl={lightboxPreviewUrl}
          sizeBytes={sizeBytes}
          allowLoadOriginal={allowLoadOriginal}
          compact={compact}
          framed={false}
          onPreview={onPreview}
        />
      ) : (
        <VideoArtifactView
          artifact={{ title, rawUrl: url, sizeBytes }}
          active={isRemote && isNearViewport ? true : undefined}
          isRemote={isRemote}
          posterUrl={posterUrl}
          previewStreamUrl={previewStreamUrl}
          sizeBytes={sizeBytes}
          durationSec={durationSec}
          previewSizeBytes={previewSizeBytes}
          fetchMediaMeta={fetchMediaMeta}
          compact={compact}
          framed={false}
          autoPlay={false}
        />
      )}
    </div>
  );
}
