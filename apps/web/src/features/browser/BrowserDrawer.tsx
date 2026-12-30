import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw, X } from 'lucide-react';
import { getDesktopBridge, openExternalUrl } from '@/api/desktopBridge';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { createDefaultBrowserState, resolveBrowserWorkspaceKey } from '@/store/browserStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ShareCommentsDrawer } from '@/features/shares/ShareCommentsDrawer';
import { ShareHeaderControls } from '@/features/shares/ShareHeaderControls';
import { useShareSurfaceSync } from '@/features/shares/useShareSurfaceSync';
import { useBrowserAnnotatorTransport } from '@/features/web-annotations/transports/useBrowserAnnotatorTransport';
import { useWebAnnotationSurface } from '@/features/web-annotations/useWebAnnotationSurface';
import { WebAnnotationHeaderControls } from '@/features/web-annotations/WebAnnotationHeaderControls';
import { WebAnnotationHoverPopover } from '@/features/web-annotations/WebAnnotationHoverPopover';
import { WebAnnotationInputPopover } from '@/features/web-annotations/WebAnnotationInputPopover';
import {
  BrowserViewportInstance,
  type BrowserViewportHandle,
  type BrowserViewportNavSnapshot,
} from './BrowserViewportInstance';
import { BrowserToolbarAura } from './aura/BrowserToolbarAura';
import { normalizeBrowserUrl } from './webviewTypes';

const DEFAULT_BROWSER_STATE = createDefaultBrowserState();

export function BrowserDrawer() {
  const isDesktop = getDesktopBridge() !== null;
  const { mainCollapsed, needsTrafficLightInset } = useRightDrawerShell();
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const browserByWorkspace = useWorkbenchStore((s) => s.browserByWorkspace);
  const browserPoolLruOrder = useWorkbenchStore((s) => s.browserPoolLruOrder);
  const browserActivityByWorkspace = useWorkbenchStore((s) => s.browserActivityByWorkspace);
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  const browserBack = useWorkbenchStore((s) => s.browserBack);
  const browserForward = useWorkbenchStore((s) => s.browserForward);

  const activeKey = resolveBrowserWorkspaceKey(activeWorkspaceId);
  const activeStoreState = browserByWorkspace[activeKey] ?? DEFAULT_BROWSER_STATE;
  const activeActivity = browserActivityByWorkspace[activeKey];
  const isAgentRunning = Boolean(activeActivity?.running);
  const isBrowserVisible = rightDrawerMode === 'browser';

  // Preserve DOM mount order across workspace switches so switching does not reorder or reload frames.
  const [mountOrder, setMountOrder] = useState<string[]>(() => [...browserPoolLruOrder]);
  const poolSet = useMemo(() => new Set(browserPoolLruOrder), [browserPoolLruOrder]);
  if (
    mountOrder.some((k) => !poolSet.has(k)) ||
    browserPoolLruOrder.some((k) => !mountOrder.includes(k))
  ) {
    const kept = mountOrder.filter((k) => poolSet.has(k));
    const added = browserPoolLruOrder.filter((k) => !kept.includes(k));
    setMountOrder([...kept, ...added]);
  }

  const handlesRef = useRef<Map<string, BrowserViewportHandle>>(new Map());
  const [navSnapshots, setNavSnapshots] = useState<Record<string, BrowserViewportNavSnapshot>>({});
  const [liveRemoteUrlByWorkspace, setLiveRemoteUrlByWorkspace] = useState<
    Record<string, { readonly baseStoreUrl: string; readonly canonicalUrl: string }>
  >({});

  const registerHandle = useCallback(
    (workspaceKey: string, handle: BrowserViewportHandle | null) => {
      if (handle) {
        handlesRef.current.set(workspaceKey, handle);
      } else {
        handlesRef.current.delete(workspaceKey);
      }
    },
    [],
  );

  const handleNavSnapshot = useCallback(
    (workspaceKey: string, snap: BrowserViewportNavSnapshot) => {
      setNavSnapshots((prev) => {
        const cur = prev[workspaceKey];
        if (
          cur &&
          cur.url === snap.url &&
          cur.canGoBack === snap.canGoBack &&
          cur.canGoForward === snap.canGoForward &&
          cur.isLoading === snap.isLoading &&
          cur.devToolsOpen === snap.devToolsOpen &&
          cur.webContentsId === snap.webContentsId &&
          cur.proxyOrigin === snap.proxyOrigin
        ) {
          return prev;
        }
        return { ...prev, [workspaceKey]: snap };
      });
    },
    [],
  );

  const activeSnap = navSnapshots[activeKey];
  const liveRemoteEntry = liveRemoteUrlByWorkspace[activeKey];
  const liveCanonicalUrl =
    !isDesktop && liveRemoteEntry?.baseStoreUrl === activeStoreState.url
      ? liveRemoteEntry.canonicalUrl
      : null;
  const effectiveUrl = liveCanonicalUrl ?? activeSnap?.url ?? activeStoreState.url;
  const canBack = activeSnap?.canGoBack ?? activeStoreState.historyIndex > 0;
  const canForward =
    activeSnap?.canGoForward ?? activeStoreState.historyIndex < activeStoreState.history.length - 1;
  const isLoading = activeSnap?.isLoading ?? false;
  const activeWebContentsId = activeSnap?.webContentsId ?? null;
  const activeProxyOrigin = activeSnap?.proxyOrigin ?? null;

  const browserSource = useMemo(
    () => ({
      kind: 'browser' as const,
      sourceKey: `browser:${activeKey}`,
      url: effectiveUrl,
      title: '',
    }),
    [activeKey, effectiveUrl],
  );
  const { transport: browserTransport, onIframeLoad: connectRemoteIframe } =
    useBrowserAnnotatorTransport({
      workspaceKey: activeKey,
      handlesRef,
      proxyOrigin: activeProxyOrigin,
    });
  const normalizeEventUrl = useCallback(
    (rawUrl: string) => handlesRef.current.get(activeKey)?.toCanonicalUrl(rawUrl) ?? rawUrl,
    [activeKey],
  );
  const handleIframeLoad = useCallback(
    (workspaceKey: string, iframe: HTMLIFrameElement, proxyOrigin: string | null) => {
      if (workspaceKey === activeKey && proxyOrigin) {
        connectRemoteIframe(iframe, proxyOrigin);
      }
    },
    [activeKey, connectRemoteIframe],
  );
  useEffect(() => {
    if (isDesktop || !activeProxyOrigin) return;
    const el = handlesRef.current.get(activeKey)?.getViewportElement();
    if (el instanceof HTMLIFrameElement) {
      connectRemoteIframe(el, activeProxyOrigin);
    }
  }, [activeKey, activeProxyOrigin, connectRemoteIframe, isDesktop]);
  useEffect(() => {
    if (isDesktop || !browserTransport.supported) return;
    return browserTransport.subscribe((event) => {
      if (event.type !== 'location_changed') return;
      const canonical = handlesRef.current.get(activeKey)?.toCanonicalUrl(event.url) ?? event.url;
      setLiveRemoteUrlByWorkspace((prev) => ({
        ...prev,
        [activeKey]: { baseStoreUrl: activeStoreState.url, canonicalUrl: canonical },
      }));
    });
  }, [activeKey, activeStoreState.url, browserTransport, isDesktop]);
  const sharesById = useWorkbenchStore((s) => s.sharesById);
  const wsShareIds = useWorkbenchStore((s) =>
    activeWorkspaceId ? s.shareIdsByWorkspace[activeWorkspaceId] : undefined,
  );
  const openShareDialog = useWorkbenchStore((s) => s.openShareDialog);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const browserSurfaceKey = `browser:${activeKey}`;
  const openShareId = useWorkbenchStore(
    (s) => s.openCommentsShareIdBySurface[browserSurfaceKey] ?? null,
  );
  const setOpenCommentsShareForSurface = useWorkbenchStore((s) => s.setOpenCommentsShareForSurface);
  const localDevShares = useMemo(
    () =>
      (wsShareIds ?? [])
        .map((id) => sharesById[id])
        .filter((sh): sh is NonNullable<typeof sh> =>
          Boolean(sh && sh.target.kind === 'local_server'),
        ),
    [sharesById, wsShareIds],
  );
  const parsedLocalTarget = useMemo(() => {
    try {
      const u = new URL(effectiveUrl);
      const h = u.hostname.toLowerCase();
      if ((h === 'localhost' || h === '127.0.0.1' || h === '[::1]') && u.port) {
        const port = Number(u.port);
        if (port >= 1024 && port <= 65535) {
          return { port, routePath: `${u.pathname}${u.search}` || '/' };
        }
      }
    } catch {
      // non-URL or about:blank
    }
    return null;
  }, [effectiveUrl]);
  const activeShare =
    localDevShares.find((s) => s.id === openShareId) ??
    (parsedLocalTarget
      ? localDevShares.find(
          (s) => s.target.kind === 'local_server' && s.target.port === parsedLocalTarget.port,
        )
      : undefined) ??
    localDevShares[0] ??
    null;
  const totalDevComments = localDevShares.reduce((sum, s) => sum + s.totalCommentCount, 0);
  const unreadDevComments = localDevShares.reduce((sum, s) => sum + s.unreadCommentCount, 0);
  const shareSync = useShareSurfaceSync({
    transport: browserTransport,
    activeShare,
    currentRoutePath: parsedLocalTarget?.routePath ?? '/',
    isActive: isBrowserVisible,
  });
  const webAnnotation = useWebAnnotationSurface({
    workspaceKey: activeKey,
    source: browserSource,
    transport: browserTransport,
    isActive: isBrowserVisible,
    syncToken: `${activeWebContentsId ?? activeProxyOrigin ?? 'none'}:${effectiveUrl}`,
    extraPins: shareSync.externalPins,
    normalizeEventUrl,
  });

  const [prevActiveKey, setPrevActiveKey] = useState(activeKey);
  const [prevEffectiveUrl, setPrevEffectiveUrl] = useState(effectiveUrl);
  const [baselineUrl, setBaselineUrl] = useState(effectiveUrl);
  const [inputUrl, setInputUrl] = useState(effectiveUrl);
  const [isInputFocused, setIsInputFocused] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const selectAllOnMouseUpRef = useRef(false);

  if (activeKey !== prevActiveKey || effectiveUrl !== prevEffectiveUrl) {
    const workspaceSwitched = activeKey !== prevActiveKey;
    setPrevActiveKey(activeKey);
    setPrevEffectiveUrl(effectiveUrl);
    setBaselineUrl(effectiveUrl);
    if (workspaceSwitched || !isInputFocused) {
      setInputUrl(effectiveUrl);
    }
  }

  const normalizedInputUrl = normalizeBrowserUrl(inputUrl);
  const isNavigableInput = normalizedInputUrl !== null && normalizedInputUrl !== 'about:blank';
  const hasInputChanged = inputUrl.trim() !== baselineUrl.trim();
  const showSubmitArrow = hasInputChanged && isNavigableInput;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!normalizedInputUrl || normalizedInputUrl === 'about:blank') return;
    setBaselineUrl(normalizedInputUrl);
    setInputUrl(normalizedInputUrl);
    inputRef.current?.blur();
    openUrlInBrowser(normalizedInputUrl);
    handlesRef.current.get(activeKey)?.navigate(normalizedInputUrl);
  };

  return (
    <div className="relative isolate flex h-full flex-col overflow-hidden bg-background">
      <BrowserToolbarAura
        running={isAgentRunning}
        pulseSeq={activeActivity?.pulseSeq ?? 0}
        visible={isBrowserVisible}
      />
      <div
        className={cn(
          'relative z-20 flex shrink-0 items-center gap-1.5 px-2.5 py-2',
          isDesktop &&
            'motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          isDesktop && isBrowserVisible && 'desktop-drag',
          needsTrafficLightInset && 'pl-[74px]',
        )}
      >
        {mainCollapsed ? (
          <>
            <RightDrawerExpandButton size="icon-xs" />
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
          </>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={!canBack}
          onClick={() => handlesRef.current.get(activeKey)?.goBack()}
          title="后退"
          aria-label="后退"
          className="text-secondary-foreground"
        >
          <ArrowLeft className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={!canForward}
          onClick={() => handlesRef.current.get(activeKey)?.goForward()}
          title="前进"
          aria-label="前进"
          className="text-secondary-foreground"
        >
          <ArrowRight className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => {
            const handle = handlesRef.current.get(activeKey);
            if (isLoading) {
              handle?.stop();
            } else {
              handle?.reload();
            }
          }}
          title={isLoading ? '停止加载' : '刷新'}
          aria-label={isLoading ? '停止加载' : '刷新'}
          className="text-secondary-foreground"
        >
          {isLoading ? <X className="size-3.5" /> : <RotateCw className="size-3.5" />}
        </Button>

        <form className="min-w-0 flex-1" onSubmit={handleSubmit}>
          <div
            className={cn(
              'relative flex items-center gap-1.5 overflow-hidden rounded-full border border-border px-2.5 py-0.5 shadow-card transition-[background-color,backdrop-filter] duration-300 focus-within:border-border-strong',
              isAgentRunning ? 'bg-card/55 backdrop-blur-md' : 'bg-card',
            )}
          >
            <Globe className="size-3 shrink-0 text-muted-foreground" />
            <Input
              ref={inputRef}
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              onMouseDown={() => {
                if (document.activeElement !== inputRef.current) {
                  selectAllOnMouseUpRef.current = true;
                }
              }}
              onFocus={(e) => {
                setIsInputFocused(true);
                e.currentTarget.select();
              }}
              onMouseUp={(e) => {
                if (selectAllOnMouseUpRef.current) {
                  e.preventDefault();
                  selectAllOnMouseUpRef.current = false;
                }
              }}
              onBlur={() => {
                setIsInputFocused(false);
                selectAllOnMouseUpRef.current = false;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setInputUrl(baselineUrl);
                  inputRef.current?.blur();
                }
              }}
              className={cn(
                'h-6 flex-1 border-0 bg-transparent px-0 font-mono text-[11.5px] shadow-none dark:bg-transparent',
                showSubmitArrow && 'pr-7',
              )}
              placeholder="输入 URL..."
            />
            {showSubmitArrow ? (
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center">
                <div
                  aria-hidden="true"
                  className="h-full w-6 bg-gradient-to-r from-transparent via-card/85 to-card backdrop-blur-[2px] [mask-image:linear-gradient(to_right,transparent,var(--card))]"
                />
                <div className="pointer-events-auto flex h-full items-center bg-card pr-1 pl-0.5">
                  <Button
                    type="submit"
                    variant="ghost"
                    size="icon-xs"
                    title="前往"
                    aria-label="前往"
                    onMouseDown={(e) => e.preventDefault()}
                    className="size-5 rounded-md text-primary-text hover:bg-primary-soft hover:text-primary-text"
                  >
                    <ArrowRight className="size-3" />
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </form>

        {!isDesktop && isNavigableInput ? (
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            title="在新标签页打开"
            aria-label="在新标签页打开"
            onClick={() =>
              openExternalUrl(
                handlesRef.current.get(activeKey)?.getExternalOpenUrl() ?? effectiveUrl,
              )
            }
            className="size-7 shrink-0 rounded-full border-border bg-card text-secondary-foreground shadow-card hover:bg-accent hover:text-foreground dark:bg-card dark:hover:bg-accent"
          >
            <ExternalLink className="size-3.5" />
          </Button>
        ) : null}
        {webAnnotation.supported ? (
          <WebAnnotationHeaderControls
            annotateMode={webAnnotation.annotateMode}
            annotationCount={webAnnotation.sourceCommentCount}
            onToggleMode={webAnnotation.toggleAnnotateMode}
            onClearAll={webAnnotation.clearSourceAnnotations}
          />
        ) : null}
        {activeWorkspaceId && (parsedLocalTarget || localDevShares.length > 0) ? (
          <ShareHeaderControls
            isShared={Boolean(activeShare && activeShare.status === 'active')}
            commentCount={totalDevComments}
            unreadCount={unreadDevComments}
            commentsOpen={openShareId !== null}
            shareDisabled={!parsedLocalTarget && !activeShare}
            onOpenShare={() => {
              const targetPort =
                parsedLocalTarget?.port ??
                (activeShare?.target.kind === 'local_server' ? activeShare.target.port : 0);
              if (targetPort < 1024) return;
              const matchedShare = localDevShares.find(
                (s) => s.target.kind === 'local_server' && s.target.port === targetPort,
              );
              openShareDialog({
                workspaceId: activeWorkspaceId,
                target: {
                  kind: 'local_server',
                  port: targetPort,
                  initialPath: parsedLocalTarget?.routePath ?? '/',
                  forwardHmrWs: false,
                },
                ...(matchedShare ? { existingShareId: matchedShare.id } : {}),
              });
            }}
            onToggleComments={() => {
              if (!activeShare) return;
              setOpenCommentsShareForSurface(
                browserSurfaceKey,
                openShareId ? null : activeShare.id,
              );
            }}
          />
        ) : null}
      </div>

      <div className="relative z-10 mx-2.5 mb-2.5 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-card">
        {mountOrder.map((wsKey) => (
          <BrowserViewportInstance
            key={wsKey}
            workspaceKey={wsKey}
            browserState={browserByWorkspace[wsKey] ?? DEFAULT_BROWSER_STATE}
            isActive={wsKey === activeKey}
            onBack={() => browserBack(wsKey)}
            onForward={() => browserForward(wsKey)}
            onRegisterHandle={registerHandle}
            onNavSnapshot={handleNavSnapshot}
            onIframeLoad={handleIframeLoad}
          />
        ))}
        <ShareCommentsDrawer
          open={openShareId !== null}
          shares={localDevShares}
          activeShareId={openShareId}
          onSelectShare={(id) => setOpenCommentsShareForSurface(browserSurfaceKey, id)}
          onClose={() => setOpenCommentsShareForSurface(browserSurfaceKey, null)}
          currentRoutePath={parsedLocalTarget?.routePath ?? '/'}
          matchedElementKeys={shareSync.matchedElementKeys}
          onFocusComment={shareSync.focusComment}
          onNavigateRoute={(share, routePath) => {
            if (share.target.kind !== 'local_server') return;
            const targetUrl = `http://localhost:${share.target.port}${routePath.startsWith('/') ? routePath : `/${routePath}`}`;
            openUrlInBrowser(targetUrl);
            handlesRef.current.get(activeKey)?.navigate(targetUrl);
          }}
          onPreviewImage={setLightboxArtifact}
        />
      </div>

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
  );
}
