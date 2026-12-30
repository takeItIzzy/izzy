import {
  WEB_ANNOTATOR_RUNTIME_SCRIPT,
  type AnnotatorHostCommand,
  type AnnotatorPageEvent,
  type BrowserAnnotatorPageEventEnvelope,
  type CapturedRegionImage,
  type CaptureRectInput,
} from '@izzy/shared';
import type { WebContents } from 'electron';
import type { CdpSession, CdpSessionPool } from './cdpSession';

export const ANNOTATOR_WORLD_NAME = 'izzy-web-annotator';
export const ANNOTATOR_BINDING_NAME = '__izzyWebAnnotatorEmit';

interface GuestAnnotatorEntry {
  readonly webContentsId: number;
  readonly wc: WebContents;
  readonly cdp: CdpSession;
  readonly bindingUnsub: () => void;
  readonly detachUnsub: () => void;
  readonly onNavigate: () => void;
  modeEnabled: boolean;
  pinCount: number;
  scriptInstalled: boolean;
  worldContextId: number | null;
  injectPromise: Promise<number> | null;
}

function applyCommandState(entry: GuestAnnotatorEntry, command: AnnotatorHostCommand): void {
  if (command.type === 'set_mode') {
    entry.modeEnabled = command.enabled;
  } else if (command.type === 'sync_pins') {
    entry.pinCount = command.pins.length;
  }
}

export function shouldLazyInjectForCommand(command: AnnotatorHostCommand): boolean {
  if (command.type === 'set_mode') return command.enabled;
  if (command.type === 'sync_pins') return command.pins.length > 0;
  return false;
}

export function clampCaptureRect(
  raw: CaptureRectInput,
  maxWidth: number,
  maxHeight: number,
  zoomFactor = 1,
): Electron.Rectangle | null {
  if (
    !Number.isFinite(raw.x) ||
    !Number.isFinite(raw.y) ||
    !Number.isFinite(raw.width) ||
    !Number.isFinite(raw.height) ||
    raw.width <= 0 ||
    raw.height <= 0
  ) {
    return null;
  }
  const scale = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  const boundW = Math.max(1, Math.floor(maxWidth));
  const boundH = Math.max(1, Math.floor(maxHeight));
  const x = Math.min(Math.max(0, Math.floor(raw.x * scale)), boundW - 1);
  const y = Math.min(Math.max(0, Math.floor(raw.y * scale)), boundH - 1);
  const right = Math.min(boundW, Math.ceil((raw.x + raw.width) * scale));
  const bottom = Math.min(boundH, Math.ceil((raw.y + raw.height) * scale));
  const width = Math.max(1, right - x);
  const height = Math.max(1, bottom - y);
  return { x, y, width, height };
}

export function encodeCapturedNativeImage(
  image: Electron.NativeImage,
  opts?: { readonly maxWidth?: number; readonly quality?: number },
): CapturedRegionImage | null {
  if (image.isEmpty()) return null;
  const maxWidth = Math.max(64, Math.min(1920, Math.round(opts?.maxWidth ?? 960)));
  const quality = Math.max(40, Math.min(95, Math.round(opts?.quality ?? 85)));
  const size = image.getSize();
  const resized = size.width > maxWidth ? image.resize({ width: maxWidth }) : image;
  const finalSize = resized.getSize();
  const jpeg = resized.toJPEG(quality);
  return {
    mimeType: 'image/jpeg',
    dataBase64: jpeg.toString('base64'),
    width: Math.max(1, finalSize.width),
    height: Math.max(1, finalSize.height),
  };
}

export class BrowserAnnotatorController {
  private readonly entries = new Map<number, GuestAnnotatorEntry>();

  constructor(
    private readonly deps: {
      readonly cdpPool: CdpSessionPool;
      readonly getWebContentsById: (webContentsId: number) => WebContents | undefined;
      readonly getWorkspaceKeyByWebContentsId: (webContentsId: number) => string | null;
      readonly onPageEvent: (envelope: BrowserAnnotatorPageEventEnvelope) => void;
      readonly runtimeScript?: string;
    },
  ) {}

  isActive(webContentsId: number): boolean {
    const entry = this.entries.get(webContentsId);
    return Boolean(entry && (entry.modeEnabled || entry.pinCount > 0));
  }

  async sendCommand(webContentsId: number, command: AnnotatorHostCommand): Promise<boolean> {
    const wc = this.deps.getWebContentsById(webContentsId);
    if (!wc || wc.isDestroyed()) return false;

    const existing = this.entries.get(webContentsId);
    if (existing) {
      applyCommandState(existing, command);
    }
    if ((!existing || existing.worldContextId === null) && !shouldLazyInjectForCommand(command)) {
      return true;
    }

    const entry = await this.ensureInjected(wc, command);
    if (!entry || wc.isDestroyed()) return false;

    const expression = `globalThis.__izzyWebAnnotatorDispatch?.(${JSON.stringify(command)})`;
    await entry.cdp.send('Runtime.evaluate', {
      contextId: entry.worldContextId!,
      expression,
      returnByValue: true,
    });
    return true;
  }

  private async ensureInjected(
    wc: WebContents,
    initialCommand?: AnnotatorHostCommand,
  ): Promise<GuestAnnotatorEntry | null> {
    const cdp = this.deps.cdpPool.getOrCreate(wc);
    let entry = this.entries.get(wc.id);
    if (!entry) {
      const bindingUnsub = cdp.onBindingCalled(ANNOTATOR_BINDING_NAME, (payload) => {
        let parsed: AnnotatorPageEvent;
        try {
          parsed = JSON.parse(payload) as AnnotatorPageEvent;
        } catch {
          return;
        }
        if (!parsed || typeof parsed.type !== 'string') return;
        const workspaceKey = this.deps.getWorkspaceKeyByWebContentsId(wc.id);
        if (!workspaceKey) return;
        this.deps.onPageEvent({ workspaceKey, webContentsId: wc.id, event: parsed });
      });
      const detachUnsub =
        cdp.onDetached?.(() => {
          const cur = this.entries.get(wc.id);
          if (cur) {
            cur.scriptInstalled = false;
            cur.worldContextId = null;
            cur.injectPromise = null;
          }
        }) ?? (() => {});
      const onNavigate = () => {
        const cur = this.entries.get(wc.id);
        if (cur) {
          cur.worldContextId = null;
          cur.injectPromise = null;
        }
      };
      wc.on('did-navigate', onNavigate);
      entry = {
        webContentsId: wc.id,
        wc,
        cdp,
        bindingUnsub,
        detachUnsub,
        onNavigate,
        modeEnabled: false,
        pinCount: 0,
        scriptInstalled: false,
        worldContextId: null,
        injectPromise: null,
      };
      if (initialCommand) {
        applyCommandState(entry, initialCommand);
      }
      this.entries.set(wc.id, entry);
    }

    if (entry.worldContextId !== null) return entry;
    if (entry.injectPromise) {
      await entry.injectPromise;
      return entry.worldContextId !== null ? entry : null;
    }

    const script = this.deps.runtimeScript ?? WEB_ANNOTATOR_RUNTIME_SCRIPT;
    entry.injectPromise = (async () => {
      await cdp.ensureAttached();
      if (!entry!.scriptInstalled) {
        await cdp.send('Runtime.addBinding', {
          name: ANNOTATOR_BINDING_NAME,
          executionContextName: ANNOTATOR_WORLD_NAME,
        });
        await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
          source: script,
          worldName: ANNOTATOR_WORLD_NAME,
        });
        entry!.scriptInstalled = true;
      }

      const tree = await cdp.send<{ frameTree?: { frame?: { id?: string } } }>('Page.getFrameTree');
      const frameId = tree.frameTree?.frame?.id;
      if (!frameId) {
        throw new Error('Failed to resolve main frame id for web annotator injection');
      }
      const world = await cdp.send<{ executionContextId?: number }>('Page.createIsolatedWorld', {
        frameId,
        worldName: ANNOTATOR_WORLD_NAME,
      });
      const contextId = world.executionContextId;
      if (typeof contextId !== 'number') {
        throw new Error('Failed to create isolated world for web annotator');
      }
      await cdp.send('Runtime.evaluate', {
        contextId,
        expression: script,
        returnByValue: true,
      });
      entry!.worldContextId = contextId;
      return contextId;
    })();

    try {
      await entry.injectPromise;
      return entry;
    } catch {
      entry.injectPromise = null;
      return null;
    }
  }

  disposeByWebContentsId(webContentsId: number): void {
    const entry = this.entries.get(webContentsId);
    if (!entry) return;
    this.entries.delete(webContentsId);
    entry.bindingUnsub();
    entry.detachUnsub();
    if (!entry.wc.isDestroyed()) {
      entry.wc.removeListener('did-navigate', entry.onNavigate);
    }
  }

  disposeAll(): void {
    for (const id of [...this.entries.keys()]) {
      this.disposeByWebContentsId(id);
    }
  }
}
