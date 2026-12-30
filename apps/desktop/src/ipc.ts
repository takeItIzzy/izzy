import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, clipboard, dialog, ipcMain, shell, webContents } from 'electron';
import type {
  AnnotatorHostCommand,
  ApiErrorResponse,
  CapturedRegionImage,
  CaptureRectInput,
  DesktopLocalAttachmentResult,
  PickedDesktopDirectory,
  UploadAttachmentsResponse,
} from '@izzy/shared';
import {
  clampCaptureRect,
  encodeCapturedNativeImage,
  type BrowserAnnotatorController,
} from './browser/browserAnnotator';
import type { BrowserRegistry } from './browser/browserRegistry';
import type { DaemonSupervisor } from './daemonSupervisor';

export function registerDesktopIpc(opts: {
  readonly getWindow: () => BrowserWindow | null;
  readonly daemon: DaemonSupervisor;
  readonly attachedGuestIds: ReadonlySet<number>;
  readonly browserRegistry: BrowserRegistry;
  readonly browserAnnotator: BrowserAnnotatorController;
  readonly consumePendingNavigation: () => string | null;
}): void {
  ipcMain.handle('izzy:get-daemon-connection', async () => opts.daemon.getConnection());
  ipcMain.handle('izzy:consume-pending-navigation', () => opts.consumePendingNavigation());

  ipcMain.handle('izzy:pick-directory', async (): Promise<PickedDesktopDirectory | null> => {
    const dialogOpts = {
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    const win = opts.getWindow();
    const res =
      win && !win.isDestroyed()
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const chosen = res.filePaths[0]!;
    return {
      path: chosen,
      name: path.basename(chosen) || chosen,
    };
  });

  ipcMain.handle('izzy:browser:toggle-devtools', (_ev, webContentsId: unknown): boolean => {
    if (
      typeof webContentsId !== 'number' ||
      !Number.isInteger(webContentsId) ||
      !opts.attachedGuestIds.has(webContentsId)
    ) {
      return false;
    }
    const wc = webContents.fromId(webContentsId);
    if (!wc || wc.isDestroyed()) {
      return false;
    }
    if (wc.isDevToolsOpened()) {
      wc.closeDevTools();
      return false;
    }
    wc.openDevTools({ mode: 'detach' });
    return true;
  });

  ipcMain.handle(
    'izzy:browser:register-webview',
    (_ev, workspaceKey: unknown, webContentsId: unknown): boolean => {
      if (
        typeof workspaceKey !== 'string' ||
        !workspaceKey.trim() ||
        typeof webContentsId !== 'number' ||
        !Number.isInteger(webContentsId)
      ) {
        return false;
      }
      return opts.browserRegistry.register(workspaceKey, webContentsId);
    },
  );

  ipcMain.handle(
    'izzy:browser:unregister-webview',
    (_ev, workspaceKey: unknown, webContentsId: unknown): void => {
      if (
        typeof workspaceKey !== 'string' ||
        !workspaceKey.trim() ||
        typeof webContentsId !== 'number' ||
        !Number.isInteger(webContentsId)
      ) {
        return;
      }
      opts.browserRegistry.unregister(workspaceKey, webContentsId);
    },
  );

  ipcMain.handle(
    'izzy:browser:annotator-command',
    async (_ev, webContentsId: unknown, command: unknown): Promise<boolean> => {
      if (
        typeof webContentsId !== 'number' ||
        !Number.isInteger(webContentsId) ||
        !opts.attachedGuestIds.has(webContentsId) ||
        !command ||
        typeof command !== 'object' ||
        typeof (command as { type?: unknown }).type !== 'string'
      ) {
        return false;
      }
      try {
        return await opts.browserAnnotator.sendCommand(
          webContentsId,
          command as AnnotatorHostCommand,
        );
      } catch {
        return false;
      }
    },
  );

  ipcMain.handle(
    'izzy:capture-window-region',
    async (
      _ev,
      rawRect: unknown,
      rawOpts?: unknown,
    ): Promise<CapturedRegionImage | null> => {
      const win = opts.getWindow();
      if (!win || win.isDestroyed() || !rawRect || typeof rawRect !== 'object') return null;
      const [contentW, contentH] = win.getContentSize();
      const clamped = clampCaptureRect(rawRect as CaptureRectInput, contentW, contentH);
      if (!clamped) return null;
      try {
        const image = await win.webContents.capturePage(clamped);
        return encodeCapturedNativeImage(
          image,
          rawOpts && typeof rawOpts === 'object'
            ? (rawOpts as { maxWidth?: number; quality?: number })
            : undefined,
        );
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle(
    'izzy:browser:capture-guest-region',
    async (
      _ev,
      webContentsId: unknown,
      rawRect: unknown,
      rawOpts?: unknown,
    ): Promise<CapturedRegionImage | null> => {
      if (
        typeof webContentsId !== 'number' ||
        !Number.isInteger(webContentsId) ||
        !opts.attachedGuestIds.has(webContentsId) ||
        !rawRect ||
        typeof rawRect !== 'object'
      ) {
        return null;
      }
      const wc = webContents.fromId(webContentsId);
      if (!wc || wc.isDestroyed()) return null;
      try {
        const zoom = wc.getZoomFactor?.() ?? 1;
        const size = (await wc.executeJavaScript(
          '({ w: window.innerWidth, h: window.innerHeight })',
          false,
        )) as { w?: number; h?: number } | null;
        const maxW = typeof size?.w === 'number' && size.w > 0 ? size.w * zoom : 1920;
        const maxH = typeof size?.h === 'number' && size.h > 0 ? size.h * zoom : 1920;
        const clamped = clampCaptureRect(rawRect as CaptureRectInput, maxW, maxH, zoom);
        if (!clamped) return null;
        const image = await wc.capturePage(clamped);
        return encodeCapturedNativeImage(
          image,
          rawOpts && typeof rawOpts === 'object'
            ? (rawOpts as { maxWidth?: number; quality?: number })
            : undefined,
        );
      } catch {
        return null;
      }
    },
  );

  ipcMain.handle('izzy:open-external-url', async (_ev, rawUrl: unknown): Promise<boolean> => {
    if (typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    try {
      await shell.openExternal(trimmed);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('izzy:write-clipboard-text', (_ev, rawText: unknown): boolean => {
    if (typeof rawText !== 'string') return false;
    try {
      clipboard.writeText(rawText);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(
    'izzy:ingest-local-attachment',
    async (_ev, workspaceId: unknown, rawEntry: unknown): Promise<DesktopLocalAttachmentResult> => {
      if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
        return {
          status: 'error',
          httpStatus: 400,
          code: 'VALIDATION_ERROR',
          message: 'Invalid workspaceId',
        };
      }
      if (!rawEntry || typeof rawEntry !== 'object') {
        return { status: 'unsupported' };
      }
      const entry = rawEntry as { path?: unknown; name?: unknown; mimeType?: unknown };
      const rawPath = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (!rawPath || rawPath.includes('\0') || !path.isAbsolute(rawPath)) {
        return { status: 'unsupported' };
      }
      const conn = opts.daemon.getConnection();
      const baseUrl = conn.baseUrl.replace(/\/+$/, '');
      const payload = {
        files: [
          {
            path: rawPath,
            ...(typeof entry.name === 'string' && entry.name.trim() ? { name: entry.name.trim() } : {}),
            ...(typeof entry.mimeType === 'string' && entry.mimeType.trim()
              ? { mimeType: entry.mimeType.trim() }
              : {}),
          },
        ],
      };
      try {
        const res = await fetch(`${baseUrl}/api/workspaces/${encodeURIComponent(workspaceId)}/attachments/local`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${conn.token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const json = (await res.json()) as UploadAttachmentsResponse;
          const attachment = json.attachments[0];
          if (attachment) return { status: 'ok', attachment };
          return {
            status: 'error',
            httpStatus: 500,
            code: 'VALIDATION_ERROR',
            message: 'Empty attachment response from daemon',
          };
        }
        try {
          const errJson = (await res.json()) as ApiErrorResponse;
          if (errJson?.error?.code) {
            return {
              status: 'error',
              httpStatus: res.status,
              code: errJson.error.code,
              message: errJson.error.message,
            };
          }
        } catch {
          // Fall through to generic status error
        }
        return {
          status: 'error',
          httpStatus: res.status,
          code: 'VALIDATION_ERROR',
          message: `HTTP ${res.status} ${res.statusText}`,
        };
      } catch (err) {
        return {
          status: 'error',
          httpStatus: 500,
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Local attachment ingest failed',
        };
      }
    },
  );

  ipcMain.handle('izzy:reveal-in-finder', (_ev, rawPath: unknown): boolean => {
    if (typeof rawPath !== 'string') return false;
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes('\0') || !path.isAbsolute(trimmed)) return false;
    if (!fs.existsSync(trimmed)) return false;
    try {
      shell.showItemInFolder(trimmed);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('izzy:open-local-path', async (_ev, rawPath: unknown): Promise<boolean> => {
    if (typeof rawPath !== 'string') return false;
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes('\0') || !path.isAbsolute(trimmed)) return false;
    if (!fs.existsSync(trimmed)) return false;
    try {
      const errMsg = await shell.openPath(trimmed);
      return errMsg === '';
    } catch {
      return false;
    }
  });
}
