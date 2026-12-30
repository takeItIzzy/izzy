import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { normalizeBrowserUrl, type ElectronWebviewElement } from './webviewTypes';

export interface WebviewNavState {
  readonly url: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly isLoading: boolean;
  readonly devToolsOpen: boolean;
  readonly webContentsId: number | null;
}

const INITIAL_NAV_STATE: WebviewNavState = {
  url: 'about:blank',
  canGoBack: false,
  canGoForward: false,
  isLoading: false,
  devToolsOpen: false,
  webContentsId: null,
};

export function useWebviewController(opts: {
  readonly webviewRef: RefObject<ElectronWebviewElement | null>;
  readonly workspaceKey: string;
  readonly mounted: boolean;
  readonly url: string;
  readonly navSeq?: number;
}) {
  const bridge = getDesktopBridge();
  const isDesktop = bridge !== null;
  const readyRef = useRef(false);
  const registeredWcIdRef = useRef<number | null>(null);
  const pendingUrlRef = useRef<string | null>(null);
  const lastCommittedUrlRef = useRef<string>('about:blank');
  const [navState, setNavState] = useState<WebviewNavState>(INITIAL_NAV_STATE);

  const commitUrl = useCallback((el: ElectronWebviewElement, targetUrl: string) => {
    lastCommittedUrlRef.current = targetUrl;
    void el.loadURL(targetUrl).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isDesktop || !opts.mounted) return;
    const el = opts.webviewRef.current;
    if (!el) return;

    readyRef.current = false;

    const syncNavState = () => {
      if (!readyRef.current) return;
      const currentUrl = el.getURL() || 'about:blank';
      lastCommittedUrlRef.current = currentUrl;
      setNavState({
        url: currentUrl,
        canGoBack: el.canGoBack(),
        canGoForward: el.canGoForward(),
        isLoading: el.isLoading(),
        devToolsOpen: el.isDevToolsOpened(),
        webContentsId: registeredWcIdRef.current,
      });
    };

    const handleStartLoading = () => {
      if (!readyRef.current) {
        setNavState((prev) => ({ ...prev, isLoading: true }));
        return;
      }
      const currentUrl = el.getURL() || 'about:blank';
      lastCommittedUrlRef.current = currentUrl;
      setNavState({
        url: currentUrl,
        canGoBack: el.canGoBack(),
        canGoForward: el.canGoForward(),
        isLoading: true,
        devToolsOpen: el.isDevToolsOpened(),
        webContentsId: registeredWcIdRef.current,
      });
    };

    const handleStopLoading = () => {
      if (!readyRef.current) {
        setNavState((prev) => ({ ...prev, isLoading: false }));
        return;
      }
      const currentUrl = el.getURL() || 'about:blank';
      lastCommittedUrlRef.current = currentUrl;
      setNavState({
        url: currentUrl,
        canGoBack: el.canGoBack(),
        canGoForward: el.canGoForward(),
        isLoading: false,
        devToolsOpen: el.isDevToolsOpened(),
        webContentsId: registeredWcIdRef.current,
      });
    };

    const handleDomReady = () => {
      readyRef.current = true;
      if (bridge) {
        try {
          const wcId = el.getWebContentsId();
          registeredWcIdRef.current = wcId;
          void bridge.browser.registerWebview(opts.workspaceKey, wcId).catch(() => {});
        } catch {
          // Ignore transient webContentsId lookup failure before attachment settles
        }
      }
      const pending = pendingUrlRef.current;
      if (pending && pending !== lastCommittedUrlRef.current) {
        pendingUrlRef.current = null;
        commitUrl(el, pending);
      } else {
        pendingUrlRef.current = null;
      }
      syncNavState();
    };

    const handleDevToolsOpened = () => {
      setNavState((prev) => ({ ...prev, devToolsOpen: true }));
    };

    const handleDevToolsClosed = () => {
      setNavState((prev) => ({ ...prev, devToolsOpen: false }));
    };

    el.addEventListener('dom-ready', handleDomReady);
    el.addEventListener('did-start-loading', handleStartLoading);
    el.addEventListener('did-stop-loading', handleStopLoading);
    el.addEventListener('did-fail-load', handleStopLoading);
    el.addEventListener('did-navigate', syncNavState);
    el.addEventListener('did-navigate-in-page', syncNavState);
    el.addEventListener('devtools-opened', handleDevToolsOpened);
    el.addEventListener('devtools-closed', handleDevToolsClosed);

    return () => {
      readyRef.current = false;
      const registeredId = registeredWcIdRef.current;
      registeredWcIdRef.current = null;
      if (bridge && registeredId !== null) {
        void bridge.browser.unregisterWebview(opts.workspaceKey, registeredId).catch(() => {});
      }
      el.removeEventListener('dom-ready', handleDomReady);
      el.removeEventListener('did-start-loading', handleStartLoading);
      el.removeEventListener('did-stop-loading', handleStopLoading);
      el.removeEventListener('did-fail-load', handleStopLoading);
      el.removeEventListener('did-navigate', syncNavState);
      el.removeEventListener('did-navigate-in-page', syncNavState);
      el.removeEventListener('devtools-opened', handleDevToolsOpened);
      el.removeEventListener('devtools-closed', handleDevToolsClosed);
    };
  }, [bridge, commitUrl, isDesktop, opts.mounted, opts.webviewRef, opts.workspaceKey]);

  const navigate = useCallback(
    (rawUrl: string) => {
      if (!isDesktop) return;
      const normalized = normalizeBrowserUrl(rawUrl);
      if (!normalized || normalized === 'about:blank') return;
      const el = opts.webviewRef.current;
      if (!el || !readyRef.current) {
        pendingUrlRef.current = normalized;
        return;
      }
      commitUrl(el, normalized);
    },
    [commitUrl, isDesktop, opts.webviewRef],
  );

  useEffect(() => {
    if (!isDesktop || !opts.mounted) return;
    const normalized = normalizeBrowserUrl(opts.url);
    if (!normalized || normalized === 'about:blank') return;
    if (normalized === lastCommittedUrlRef.current) return;
    const el = opts.webviewRef.current;
    if (!el || !readyRef.current) {
      pendingUrlRef.current = normalized;
      return;
    }
    commitUrl(el, normalized);
  }, [commitUrl, isDesktop, opts.mounted, opts.navSeq, opts.url, opts.webviewRef]);

  const goBack = useCallback(() => {
    const el = opts.webviewRef.current;
    if (el && readyRef.current && el.canGoBack()) {
      el.goBack();
    }
  }, [opts.webviewRef]);

  const goForward = useCallback(() => {
    const el = opts.webviewRef.current;
    if (el && readyRef.current && el.canGoForward()) {
      el.goForward();
    }
  }, [opts.webviewRef]);

  const reload = useCallback(() => {
    const el = opts.webviewRef.current;
    if (el && readyRef.current) {
      el.reload();
    }
  }, [opts.webviewRef]);

  const stop = useCallback(() => {
    const el = opts.webviewRef.current;
    if (el && readyRef.current) {
      el.stop();
    }
    setNavState((prev) => ({ ...prev, isLoading: false }));
  }, [opts.webviewRef]);

  const toggleDevTools = useCallback(() => {
    if (!bridge) return;
    const el = opts.webviewRef.current;
    if (!el || !readyRef.current) return;
    const webContentsId = el.getWebContentsId();
    void bridge.browser.toggleDevTools(webContentsId).then((opened) => {
      setNavState((prev) => ({ ...prev, devToolsOpen: opened }));
    });
  }, [bridge, opts.webviewRef]);

  const getWebContentsId = useCallback((): number | null => {
    if (registeredWcIdRef.current !== null) return registeredWcIdRef.current;
    const el = opts.webviewRef.current;
    if (!el || !readyRef.current) return null;
    try {
      return el.getWebContentsId();
    } catch {
      return null;
    }
  }, [opts.webviewRef]);

  return {
    isDesktop,
    navState,
    navigate,
    goBack,
    goForward,
    reload,
    stop,
    toggleDevTools,
    getWebContentsId,
  };
}
