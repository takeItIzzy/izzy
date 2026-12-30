import { useEffect, useRef, useState, type WebViewHTMLAttributes } from 'react';
import { SHARED_BROWSER_PARTITION } from '@izzy/shared';
import { Loader2, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { WorkspaceBrowserState } from '@/store/browserStoreTypes';
import { cn } from '@/lib/utils';
import { useRemoteBrowserProxy } from './useRemoteBrowserProxy';
import { useWebviewController } from './useWebviewController';
import type { ElectronWebviewElement } from './webviewTypes';

export interface BrowserViewportHandle {
  readonly navigate: (url: string) => void;
  readonly goBack: () => void;
  readonly goForward: () => void;
  readonly reload: () => void;
  readonly stop: () => void;
  readonly toggleDevTools: () => void;
  readonly getWebContentsId: () => number | null;
  readonly getViewportElement: () => HTMLElement | null;
  readonly getExternalOpenUrl: () => string;
  readonly getProxyOrigin: () => string | null;
  readonly toCanonicalUrl: (rawUrl: string) => string;
}

export interface BrowserViewportNavSnapshot {
  readonly url: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly isLoading: boolean;
  readonly devToolsOpen: boolean;
  readonly webContentsId: number | null;
  readonly proxyOrigin: string | null;
}

export interface BrowserViewportInstanceProps {
  readonly workspaceKey: string;
  readonly browserState: WorkspaceBrowserState;
  readonly isActive: boolean;
  readonly onBack: () => void;
  readonly onForward: () => void;
  readonly onRegisterHandle: (workspaceKey: string, handle: BrowserViewportHandle | null) => void;
  readonly onNavSnapshot: (workspaceKey: string, snapshot: BrowserViewportNavSnapshot) => void;
  readonly onIframeLoad?: (
    workspaceKey: string,
    iframe: HTMLIFrameElement,
    proxyOrigin: string | null,
  ) => void;
}

const WEBVIEW_ALLOW_POPUPS_ATTR = {
  allowpopups: 'true',
} as unknown as WebViewHTMLAttributes<HTMLWebViewElement>;

/**
 * Isolated per-workspace browser viewport (Electron `<webview>` or web `<iframe>`) kept alive in the LRU pool.
 */
export function BrowserViewportInstance({
  workspaceKey,
  browserState,
  isActive,
  onBack,
  onForward,
  onRegisterHandle,
  onNavSnapshot,
  onIframeLoad,
}: BrowserViewportInstanceProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const webviewRef = useRef<ElectronWebviewElement>(null);

  const [prevStoreUrl, setPrevStoreUrl] = useState(browserState.url);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [iframeDevToolsOpen, setIframeDevToolsOpen] = useState(false);

  const desktop = useWebviewController({
    webviewRef,
    workspaceKey,
    mounted: true,
    url: browserState.url,
    navSeq: browserState.navSeq ?? 0,
  });

  const proxy = useRemoteBrowserProxy({
    enabled: !desktop.isDesktop,
    canonicalUrl: browserState.url,
  });

  if (!desktop.isDesktop && browserState.url !== prevStoreUrl) {
    setPrevStoreUrl(browserState.url);
    setIframeLoading(browserState.url !== 'about:blank');
  }

  const effectiveIframeSrc = proxy.status === 'ready' ? proxy.iframeSrc : browserState.url;
  const shouldRenderIframe =
    !desktop.isDesktop && proxy.status !== 'resolving' && proxy.status !== 'error';

  const latestRef = useRef({
    desktop,
    proxy,
    browserUrl: browserState.url,
    effectiveIframeSrc,
    onBack,
    onForward,
  });
  useEffect(() => {
    latestRef.current = {
      desktop,
      proxy,
      browserUrl: browserState.url,
      effectiveIframeSrc,
      onBack,
      onForward,
    };
  });

  useEffect(() => {
    const handle: BrowserViewportHandle = {
      navigate: (url) => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.navigate(url);
        } else {
          setIframeLoading(true);
        }
      },
      goBack: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.goBack();
        } else {
          cur.onBack();
        }
      },
      goForward: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.goForward();
        } else {
          cur.onForward();
        }
      },
      reload: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.reload();
          return;
        }
        if (cur.proxy.status === 'error') {
          cur.proxy.retry();
          return;
        }
        const frame = iframeRef.current;
        if (!frame) return;
        setIframeLoading(true);
        try {
          frame.contentWindow?.location.reload();
        } catch {
          frame.src = cur.effectiveIframeSrc;
        }
      },
      stop: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.stop();
          return;
        }
        const frame = iframeRef.current;
        setIframeLoading(false);
        if (!frame) return;
        try {
          frame.contentWindow?.stop();
        } catch {
          /* ignore cross-origin stop failures */
        }
      },
      toggleDevTools: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) {
          cur.desktop.toggleDevTools();
        } else {
          setIframeDevToolsOpen((v) => !v);
        }
      },
      getWebContentsId: () =>
        latestRef.current.desktop.isDesktop ? latestRef.current.desktop.getWebContentsId() : null,
      getViewportElement: () =>
        latestRef.current.desktop.isDesktop ? webviewRef.current : iframeRef.current,
      getExternalOpenUrl: () => {
        const cur = latestRef.current;
        if (cur.desktop.isDesktop) return cur.desktop.navState.url || cur.browserUrl;
        return cur.proxy.status === 'ready' ? cur.proxy.iframeSrc : cur.browserUrl;
      },
      getProxyOrigin: () =>
        latestRef.current.desktop.isDesktop ? null : latestRef.current.proxy.proxyOrigin,
      toCanonicalUrl: (rawUrl) =>
        latestRef.current.desktop.isDesktop
          ? rawUrl
          : latestRef.current.proxy.toCanonicalUrl(rawUrl),
    };

    onRegisterHandle(workspaceKey, handle);
    return () => onRegisterHandle(workspaceKey, null);
  }, [workspaceKey, onRegisterHandle]);

  const snapUrl = desktop.isDesktop ? desktop.navState.url : browserState.url;
  const canGoBack = desktop.isDesktop ? desktop.navState.canGoBack : browserState.historyIndex > 0;
  const canGoForward = desktop.isDesktop
    ? desktop.navState.canGoForward
    : browserState.historyIndex < browserState.history.length - 1;
  const isLoading = desktop.isDesktop
    ? desktop.navState.isLoading
    : proxy.status === 'resolving' || iframeLoading;
  const devToolsOpen = desktop.isDesktop ? desktop.navState.devToolsOpen : iframeDevToolsOpen;
  const webContentsId = desktop.isDesktop ? desktop.navState.webContentsId : null;
  const proxyOrigin = desktop.isDesktop ? null : proxy.proxyOrigin;

  useEffect(() => {
    onNavSnapshot(workspaceKey, {
      url: snapUrl,
      canGoBack,
      canGoForward,
      isLoading,
      devToolsOpen,
      webContentsId,
      proxyOrigin,
    });
  }, [
    workspaceKey,
    snapUrl,
    canGoBack,
    canGoForward,
    isLoading,
    devToolsOpen,
    webContentsId,
    proxyOrigin,
    onNavSnapshot,
  ]);

  return (
    <div
      inert={!isActive}
      className={cn(
        'absolute inset-0 h-full w-full',
        isActive ? 'z-10 opacity-100' : 'pointer-events-none -z-10 opacity-0',
      )}
    >
      {desktop.isDesktop ? (
        <webview
          ref={webviewRef}
          data-browser-workspace={workspaceKey}
          data-active={isActive ? 'true' : 'false'}
          src="about:blank"
          partition={SHARED_BROWSER_PARTITION}
          {...WEBVIEW_ALLOW_POPUPS_ATTR}
          className="h-full w-full"
        />
      ) : shouldRenderIframe ? (
        <iframe
          ref={iframeRef}
          data-browser-workspace={workspaceKey}
          data-active={isActive ? 'true' : 'false'}
          src={effectiveIframeSrc}
          title={`Built-in Browser (${workspaceKey})`}
          onLoad={(e) => {
            setIframeLoading(false);
            onIframeLoad?.(workspaceKey, e.currentTarget, proxy.proxyOrigin);
          }}
          className="h-full w-full border-0"
        />
      ) : proxy.status === 'resolving' ? (
        <div className="flex h-full w-full items-center justify-center bg-card text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center">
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
    </div>
  );
}
