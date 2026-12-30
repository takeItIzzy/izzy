import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ExternalLink, Loader2, RotateCw } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRemoteBrowserProxy } from '@/features/browser/useRemoteBrowserProxy';
import { normalizeBrowserUrl } from '@/features/browser/webviewTypes';
import { REMOTE_DEV_SNAPSHOT_HELPER_URL } from '@/features/web-annotations/transports/useBrowserAnnotatorTransport';
import { useHtmlIframeAnnotator } from '@/features/web-annotations/transports/useHtmlIframeAnnotator';
import { useWebAnnotationSurface } from '@/features/web-annotations/useWebAnnotationSurface';
import { WebAnnotationHeaderControls } from '@/features/web-annotations/WebAnnotationHeaderControls';
import { useVisualViewportInset } from '@/lib/visualViewport';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileWebAnnotationBar } from './MobileWebAnnotationBar';
import { MobileWebAnnotationPinSheet } from './MobileWebAnnotationPinSheet';

function formatCompactMobileUrl(raw: string): string {
  return raw.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

export interface MobileBrowserScreenProps {
  readonly workspaceId: string;
  readonly initialUrl?: string;
  readonly onBack: () => void;
}

export function MobileBrowserScreen({ workspaceId, initialUrl, onBack }: MobileBrowserScreenProps) {
  useVisualViewportInset(true);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const storedUrl = useWorkbenchStore((s) => s.browserByWorkspace[workspaceId]?.url);
  const [targetUrl, setTargetUrl] = useState<string>(() => {
    if (initialUrl && initialUrl !== 'about:blank') return initialUrl;
    if (storedUrl && storedUrl !== 'about:blank') return storedUrl;
    return 'about:blank';
  });
  const [liveCanonicalUrl, setLiveCanonicalUrl] = useState<string | null>(null);
  const [inputUrl, setInputUrl] = useState(() => (targetUrl === 'about:blank' ? '' : targetUrl));
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [reloadSeq, setReloadSeq] = useState(0);

  const effectiveCanonicalUrl = liveCanonicalUrl ?? targetUrl;

  const proxy = useRemoteBrowserProxy({
    enabled: true,
    canonicalUrl: targetUrl,
  });
  const { toCanonicalUrl } = proxy;

  const {
    transport: iframeTransport,
    iframeRef: bindIframeRef,
    onIframeLoad,
  } = useHtmlIframeAnnotator({
    supported: Boolean(proxy.proxyOrigin),
    targetOrigin: proxy.proxyOrigin,
    inPageSnapshotHelperUrl: REMOTE_DEV_SNAPSHOT_HELPER_URL,
  });

  useEffect(() => {
    if (!iframeTransport.supported) return;
    return iframeTransport.subscribe((event) => {
      if (event.type !== 'location_changed') return;
      const canonical = toCanonicalUrl(event.url);
      setLiveCanonicalUrl(canonical);
      if (!isInputFocused) {
        setInputUrl(canonical);
      }
    });
  }, [iframeTransport, isInputFocused, toCanonicalUrl]);

  const browserSource = useMemo(
    () => ({
      kind: 'browser' as const,
      sourceKey: `browser:${workspaceId}`,
      url: effectiveCanonicalUrl,
      title: '',
    }),
    [effectiveCanonicalUrl, workspaceId],
  );

  const webAnnotation = useWebAnnotationSurface({
    workspaceKey: workspaceId,
    source: browserSource,
    transport: iframeTransport,
    isActive: true,
    syncToken: `${proxy.proxyOrigin ?? 'none'}:${effectiveCanonicalUrl}:${reloadSeq}`,
    normalizeEventUrl: toCanonicalUrl,
    disableHoverDismiss: true,
  });

  const commitUrl = useCallback(
    (raw: string) => {
      const normalized = normalizeBrowserUrl(raw);
      if (!normalized || normalized === 'about:blank') return;
      setLiveCanonicalUrl(null);
      setTargetUrl(normalized);
      setInputUrl(normalized);
      setIframeLoading(true);
      inputRef.current?.blur();
      useWorkbenchStore.setState((s) => ({
        browserByWorkspace: {
          ...s.browserByWorkspace,
          [workspaceId]: {
            url: normalized,
            history: [normalized],
            historyIndex: 0,
            navSeq: (s.browserByWorkspace[workspaceId]?.navSeq ?? 0) + 1,
          },
        },
      }));
    },
    [workspaceId],
  );

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    commitUrl(inputUrl);
  };

  const handleReload = () => {
    if (proxy.status === 'error') {
      proxy.retry();
      return;
    }
    const frame = iframeRef.current;
    if (!frame) return;
    setIframeLoading(true);
    setReloadSeq((n) => n + 1);
    const fallbackSrc = proxy.status === 'ready' ? proxy.iframeSrc : targetUrl;
    try {
      frame.contentWindow?.location.reload();
    } catch {
      frame.src = fallbackSrc;
    }
  };

  const externalUrl =
    proxy.status === 'ready'
      ? proxy.iframeSrc
      : effectiveCanonicalUrl !== 'about:blank'
        ? effectiveCanonicalUrl
        : null;

  const shouldRenderIframe =
    targetUrl !== 'about:blank' && proxy.status !== 'resolving' && proxy.status !== 'error';

  return (
    <div
      style={{ paddingBottom: 'var(--mobile-kb-inset, 0px)' }}
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border/65 px-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-circle"
          aria-label="返回"
          onClick={onBack}
          className="size-9 shrink-0"
        >
          <ChevronLeft className="size-5" />
        </Button>

        <form className="min-w-0 flex-1" onSubmit={handleSubmit}>
          <Input
            ref={inputRef}
            value={isInputFocused ? inputUrl : formatCompactMobileUrl(inputUrl)}
            onChange={(e) => setInputUrl(e.target.value)}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            placeholder="输入 URL..."
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            className={cn(
              'h-8 rounded-full border-border bg-card px-2.5 font-mono shadow-none focus-visible:border-border-strong',
              isInputFocused ? 'text-[16px]' : 'text-[12.5px]',
            )}
          />
        </form>

        {!isInputFocused ? (
          <>
            {webAnnotation.supported ? (
              <WebAnnotationHeaderControls
                annotateMode={webAnnotation.annotateMode}
                annotationCount={webAnnotation.sourceCommentCount}
                onToggleMode={webAnnotation.toggleAnnotateMode}
                onClearAll={webAnnotation.clearSourceAnnotations}
              />
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="刷新"
              title="刷新"
              onClick={handleReload}
              className="size-8 shrink-0 text-secondary-foreground"
            >
              <RotateCw className={iframeLoading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>

            {externalUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="在新标签页打开"
                title="在新标签页打开"
                onClick={() => openExternalUrl(externalUrl)}
                className="size-8 shrink-0 text-secondary-foreground"
              >
                <ExternalLink className="size-3.5" />
              </Button>
            ) : null}
          </>
        ) : null}
      </header>

      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
        {targetUrl === 'about:blank' ? (
          <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-muted-foreground">
            输入 URL...
          </div>
        ) : shouldRenderIframe ? (
          <iframe
            ref={(el) => {
              iframeRef.current = el;
              bindIframeRef(el);
            }}
            src={proxy.status === 'ready' ? proxy.iframeSrc : targetUrl}
            title={`Mobile Browser (${workspaceId})`}
            onLoad={(e) => {
              setIframeLoading(false);
              onIframeLoad(e.currentTarget, proxy.proxyOrigin);
            }}
            className="h-full w-full flex-1 border-0"
          />
        ) : proxy.status === 'resolving' ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="text-[13px] text-secondary-foreground">{proxy.errorMessage}</span>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label="刷新"
              title="刷新"
              onClick={() => proxy.retry()}
            >
              <RotateCw className="size-3.5" />
            </Button>
          </div>
        )}
      </main>

      <MobileWebAnnotationBar
        pendingPick={webAnnotation.pendingPick}
        onStepLayer={webAnnotation.stepPickLayer}
        onSelectLayer={webAnnotation.selectPickLayer}
        onSave={webAnnotation.savePendingComment}
        onCancel={webAnnotation.cancelPendingPick}
      />

      <MobileWebAnnotationPinSheet
        group={webAnnotation.hoveredGroup}
        onDeleteComment={webAnnotation.deleteHoveredComment}
        onClose={webAnnotation.dismissHoveredPin}
      />
    </div>
  );
}
