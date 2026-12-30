import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  AnnotatorHostCommand,
  BrowserAnnotatorPageEventEnvelope,
  CapturedRegionImage,
  CaptureRectInput,
  DesktopLocalAttachmentResult,
  IzzyDesktopBridge,
} from '@izzy/shared';

const bridge: IzzyDesktopBridge = {
  getDaemonConnection: () => ipcRenderer.invoke('izzy:get-daemon-connection'),
  pickDirectory: () => ipcRenderer.invoke('izzy:pick-directory'),
  ingestLocalAttachment: async (
    workspaceId: string,
    file: File,
  ): Promise<DesktopLocalAttachmentResult> => {
    const filePath = webUtils.getPathForFile(file);
    if (!filePath) return { status: 'unsupported' };
    return ipcRenderer.invoke('izzy:ingest-local-attachment', workspaceId, {
      path: filePath,
      name: file.name,
      mimeType: file.type || undefined,
    }) as Promise<DesktopLocalAttachmentResult>;
  },
  openExternalUrl: (url: string) =>
    ipcRenderer.invoke('izzy:open-external-url', url) as Promise<boolean>,
  writeClipboardText: (text: string) =>
    ipcRenderer.invoke('izzy:write-clipboard-text', text) as Promise<boolean>,
  revealInFinder: (filePath: string) =>
    ipcRenderer.invoke('izzy:reveal-in-finder', filePath) as Promise<boolean>,
  openLocalPath: (filePath: string) =>
    ipcRenderer.invoke('izzy:open-local-path', filePath) as Promise<boolean>,
  consumePendingNavigation: () =>
    ipcRenderer.invoke('izzy:consume-pending-navigation') as Promise<string | null>,
  onNavigate: (listener: (url: string) => void) => {
    const handler = (_event: IpcRendererEvent, url: unknown) => {
      if (typeof url === 'string') listener(url);
    };
    ipcRenderer.on('izzy:navigate', handler);
    return () => {
      ipcRenderer.removeListener('izzy:navigate', handler);
    };
  },
  captureWindowRegion: (rect: CaptureRectInput, opts?: { readonly maxWidth?: number; readonly quality?: number }) =>
    ipcRenderer.invoke('izzy:capture-window-region', rect, opts) as Promise<CapturedRegionImage | null>,
  browser: {
    toggleDevTools: (webContentsId: number) =>
      ipcRenderer.invoke('izzy:browser:toggle-devtools', webContentsId) as Promise<boolean>,
    registerWebview: (workspaceKey: string, webContentsId: number) =>
      ipcRenderer.invoke(
        'izzy:browser:register-webview',
        workspaceKey,
        webContentsId,
      ) as Promise<boolean>,
    unregisterWebview: (workspaceKey: string, webContentsId: number) =>
      ipcRenderer.invoke(
        'izzy:browser:unregister-webview',
        workspaceKey,
        webContentsId,
      ) as Promise<void>,
    sendAnnotatorCommand: (webContentsId: number, command: AnnotatorHostCommand) =>
      ipcRenderer.invoke(
        'izzy:browser:annotator-command',
        webContentsId,
        command,
      ) as Promise<boolean>,
    captureGuestRegion: (
      webContentsId: number,
      rect: CaptureRectInput,
      opts?: { readonly maxWidth?: number; readonly quality?: number },
    ) =>
      ipcRenderer.invoke(
        'izzy:browser:capture-guest-region',
        webContentsId,
        rect,
        opts,
      ) as Promise<CapturedRegionImage | null>,
    onAnnotatorEvent: (listener: (envelope: BrowserAnnotatorPageEventEnvelope) => void) => {
      const handler = (_event: IpcRendererEvent, envelope: unknown) => {
        if (envelope && typeof envelope === 'object') {
          listener(envelope as BrowserAnnotatorPageEventEnvelope);
        }
      };
      ipcRenderer.on('izzy:browser:annotator-event', handler);
      return () => {
        ipcRenderer.removeListener('izzy:browser:annotator-event', handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('izzyDesktop', bridge);
