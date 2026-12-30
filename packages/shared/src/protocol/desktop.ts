import type { FileAttachment } from '../domain/session';
import type { AnnotatorHostCommand, AnnotatorPageEvent } from '../webAnnotator/protocol';
import type { ApiErrorCode } from './errors';

export interface CapturedRegionImage {
  readonly mimeType: 'image/jpeg' | 'image/png';
  readonly dataBase64: string;
  readonly width: number;
  readonly height: number;
}

export interface CaptureRectInput {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BrowserAnnotatorPageEventEnvelope {
  readonly workspaceKey: string;
  readonly webContentsId: number;
  readonly event: AnnotatorPageEvent;
}

export interface DaemonConnectionInfo {
  readonly baseUrl: string;
  readonly token: string;
}

export interface PickedDesktopDirectory {
  readonly path: string;
  readonly name: string;
}

export type DesktopLocalAttachmentResult =
  | { readonly status: 'ok'; readonly attachment: FileAttachment }
  | { readonly status: 'unsupported' }
  | {
      readonly status: 'error';
      readonly httpStatus: number;
      readonly code: ApiErrorCode;
      readonly message: string;
    };

export interface IzzyDesktopBridge {
  getDaemonConnection(): Promise<DaemonConnectionInfo>;
  pickDirectory(): Promise<PickedDesktopDirectory | null>;
  ingestLocalAttachment?: (
    workspaceId: string,
    file: File,
  ) => Promise<DesktopLocalAttachmentResult>;
  openExternalUrl(url: string): Promise<boolean>;
  writeClipboardText?: (text: string) => Promise<boolean>;
  revealInFinder(filePath: string): Promise<boolean>;
  openLocalPath(filePath: string): Promise<boolean>;
  consumePendingNavigation(): Promise<string | null>;
  onNavigate(listener: (url: string) => void): () => void;
  captureWindowRegion?: (
    rect: CaptureRectInput,
    opts?: { readonly maxWidth?: number; readonly quality?: number },
  ) => Promise<CapturedRegionImage | null>;
  readonly browser: {
    toggleDevTools(webContentsId: number): Promise<boolean>;
    registerWebview(workspaceKey: string, webContentsId: number): Promise<boolean>;
    unregisterWebview(workspaceKey: string, webContentsId: number): Promise<void>;
    sendAnnotatorCommand?: (
      webContentsId: number,
      command: AnnotatorHostCommand,
    ) => Promise<boolean>;
    captureGuestRegion?: (
      webContentsId: number,
      rect: CaptureRectInput,
      opts?: { readonly maxWidth?: number; readonly quality?: number },
    ) => Promise<CapturedRegionImage | null>;
    onAnnotatorEvent?: (
      listener: (envelope: BrowserAnnotatorPageEventEnvelope) => void,
    ) => () => void;
  };
}

declare global {
  interface Window {
    izzyDesktop?: IzzyDesktopBridge;
  }
}
