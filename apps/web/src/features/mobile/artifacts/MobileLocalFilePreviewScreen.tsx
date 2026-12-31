import { useEffect, useMemo, useState } from 'react';
import type {
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  LocalPreviewContentResponse,
} from '@izzy/shared';
import { ChevronLeft, ExternalLink } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { openExternalUrl } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { ResourceState } from '@/components/patterns/ResourceState';
import { resolveHtmlBrowserOpenUrl } from '@/components/patterns/SandboxedHtmlFrame';
import { Button } from '@/components/ui/button';
import { useWorkspaceMediaAdapter } from '@/features/artifacts/useWorkspaceMediaAdapter';
import { formatFileSize } from '@/lib/attachments';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
} from '@/lib/mediaDelivery';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileArtifactSlide } from './MobileArtifactSlide';

export type MobileLocalFilePreviewStatus = 'ready' | 'loading' | 'error';

export type LocalFilePreviewFetchState =
  | { readonly url: string; readonly status: 'ready'; readonly content: string }
  | { readonly url: string; readonly status: 'error'; readonly message: string };

export interface MobileLocalFilePreviewScreenProps {
  readonly workspaceId: string;
  readonly preview: LocalFilePreviewDescriptor;
  readonly onBack: () => void;
  readonly status?: MobileLocalFilePreviewStatus;
  readonly content?: string;
}

export async function loadLocalFilePreviewContent(
  contentUrl: string,
  isCancelled: () => boolean,
): Promise<LocalFilePreviewFetchState | null> {
  try {
    const res = await daemonClient.requestJson<LocalPreviewContentResponse>(contentUrl);
    if (isCancelled()) return null;
    return { url: contentUrl, status: 'ready', content: res.content };
  } catch {
    if (isCancelled()) return null;
    return { url: contentUrl, status: 'error', message: '预览已失效，请重新打开' };
  }
}

/** Mobile read-only screen for ephemeral local file previews. */
export function MobileLocalFilePreviewScreen({
  workspaceId,
  preview,
  onBack,
  status,
  content,
}: MobileLocalFilePreviewScreenProps) {
  const theme = useWorkbenchStore((s) => s.theme);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);
  const mediaAdapter = useWorkspaceMediaAdapter({ workspaceId, readOnly: true });
  const [fetchState, setFetchState] = useState<LocalFilePreviewFetchState | null>(null);

  const resolvedRawUrl = daemonClient.resolveAssetUrl(preview.rawUrl);
  const resolvedPreviewUrl = useMemo(
    () =>
      preview.kind === 'html' && preview.previewUrl
        ? daemonClient.resolveAssetUrl(preview.previewUrl)
        : undefined,
    [preview.kind, preview.previewUrl],
  );
  const contentUrl = preview.contentUrl;
  const needsTextFetch = Boolean(
    contentUrl && (preview.kind === 'markdown' || (preview.kind === 'html' && !resolvedPreviewUrl)),
  );
  const shouldFetch = needsTextFetch && status === undefined && content === undefined;

  useEffect(() => {
    if (!shouldFetch || !contentUrl) return;
    let cancelled = false;
    void loadLocalFilePreviewContent(contentUrl, () => cancelled).then((next) => {
      if (next) setFetchState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [contentUrl, shouldFetch]);

  const remoteMedia = isRemoteMediaMode();
  const imageDelivery = useMemo(
    () =>
      preview.kind === 'image'
        ? resolveRemoteDetailImageUrl(
            preview.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: remoteMedia,
              width: getCurrentDetailImageWidth(true),
              mimeType: preview.mimeType,
            },
          )
        : undefined,
    [preview.kind, preview.mimeType, preview.rawUrl, remoteMedia],
  );
  const videoDelivery = useMemo(
    () =>
      preview.kind === 'video'
        ? resolveVideoDelivery(
            preview.rawUrl,
            (path, opts) => daemonClient.resolveAssetUrl(path, opts),
            {
              isRemote: remoteMedia,
              mediaCapabilities,
              getMediaMeta: (urlPath, signal) => daemonClient.getArtifactMediaMeta(urlPath, signal),
            },
          )
        : undefined,
    [mediaCapabilities, preview.kind, preview.rawUrl, remoteMedia],
  );

  const viewArtifact = useMemo<ArtifactMeta>(
    () => ({
      id: `local:${preview.filePath}`,
      workspaceId,
      sessionId: '',
      kind: preview.kind,
      title: preview.title,
      sourcePath: preview.filePath,
      mimeType: preview.mimeType,
      sizeBytes: preview.sizeBytes,
      rawUrl: resolvedRawUrl,
      ...(preview.contentUrl ? { contentUrl: preview.contentUrl } : {}),
      ...(resolvedPreviewUrl ? { previewUrl: resolvedPreviewUrl } : {}),
      createdAt: 0,
      updatedAt: 0,
    }),
    [preview, resolvedPreviewUrl, resolvedRawUrl, workspaceId],
  );

  const matchedFetch = contentUrl && fetchState?.url === contentUrl ? fetchState : null;
  const effectiveStatus: MobileLocalFilePreviewStatus =
    status ??
    (content !== undefined
      ? 'ready'
      : needsTextFetch
        ? (matchedFetch?.status ?? 'loading')
        : 'ready');
  const effectiveContent =
    content ?? (matchedFetch?.status === 'ready' ? matchedFetch.content : undefined);
  const effectiveErrorMessage =
    matchedFetch?.status === 'error' ? matchedFetch.message : '预览已失效，请重新打开';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-circle"
          aria-label="返回"
          onClick={onBack}
          className="size-10 touch-manipulation"
        >
          <ChevronLeft className="size-5" />
        </Button>
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <ArtifactTypeIcon kind={preview.kind} className="size-3.5 shrink-0" />
            <span className="truncate text-[14px] font-semibold text-foreground">
              {preview.title}
            </span>
          </div>
          <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
            {formatFileSize(preview.sizeBytes)}
          </div>
        </div>
      </header>
      {preview.kind === 'html' && effectiveStatus !== 'error' ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-b border-border/60 px-3 py-1.5">
          <Button
            type="button"
            variant="surface"
            size="xs"
            onClick={() => {
              const target = resolveHtmlBrowserOpenUrl(resolvedPreviewUrl ?? resolvedRawUrl);
              if (target) openExternalUrl(target);
            }}
            className="h-7 shrink-0 gap-1 rounded-lg px-2.5 text-[11.5px] touch-manipulation"
          >
            <ExternalLink className="size-3" />
            <span>在 Safari 中打开</span>
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2.5 pb-[max(12px,env(safe-area-inset-bottom,0px))]">
        {effectiveStatus === 'loading' ? (
          <div
            role="status"
            aria-label="正在加载预览"
            data-local-preview-state="loading"
            className="flex min-h-0 flex-1 flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-card"
          >
            <div className="h-5 w-2/5 rounded-md bg-muted motion-safe:animate-pulse" />
            <div className="h-3.5 w-full rounded bg-muted/80 motion-safe:animate-pulse" />
            <div className="h-3.5 w-11/12 rounded bg-muted/80 motion-safe:animate-pulse" />
            <div className="h-3.5 w-4/5 rounded bg-muted/65 motion-safe:animate-pulse" />
          </div>
        ) : effectiveStatus === 'error' ? (
          <div
            data-local-preview-state="error"
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card"
          >
            <ResourceState
              icon={<ArtifactTypeIcon kind={preview.kind} className="size-7" />}
              title={preview.title}
              description={effectiveErrorMessage}
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onBack}
                  className="touch-manipulation"
                >
                  返回
                </Button>
              }
            />
          </div>
        ) : (
          <div data-local-preview-state="ready" className="flex min-h-0 flex-1 flex-col">
            <MobileArtifactSlide
              workspaceId={workspaceId}
              artifact={viewArtifact}
              rawUrl={resolvedRawUrl}
              previewUrl={resolvedPreviewUrl}
              imageDisplayUrl={imageDelivery?.previewUrl}
              allowLoadOriginal={Boolean(imageDelivery?.allowLoadOriginal)}
              isRemote={videoDelivery?.isRemote}
              posterUrl={videoDelivery?.posterUrl}
              previewStreamUrl={videoDelivery?.previewStreamUrl}
              fetchMediaMeta={videoDelivery?.fetchMediaMeta}
              isActive
              annotatable={false}
              theme={theme}
              content={effectiveContent}
              mediaAdapter={mediaAdapter}
              onPreviewImage={setLightboxArtifact}
            />
          </div>
        )}
      </div>
    </div>
  );
}
