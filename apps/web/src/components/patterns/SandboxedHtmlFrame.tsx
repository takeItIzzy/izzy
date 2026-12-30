import { useState, type ReactNode, type Ref } from 'react';
import type { ArtifactMeta } from '@izzy/shared';
import { ExternalLink, Monitor, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { SegmentedTabButton, SegmentedTabsGroup } from './SegmentedTabs';

export interface SandboxedHtmlFrameProps {
  artifact: ArtifactMeta & { content?: string };
  previewUrl?: string;
  content?: string;
  heightClass?: string;
  fillHeight?: boolean;
  framed?: boolean;
  showHeader?: boolean;
  onOpenInBrowser?: (url: string) => void;
  /** Optional generic toolbar controls rendered on the right side of the preview header. */
  headerExtraActions?: ReactNode;
  /** Optional pure transform applied to `srcDoc` HTML without altering the iframe mount key. */
  transformSrcDoc?: (html: string) => string;
  /** Optional pure transform applied to `previewUrl` without altering the iframe mount key. */
  transformPreviewUrl?: (url: string) => string;
  /** Optional ref to the rendered preview `<iframe>` element. */
  iframeRef?: Ref<HTMLIFrameElement>;
  /** Called when the preview `<iframe>` finishes loading. */
  onIframeLoad?: (iframe: HTMLIFrameElement) => void;
}

/**
 * Returns the direct HTTP preview/snapshot URL for opening in the built-in browser when available.
 */
export function resolveHtmlBrowserOpenUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (
    rawUrl.startsWith('/preview/') &&
    typeof window !== 'undefined' &&
    window.location?.origin &&
    /^https?:\/\//i.test(window.location.origin)
  ) {
    return `${window.location.origin}${rawUrl}`;
  }
  return null;
}

/**
 * Opens an HTML artifact inside the built-in browser using its direct HTTP preview URL when
 * available, falling back to an in-memory Blob URL for inline `srcDoc` artifacts.
 */
export function openHtmlArtifactInBrowser(
  onOpenInBrowser: (url: string) => void,
  previewUrl: string | undefined,
  rawUrl: string | undefined,
  htmlText: string,
): void {
  const directUrl = resolveHtmlBrowserOpenUrl(previewUrl ?? rawUrl);
  if (directUrl) {
    onOpenInBrowser(directUrl);
    return;
  }
  const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
  onOpenInBrowser(URL.createObjectURL(blob));
}

/**
 * Returns a deterministic mount key once HTML content is ready, preventing in-place `srcdoc`
 * mutations on sandboxed Chromium OOPIFs that can detach layout.
 */
export function buildHtmlIframeKey(
  artifactId: string,
  updatedAt: number,
  content: string | undefined,
): string | null {
  if (content === undefined) return null;
  let hash = 2166136261;
  for (let i = 0; i < content.length; i++) {
    hash ^= content.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${artifactId}:${updatedAt}:${content.length}:${(hash >>> 0).toString(36)}`;
}

/**
 * Sandboxed HTML preview viewer with optional compact viewport/actions header.
 */
export function SandboxedHtmlFrame({
  artifact,
  previewUrl,
  content,
  heightClass = 'h-[360px]',
  fillHeight = false,
  framed = true,
  showHeader = true,
  onOpenInBrowser,
  headerExtraActions,
  transformSrcDoc,
  transformPreviewUrl,
  iframeRef,
  onIframeLoad,
}: SandboxedHtmlFrameProps) {
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const resolvedContent = content !== undefined ? content : artifact.content;
  const htmlText = resolvedContent ?? '';
  const usePreviewUrl = Boolean(previewUrl);
  // Keep mount key derived strictly from the raw source so toolbar transforms never remount the iframe.
  const iframeKey = usePreviewUrl
    ? previewUrl!
    : buildHtmlIframeKey(artifact.id, artifact.updatedAt, resolvedContent);
  const effectivePreviewUrl =
    usePreviewUrl && previewUrl
      ? transformPreviewUrl
        ? transformPreviewUrl(previewUrl)
        : previewUrl
      : undefined;
  const effectiveSrcDoc = !usePreviewUrl
    ? transformSrcDoc
      ? transformSrcDoc(htmlText)
      : htmlText
    : undefined;

  return (
    <div
      className={cn(
        'flex flex-col overflow-clip bg-card',
        framed && 'rounded-xl border border-border',
        fillHeight && 'h-full min-h-0 flex-1',
      )}
    >
      {showHeader ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3 py-1.5">
          <SegmentedTabsGroup size="sm" aria-label="视口宽度" className="rounded-full">
            <SegmentedTabButton
              size="sm"
              iconOnly
              active={viewport === 'desktop'}
              title="桌面视口"
              aria-label="桌面视口"
              onClick={() => setViewport('desktop')}
              className="rounded-full"
            >
              <Monitor className="size-3.5" />
            </SegmentedTabButton>
            <SegmentedTabButton
              size="sm"
              iconOnly
              active={viewport === 'mobile'}
              title="窄屏视口"
              aria-label="窄屏视口"
              onClick={() => setViewport('mobile')}
              className="rounded-full"
            >
              <Smartphone className="size-3.5" />
            </SegmentedTabButton>
          </SegmentedTabsGroup>

          <div className="flex items-center gap-1.5">
            {headerExtraActions}

            {headerExtraActions && onOpenInBrowser ? (
              <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
            ) : null}

            {onOpenInBrowser ? (
              <Button
                variant="outline"
                size="icon-xs"
                title="内置浏览器打开"
                aria-label="内置浏览器打开"
                onClick={() =>
                  openHtmlArtifactInBrowser(onOpenInBrowser, previewUrl, artifact.rawUrl, htmlText)
                }
                className="size-7 rounded-full border-border bg-card text-secondary-foreground shadow-card hover:bg-accent hover:text-foreground dark:bg-card dark:hover:bg-accent"
              >
                <ExternalLink className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          'flex w-full justify-center bg-background',
          fillHeight
            ? 'min-h-0 flex-1 overflow-auto overscroll-y-contain'
            : cn('overflow-auto', heightClass),
        )}
      >
        {iframeKey === null ? (
          <div className="flex h-full w-full items-center justify-center bg-card text-[12px] text-muted-foreground">
            加载中...
          </div>
        ) : usePreviewUrl ? (
          <iframe
            ref={iframeRef}
            key={iframeKey}
            title={artifact.title}
            sandbox="allow-scripts"
            src={effectivePreviewUrl}
            onLoad={(e) => onIframeLoad?.(e.currentTarget)}
            className={cn(
              'block h-full border-0 bg-card transition-[width] duration-150',
              viewport === 'mobile' ? 'w-[375px] max-w-full border-x border-border' : 'w-full',
            )}
          />
        ) : (
          <iframe
            ref={iframeRef}
            key={iframeKey}
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={effectiveSrcDoc}
            onLoad={(e) => onIframeLoad?.(e.currentTarget)}
            className={cn(
              'block h-full border-0 bg-card transition-[width] duration-150',
              viewport === 'mobile' ? 'w-[375px] max-w-full border-x border-border' : 'w-full',
            )}
          />
        )}
      </div>
    </div>
  );
}
