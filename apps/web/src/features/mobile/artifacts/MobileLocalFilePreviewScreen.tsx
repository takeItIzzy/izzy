import { useEffect, useMemo, useState } from 'react';
import type {
  ArtifactMediaMetaResponse,
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  LocalPreviewContentResponse,
} from '@izzy/shared';
import { ChevronLeft, ExternalLink } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { openExternalUrl } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import type { MarkdownMediaAdapter } from '@/components/patterns/MarkdownProse';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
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
  readonly errorMessage?: string;
  readonly theme?: 'light' | 'dark';
  readonly rawUrl?: string;
  readonly previewUrl?: string;
  readonly imageDisplayUrl?: string;
  readonly allowLoadOriginal?: boolean;
  readonly isRemote?: boolean;
  readonly posterUrl?: string;
  readonly previewStreamUrl?: string;
  readonly durationSec?: number;
  readonly previewSizeBytes?: number;
  readonly fetchMediaMeta?: (signal: AbortSignal) => Promise<ArtifactMediaMetaResponse | null>;
  readonly mediaAdapter?: MarkdownMediaAdapter;
  readonly onPreviewImage?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onOpenHtmlInSafari?: (url: string) => void;
}

const NOOP_MEDIA_ADAPTER: MarkdownMediaAdapter = {
  resolveMedia: () => null,
  onPreviewImage: () => {},
};
const NOOP_PREVIEW_IMAGE = () => {};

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

/** Pure presentational shell for mobile read-only local file previews. */
export function MobileLocalFilePreviewView({
  workspaceId,
  preview,
  onBack,
  status = 'ready',
  content,
  errorMessage,
  theme = 'light',
  rawUrl,
  previewUrl,
  mediaAdapter = NOOP_MEDIA_ADAPTER,
  onPreviewImage = NOOP_PREVIEW_IMAGE,
  onOpenHtmlInSafari,
  ...mediaProps
}: MobileLocalFilePreviewScreenProps) {
  const resolvedRawUrl = rawUrl ?? preview.rawUrl;
  const resolvedPreviewUrl =
    preview.kind === 'html' ? (previewUrl ?? preview.previewUrl) : undefined;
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
      {preview.kind === 'html' && status !== 'error' ? (
        <div className="flex shrink-0 items-center justify-end gap-2 border-b border-border/60 px-3 py-1.5">
          <Button
            type="button"
            variant="surface"
            size="xs"
            onClick={() => {
              const target = resolveHtmlBrowserOpenUrl(resolvedPreviewUrl ?? resolvedRawUrl);
              if (target) onOpenHtmlInSafari?.(target);
            }}
            className="h-7 shrink-0 gap-1 rounded-lg px-2.5 text-[11.5px] touch-manipulation"
          >
            <ExternalLink className="size-3" />
            <span>在 Safari 中打开</span>
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2.5 pb-[max(12px,env(safe-area-inset-bottom,0px))]">
        {status === 'loading' ? (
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
        ) : status === 'error' ? (
          <div
            data-local-preview-state="error"
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card"
          >
            <ResourceState
              icon={<ArtifactTypeIcon kind={preview.kind} className="size-7" />}
              title={preview.title}
              description={errorMessage ?? '预览已失效，请重新打开'}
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
              {...mediaProps}
              workspaceId={workspaceId}
              artifact={viewArtifact}
              rawUrl={resolvedRawUrl}
              previewUrl={resolvedPreviewUrl}
              isActive
              annotatable={false}
              theme={theme}
              content={content}
              mediaAdapter={mediaAdapter}
              onPreviewImage={onPreviewImage}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** Mobile read-only screen for ephemeral local file previews. */
export function MobileLocalFilePreviewScreen(props: MobileLocalFilePreviewScreenProps) {
  const { workspaceId, preview } = props;
  const storeTheme = useWorkbenchStore((s) => s.theme);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);
  const workspaceMediaAdapter = useWorkspaceMediaAdapter({ workspaceId, readOnly: true });
  const [fetchState, setFetchState] = useState<LocalFilePreviewFetchState | null>(null);

  const resolvedRawUrl = props.rawUrl ?? daemonClient.resolveAssetUrl(preview.rawUrl);
  const resolvedPreviewUrl = useMemo(
    () =>
      preview.kind === 'html'
        ? (props.previewUrl ??
          (preview.previewUrl ? daemonClient.resolveAssetUrl(preview.previewUrl) : undefined))
        : undefined,
    [preview.kind, preview.previewUrl, props.previewUrl],
  );
  const contentUrl = preview.contentUrl;
  const needsTextFetch = Boolean(
    contentUrl && (preview.kind === 'markdown' || (preview.kind === 'html' && !resolvedPreviewUrl)),
  );
  const shouldFetch = needsTextFetch && props.status === undefined && props.content === undefined;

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

  const matchedFetch = contentUrl && fetchState?.url === contentUrl ? fetchState : null;
  const effectiveStatus: MobileLocalFilePreviewStatus =
    props.status ??
    (props.content !== undefined
      ? 'ready'
      : needsTextFetch
        ? (matchedFetch?.status ?? 'loading')
        : 'ready');
  const effectiveContent =
    props.content ?? (matchedFetch?.status === 'ready' ? matchedFetch.content : undefined);
  const effectiveErrorMessage =
    props.errorMessage ?? (matchedFetch?.status === 'error' ? matchedFetch.message : undefined);

  return (
    <MobileLocalFilePreviewView
      {...props}
      status={effectiveStatus}
      content={effectiveContent}
      errorMessage={effectiveErrorMessage}
      theme={props.theme ?? storeTheme}
      rawUrl={resolvedRawUrl}
      previewUrl={resolvedPreviewUrl}
      imageDisplayUrl={props.imageDisplayUrl ?? imageDelivery?.previewUrl}
      allowLoadOriginal={props.allowLoadOriginal ?? Boolean(imageDelivery?.allowLoadOriginal)}
      isRemote={props.isRemote ?? videoDelivery?.isRemote}
      posterUrl={props.posterUrl ?? videoDelivery?.posterUrl}
      previewStreamUrl={props.previewStreamUrl ?? videoDelivery?.previewStreamUrl}
      fetchMediaMeta={props.fetchMediaMeta ?? videoDelivery?.fetchMediaMeta}
      mediaAdapter={props.mediaAdapter ?? workspaceMediaAdapter}
      onPreviewImage={props.onPreviewImage ?? setLightboxArtifact}
      onOpenHtmlInSafari={props.onOpenHtmlInSafari ?? openExternalUrl}
    />
  );
}
