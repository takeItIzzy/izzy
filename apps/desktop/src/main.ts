import os from 'node:os';
import path from 'node:path';
import { isBrowserPartition } from '@izzy/shared';
import {
  app,
  BrowserWindow,
  session,
  shell,
  systemPreferences,
  webContents,
  type WebContents,
} from 'electron';
import { BrowserAnnotatorController } from './browser/browserAnnotator';
import {
  buildPopupWindowOptions,
  classifyBrowserWindowOpen,
  isAllowedGuestUrl,
  sanitizeBrowserUserAgent,
} from './browser/browserPopupPolicy';
import { BrowserRegistry } from './browser/browserRegistry';
import { CdpSessionPool } from './browser/cdpSession';
import { DesktopBrowserBridge } from './browser/desktopBrowserBridge';
import { DaemonSupervisor } from './daemonSupervisor';
import { DesktopNotificationController } from './desktopNotifications';
import { DesktopHtmlThumbnailRenderer } from './htmlThumbnailRenderer';
import { registerDesktopIpc } from './ipc';
import { resolveDesktopRuntimeProfile } from './runtimeProfile';
import { resolveMacGuiShellEnv } from './shellEnv';

const profile = resolveDesktopRuntimeProfile({
  isPackaged: app.isPackaged,
  env: process.env,
  homeDir: os.homedir(),
  appDataDir: app.getPath('appData'),
  resourcesPath: process.resourcesPath,
  desktopDistDir: __dirname,
});

if (process.platform === 'darwin' && !app.commandLine.hasSwitch('enable-skia-graphite')) {
  // Electron 35 (Chromium 134) Skia Graphite on macOS drops PictureLayer raster tiles during rapid
  // split-pane resizing with hardware video overlays and backdrop-filter layers; fall back to Ganesh/Metal.
  app.commandLine.appendSwitch('disable-skia-graphite');
}

// Set identity and userData before acquiring the single-instance lock so prod and dev never collide.
app.setName(profile.appName);
app.setPath('userData', profile.userDataDir);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  const daemon = new DaemonSupervisor();
  const attachedGuestIds = new Set<number>();
  let browserAnnotator: BrowserAnnotatorController;
  const cdpPool = new CdpSessionPool({
    shouldKeepAttached: (id) => browserAnnotator?.isActive(id) ?? false,
  });
  let mainWindow: BrowserWindow | null = null;
  const browserRegistry = new BrowserRegistry({
    isAttachedGuest: (id) => attachedGuestIds.has(id),
    clearPartitionData: async (partition) => {
      const ses = session.fromPartition(partition);
      await Promise.all([ses.clearStorageData(), ses.clearCache()]);
    },
    onRegistered: (id) => {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) {
        cdpPool.getOrCreate(wc);
      }
    },
    onUnregistered: (id) => {
      browserAnnotator.disposeByWebContentsId(id);
      cdpPool.disposeByWebContentsId(id);
    },
  });
  browserAnnotator = new BrowserAnnotatorController({
    cdpPool,
    getWebContentsById: (id) => webContents.fromId(id),
    getWorkspaceKeyByWebContentsId: (id) => browserRegistry.getWorkspaceKey(id),
    onPageEvent: (envelope) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('izzy:browser:annotator-event', envelope);
      }
    },
  });
  let pendingNavigateUrl: string | null = null;
  let ipcRegistered = false;
  let runtimeStartPromise: Promise<void> | null = null;
  let isQuitting = false;
  let quitCompleted = false;

  const applyBrowserPartitionUserAgent = (contents: WebContents): void => {
    const cleanUa = sanitizeBrowserUserAgent(contents.session.getUserAgent());
    if (!cleanUa) return;
    if (contents.session !== session.defaultSession) {
      contents.session.setUserAgent(cleanUa);
    }
    contents.setUserAgent(cleanUa);
  };

  const configureBrowserGuestPopupHandling = (contents: WebContents): void => {
    applyBrowserPartitionUserAgent(contents);
    contents.setWindowOpenHandler((details) => {
      const decision = classifyBrowserWindowOpen({
        url: details.url,
        frameName: details.frameName,
        features: details.features,
        disposition: details.disposition,
        hasPostBody: details.postBody !== undefined,
      });
      if (decision.kind === 'allow_popup') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: buildPopupWindowOptions({
            features: details.features,
            anchorBounds: mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null,
          }),
        };
      }
      if (decision.kind === 'navigate_in_place') {
        void contents.loadURL(decision.url).catch(() => {});
      }
      return { action: 'deny' };
    });
    contents.on('did-create-window', (childWindow) => {
      configureBrowserGuestPopupHandling(childWindow.webContents);
      const closeChildOnOpenerDestroy = (): void => {
        if (!childWindow.isDestroyed()) {
          childWindow.close();
        }
      };
      contents.once('destroyed', closeChildOnOpenerDestroy);
      childWindow.once('closed', () => {
        if (!contents.isDestroyed()) {
          contents.removeListener('destroyed', closeChildOnOpenerDestroy);
        }
      });
    });
  };

  const focusMainWindow = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  };

  const navigateToUrl = async (url: string): Promise<void> => {
    const hadWindow = Boolean(mainWindow && !mainWindow.isDestroyed());
    if (hadWindow) {
      focusMainWindow();
    } else {
      await ensureRuntimeStarted();
      await createMainWindow();
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      pendingNavigateUrl = url;
      return;
    }
    if (hadWindow && !mainWindow.webContents.isLoadingMainFrame()) {
      mainWindow.webContents.send('izzy:navigate', url);
      return;
    }
    pendingNavigateUrl = url;
  };

  const desktopNotifications = new DesktopNotificationController({
    getWindow: () => mainWindow,
    onNavigate: navigateToUrl,
  });

  const htmlThumbnailRenderer = new DesktopHtmlThumbnailRenderer();
  const browserBridge = new DesktopBrowserBridge(browserRegistry, cdpPool, {
    getPresence: () => desktopNotifications.getPresence(),
    showNotification: (req) => desktopNotifications.showNotification(req),
    renderHtmlThumbnail: (req) => htmlThumbnailRenderer.render(req),
  });

  const ensureRuntimeStarted = (): Promise<void> => {
    if (runtimeStartPromise) return runtimeStartPromise;
    runtimeStartPromise = (async () => {
      const shellEnv = await resolveMacGuiShellEnv();
      const bridgeInfo = await browserBridge.start();
      await daemon.start({
        daemonEntryPath: profile.daemonEntryPath,
        baseEnv: shellEnv,
        extraEnv: {
          IZZY_HOME: profile.izzyHome,
          IZZY_HOST: profile.daemonHost,
          IZZY_PORT: profile.daemonPort,
          IZZY_WEB_DIST_DIR: profile.webDistDir,
          IZZY_DISABLE_TAILSCALE_AUTO_SERVE: profile.disableTailscaleAutoServe ? '1' : '0',
          IZZY_DESKTOP_BROWSER_BRIDGE_URL: bridgeInfo.url,
          IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN: bridgeInfo.token,
        },
      });
      if (!ipcRegistered) {
        ipcRegistered = true;
        registerDesktopIpc({
          getWindow: () => mainWindow,
          daemon,
          attachedGuestIds,
          browserRegistry,
          browserAnnotator,
          consumePendingNavigation: () => {
            const url = pendingNavigateUrl;
            pendingNavigateUrl = null;
            return url;
          },
        });
      }
    })().catch((err) => {
      runtimeStartPromise = null;
      throw err;
    });
    return runtimeStartPromise;
  };

  const createMainWindow = async (): Promise<void> => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusMainWindow();
      return;
    }

    const win = new BrowserWindow({
      width: 1380,
      height: 880,
      minWidth: 960,
      minHeight: 640,
      title: profile.windowTitle,
      ...(process.platform === 'darwin'
        ? {
            titleBarStyle: 'hidden',
            trafficLightPosition: { x: 18, y: 26 },
          }
        : {}),
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
      },
    });
    mainWindow = win;

    const isAudioOnlyMediaRequest = (mediaTypes: readonly string[] | undefined): boolean =>
      !mediaTypes || mediaTypes.length === 0 || mediaTypes.every((t) => t === 'audio');

    win.webContents.session.setPermissionCheckHandler((wc, permission, _origin, details) => {
      if (wc !== mainWindow?.webContents) return false;
      if (permission === 'clipboard-sanitized-write') return true;
      if (permission !== 'media') return false;
      const mediaType = (details as { mediaType?: string } | undefined)?.mediaType;
      return !mediaType || mediaType === 'audio';
    });

    win.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (wc !== mainWindow?.webContents) {
        callback(false);
        return;
      }
      if (permission === 'clipboard-sanitized-write') {
        callback(true);
        return;
      }
      if (permission !== 'media') {
        callback(false);
        return;
      }
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes;
      if (!isAudioOnlyMediaRequest(mediaTypes)) {
        callback(false);
        return;
      }
      if (process.platform === 'darwin') {
        const status = systemPreferences.getMediaAccessStatus('microphone');
        if (status === 'granted') {
          callback(true);
          return;
        }
        void systemPreferences
          .askForMediaAccess('microphone')
          .then((granted) => callback(granted))
          .catch(() => callback(false));
        return;
      }
      callback(true);
    });

    win.on('closed', () => {
      if (mainWindow === win) {
        mainWindow = null;
      }
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });

    win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      webPreferences.sandbox = true;
      webPreferences.webSecurity = true;
      webPreferences.allowRunningInsecureContent = false;
      // Keep silent background guest webviews responsive to DOM updates, clicks, and capturePage().
      webPreferences.backgroundThrottling = false;

      const src = typeof params.src === 'string' ? params.src : '';
      if (!isAllowedGuestUrl(src)) {
        event.preventDefault();
        return;
      }

      if (typeof params.partition === 'string' && isBrowserPartition(params.partition)) {
        const guestSession = session.fromPartition(params.partition);
        const cleanUa = sanitizeBrowserUserAgent(guestSession.getUserAgent());
        if (cleanUa) {
          guestSession.setUserAgent(cleanUa);
        }
      }
    });

    win.webContents.on('did-attach-webview', (_event, guestContents) => {
      const guestId = guestContents.id;
      attachedGuestIds.add(guestId);
      cdpPool.getOrCreate(guestContents);
      guestContents.once('destroyed', () => {
        attachedGuestIds.delete(guestId);
        browserRegistry.unregisterByWebContentsId(guestId);
      });
      configureBrowserGuestPopupHandling(guestContents);
    });

    if (profile.devUrl) {
      await win.loadURL(profile.devUrl);
    } else {
      await win.loadFile(profile.webEntryPath);
    }
  };

  app.on('second-instance', () => {
    if (isQuitting) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusMainWindow();
    } else if (app.isReady()) {
      void ensureRuntimeStarted()
        .then(() => createMainWindow())
        .catch((err) => console.error('[desktop] failed to reopen window:', err));
    }
  });

  app.on('activate', () => {
    if (isQuitting) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusMainWindow();
    } else {
      void ensureRuntimeStarted()
        .then(() => createMainWindow())
        .catch((err) => console.error('[desktop] failed to activate window:', err));
    }
  });

  app.whenReady().then(() => {
    if (process.platform === 'darwin' && !profile.isPackaged) {
      app.dock?.setBadge('DEV');
    }
    desktopNotifications.start();
    void ensureRuntimeStarted()
      .then(() => createMainWindow())
      .catch((err) => {
        console.error('[desktop] failed to boot:', err);
        app.quit();
      });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (quitCompleted) return;
    event.preventDefault();
    if (isQuitting) return;
    isQuitting = true;
    desktopNotifications.dispose();
    browserAnnotator.disposeAll();
    cdpPool.disposeAll();
    browserRegistry.dispose();
    void Promise.allSettled([
      htmlThumbnailRenderer.dispose(),
      browserBridge.close(),
      daemon.stop(),
    ]).finally(() => {
      quitCompleted = true;
      app.quit();
    });
  });
}
