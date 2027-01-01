import { createContext, useContext, useEffect, type ComponentProps, type ReactNode } from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import type { Components } from 'react-markdown';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import styles from '../MarkdownProse.module.css';
import { LocalFileTrigger } from '../LocalFileTrigger';
import { MediaPreviewCard } from '../MediaPreviewCard';
import {
  extractReactNodeText,
  hastParagraphHasBlockMedia,
  inferMediaKindFromTarget,
  type MarkdownMediaAdapter,
  type ResolvedMarkdownMedia,
} from './markdownMediaTypes';
import { MermaidBlock } from './MermaidBlock';
import { ShikiCodeBlock } from './ShikiCodeBlock';

export interface MarkdownRenderContextValue {
  readonly theme: 'light' | 'dark';
  readonly lightweight: boolean;
  readonly mediaAdapter?: MarkdownMediaAdapter;
  readonly openUrl?: (url: string) => void;
  readonly openExternalUrl?: (url: string) => void;
}

export const MarkdownRenderContext = createContext<MarkdownRenderContextValue>({
  theme: 'light',
  lightweight: false,
});

export function shouldOpenMarkdownLinkInApp(
  event: Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'button'>,
  hasCollapsedSelection: boolean,
): boolean {
  return (
    hasCollapsedSelection &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function MarkdownMediaBlock({
  rawTarget,
  label,
  media,
  mediaAdapter,
}: {
  readonly rawTarget: string;
  readonly label?: string;
  readonly media: ResolvedMarkdownMedia;
  readonly mediaAdapter?: MarkdownMediaAdapter;
}) {
  useEffect(() => {
    if (media.status === 'resolving') {
      mediaAdapter?.ensureResolved?.(rawTarget, label);
    }
  }, [label, media.status, mediaAdapter, rawTarget]);

  const cardStatus =
    media.status === 'ready' ? 'ready' : media.status === 'resolving' ? 'resolving' : 'error';
  const handleReveal =
    media.artifactId && mediaAdapter?.onRevealArtifact
      ? () => mediaAdapter.onRevealArtifact?.(media.artifactId!)
      : media.displayPath && mediaAdapter?.onRevealLocalTarget
        ? () => mediaAdapter.onRevealLocalTarget?.(rawTarget)
        : undefined;

  return (
    <MediaPreviewCard
      kind={media.kind}
      title={media.title}
      url={media.url}
      previewUrl={media.previewUrl}
      lightboxPreviewUrl={media.lightboxPreviewUrl}
      sizeBytes={media.sizeBytes}
      isRemote={media.isRemote}
      posterUrl={media.posterUrl}
      previewStreamUrl={media.previewStreamUrl}
      durationSec={media.durationSec}
      previewSizeBytes={media.previewSizeBytes}
      fetchMediaMeta={media.fetchMediaMeta}
      status={cardStatus}
      compact
      displayPath={media.displayPath}
      archivedHint={media.archivedHint}
      onRevealInFinder={handleReveal}
      onPreview={mediaAdapter?.onPreviewImage}
      openActionVariant={mediaAdapter?.openActionVariant}
      onOpenPreview={
        media.artifactId && mediaAdapter?.onOpenArtifact
          ? () => mediaAdapter.onOpenArtifact?.(media.artifactId!)
          : undefined
      }
    />
  );
}

function resolveRemoteFallback(rawTarget: string, label?: string): ResolvedMarkdownMedia | null {
  if (!/^https?:\/\//i.test(rawTarget)) return null;
  const kind = inferMediaKindFromTarget(rawTarget);
  if (!kind) return null;
  return {
    kind,
    title: label?.trim() || rawTarget,
    url: rawTarget,
    status: 'ready',
  };
}

function MarkdownHttpLink({
  href,
  children,
  onOpenUrl,
  onOpenExternalUrl,
}: {
  readonly href: string;
  readonly children: ReactNode;
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
}) {
  const anchor = (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={
        onOpenUrl
          ? (e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                return;
              }
              const sel = window.getSelection();
              const hasCollapsedSelection = !sel || sel.isCollapsed;
              if (!shouldOpenMarkdownLinkInApp(e.nativeEvent, hasCollapsedSelection)) {
                e.preventDefault();
                return;
              }
              e.preventDefault();
              e.stopPropagation();
              onOpenUrl(href);
            }
          : undefined
      }
    >
      {children}
    </a>
  );

  if (!onOpenUrl && !onOpenExternalUrl) {
    return anchor;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{anchor}</ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-[11rem]"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      >
        {onOpenExternalUrl ? (
          <ContextMenuItem onSelect={() => onOpenExternalUrl(href)}>
            <ExternalLink className="text-muted-foreground" />
            <span>用默认浏览器打开</span>
          </ContextMenuItem>
        ) : null}
        {onOpenUrl ? (
          <ContextMenuItem onSelect={() => onOpenUrl(href)}>
            <Globe className="text-muted-foreground" />
            <span>用内置浏览器打开</span>
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function MarkdownCode({ className: codeClassName, children, ...props }: ComponentProps<'code'>) {
  const { lightweight, theme } = useContext(MarkdownRenderContext);
  const match = /language-([\w-]+)/.exec(codeClassName || '');
  const rawText = Array.isArray(children)
    ? children.map((c) => (typeof c === 'string' ? c : '')).join('')
    : typeof children === 'string'
      ? children
      : '';
  const text = rawText.replace(/\n$/, '');
  const isBlock = Boolean(match) || text.includes('\n');

  if (!isBlock) {
    return (
      <code className={codeClassName} {...props}>
        {children}
      </code>
    );
  }

  if (lightweight) {
    return (
      <pre className="my-1.5 overflow-hidden rounded-lg bg-background p-2 font-mono text-[11px] leading-snug text-foreground">
        <code>{text}</code>
      </pre>
    );
  }

  const lang = match?.[1] ?? 'text';
  if (lang === 'mermaid') {
    return <MermaidBlock chart={text} theme={theme} />;
  }

  return <ShikiCodeBlock code={text} lang={lang} theme={theme} />;
}

function MarkdownPre({ children }: ComponentProps<'pre'>) {
  return <>{children}</>;
}

function MarkdownTable({
  node: _node,
  children,
  ...props
}: ComponentProps<'table'> & { readonly node?: unknown }) {
  return (
    <div className={styles.tableWrap}>
      <table {...props}>{children}</table>
    </div>
  );
}

function MarkdownParagraph({
  node,
  children,
}: ComponentProps<'p'> & { readonly node?: Parameters<typeof hastParagraphHasBlockMedia>[0] }) {
  const { mediaAdapter } = useContext(MarkdownRenderContext);
  if (hastParagraphHasBlockMedia(node, mediaAdapter)) {
    return <div className={styles.paragraphBlock}>{children}</div>;
  }
  return <p>{children}</p>;
}

function MarkdownImage({ src, alt }: ComponentProps<'img'>) {
  const { mediaAdapter } = useContext(MarkdownRenderContext);
  const rawTarget = typeof src === 'string' ? src : '';
  if (!rawTarget) return null;

  const resolved = mediaAdapter?.resolveMedia(rawTarget, alt) ??
    resolveRemoteFallback(rawTarget, alt) ?? {
      kind: 'image' as const,
      title: alt?.trim() || rawTarget,
      status: 'unresolved' as const,
    };

  return (
    <MarkdownMediaBlock
      rawTarget={rawTarget}
      label={alt}
      media={resolved}
      mediaAdapter={mediaAdapter}
    />
  );
}

function MarkdownAnchor({ href, children }: ComponentProps<'a'>) {
  const { mediaAdapter, openUrl, openExternalUrl } = useContext(MarkdownRenderContext);
  const rawTarget = typeof href === 'string' ? href : '';
  if (!rawTarget) {
    return <span>{children}</span>;
  }

  const label = extractReactNodeText(children).trim();
  const resolvedMedia =
    mediaAdapter?.resolveMedia(rawTarget, label) ?? resolveRemoteFallback(rawTarget, label);
  if (resolvedMedia && resolvedMedia.status !== 'unresolved') {
    return (
      <MarkdownMediaBlock
        rawTarget={rawTarget}
        label={label}
        media={resolvedMedia}
        mediaAdapter={mediaAdapter}
      />
    );
  }

  const artifactLink = mediaAdapter?.resolveArtifactLink?.(rawTarget);
  if (artifactLink && mediaAdapter?.onOpenArtifact) {
    return (
      <LocalFileTrigger
        displayPath={artifactLink.displayPath}
        statusHint={artifactLink.archivedHint}
        onRevealInFinder={
          mediaAdapter.onRevealArtifact
            ? () => mediaAdapter.onRevealArtifact?.(artifactLink.artifactId)
            : undefined
        }
      >
        <a
          href={rawTarget}
          onClick={(e) => {
            e.preventDefault();
            mediaAdapter.onOpenArtifact?.(artifactLink.artifactId);
          }}
        >
          {children}
        </a>
      </LocalFileTrigger>
    );
  }

  if (/^https?:\/\//i.test(rawTarget)) {
    return (
      <MarkdownHttpLink href={rawTarget} onOpenUrl={openUrl} onOpenExternalUrl={openExternalUrl}>
        {children}
      </MarkdownHttpLink>
    );
  }

  const localFileLink = mediaAdapter?.resolveLocalFileLink?.(rawTarget);
  if (localFileLink) {
    return (
      <LocalFileTrigger
        displayPath={localFileLink.displayPath}
        statusHint={localFileLink.archivedHint}
        onRevealInFinder={
          mediaAdapter?.onRevealLocalTarget
            ? () => mediaAdapter.onRevealLocalTarget?.(localFileLink.rawTarget)
            : undefined
        }
      >
        <a
          href={rawTarget}
          onClick={(e) => {
            e.preventDefault();
            mediaAdapter?.onOpenLocalTarget?.(localFileLink.rawTarget);
          }}
        >
          {children}
        </a>
      </LocalFileTrigger>
    );
  }

  return (
    <a
      href={rawTarget}
      onClick={(e) => {
        e.preventDefault();
      }}
    >
      {children}
    </a>
  );
}

/**
 * Module-scoped stable component map so `react-markdown` never unmounts/remounts
 * DOM subtrees when callbacks, theme, or mediaAdapter references change.
 */
export const MARKDOWN_COMPONENTS: Components = {
  code: MarkdownCode,
  pre: MarkdownPre,
  table: MarkdownTable,
  p: MarkdownParagraph,
  img: MarkdownImage,
  a: MarkdownAnchor,
};
