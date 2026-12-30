import type { BrowserPageState, BrowserWaitUntil } from '@izzy/shared';
import type { WebContents } from 'electron';
import type { CdpSession } from './cdpSession';

export interface ResolvedElementBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly objectId?: string;
}

export type EditingCommandName = 'selectAll' | 'copy' | 'cut' | 'paste' | 'undo' | 'redo';

export interface ElectronKeyInputPlan {
  readonly events: readonly Electron.KeyboardInputEvent[];
  readonly editingCommand?: EditingCommandName;
}

const ELECTRON_MODIFIERS: Record<string, 'alt' | 'control' | 'meta' | 'shift'> = {
  alt: 'alt',
  control: 'control',
  ctrl: 'control',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  shift: 'shift',
};

const ELECTRON_SPECIAL_KEYS: Record<string, { readonly keyCode: string; readonly char?: string }> = {
  enter: { keyCode: 'Return', char: '\r' },
  return: { keyCode: 'Return', char: '\r' },
  escape: { keyCode: 'Escape' },
  esc: { keyCode: 'Escape' },
  tab: { keyCode: 'Tab' },
  backspace: { keyCode: 'Backspace' },
  delete: { keyCode: 'Delete' },
  space: { keyCode: 'Space', char: ' ' },
  ' ': { keyCode: 'Space', char: ' ' },
  arrowup: { keyCode: 'Up' },
  up: { keyCode: 'Up' },
  arrowdown: { keyCode: 'Down' },
  down: { keyCode: 'Down' },
  arrowleft: { keyCode: 'Left' },
  left: { keyCode: 'Left' },
  arrowright: { keyCode: 'Right' },
  right: { keyCode: 'Right' },
  home: { keyCode: 'Home' },
  end: { keyCode: 'End' },
  pageup: { keyCode: 'PageUp' },
  pagedown: { keyCode: 'PageDown' },
};

export function normalizeGuestNavigationUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Navigation URL cannot be empty');
  }
  if (trimmed.toLowerCase() === 'about:blank') return 'about:blank';
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported navigation protocol: ${parsed.protocol}`);
  }
  return candidate;
}

export async function readPageState(
  workspaceId: string,
  wc: WebContents,
  cdp: CdpSession,
): Promise<BrowserPageState> {
  let viewport = { width: 0, height: 0 };
  try {
    const dim = await cdp.send<{ result?: { value?: string } }>('Runtime.evaluate', {
      expression: 'JSON.stringify({ width: window.innerWidth, height: window.innerHeight })',
      returnByValue: true,
    });
    if (dim.result?.value) {
      const parsed = JSON.parse(dim.result.value) as { width?: number; height?: number };
      viewport = {
        width: Math.max(0, Math.round(parsed.width ?? 0)),
        height: Math.max(0, Math.round(parsed.height ?? 0)),
      };
    }
  } catch {
    // Ignore transient eval errors while navigating
  }

  return {
    workspaceId,
    mounted: !wc.isDestroyed(),
    url: wc.getURL() || 'about:blank',
    title: wc.getTitle() || '',
    isLoading: wc.isLoading(),
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
    viewport,
  };
}

export async function waitForGuestNavigation(
  wc: WebContents,
  waitUntil: BrowserWaitUntil,
  timeoutMs: number,
  trigger: () => void | Promise<void>,
): Promise<void> {
  if (waitUntil === 'commit') {
    await trigger();
    return;
  }

  const targetEvent = waitUntil === 'domcontentloaded' ? 'dom-ready' : 'did-finish-load';
  let resolved = false;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Navigation timed out after ${timeoutMs}ms waiting for ${waitUntil}`));
    }, timeoutMs);

    const onDone = () => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve();
    };

    const onFail = (_ev: Electron.Event, errorCode: number, errorDescription: string, _url: string, isMainFrame: boolean) => {
      if (!isMainFrame || errorCode === -3 /* ERR_ABORTED */ || resolved) return;
      resolved = true;
      cleanup();
      reject(new Error(`Navigation failed (${errorCode}): ${errorDescription}`));
    };

    const onDestroyed = () => {
      if (resolved) return;
      resolved = true;
      cleanup();
      reject(new Error('Browser webContents was destroyed during navigation'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      if (!wc.isDestroyed()) {
        if (targetEvent === 'dom-ready') {
          wc.removeListener('dom-ready', onDone);
        } else {
          wc.removeListener('did-finish-load', onDone);
        }
        wc.removeListener('did-fail-load', onFail);
        wc.removeListener('destroyed', onDestroyed);
      }
    };

    if (targetEvent === 'dom-ready') {
      wc.once('dom-ready', onDone);
    } else {
      wc.once('did-finish-load', onDone);
    }
    wc.on('did-fail-load', onFail);
    wc.once('destroyed', onDestroyed);

    Promise.resolve(trigger()).catch((err) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      reject(err);
    });
  });
}

export async function resolveElementObjectId(
  cdp: CdpSession,
  locator: { readonly ref?: string; readonly selector?: string },
): Promise<string> {
  if (locator.ref) {
    const backendNodeId = cdp.getBackendNodeId(locator.ref);
    if (!backendNodeId) {
      throw new Error(
        `Unknown or stale element ref "${locator.ref}". Call browser_inspect to refresh snapshot refs.`,
      );
    }
    const resolved = await cdp.send<{ object?: { objectId?: string } }>('DOM.resolveNode', {
      backendNodeId,
    });
    const objectId = resolved.object?.objectId;
    if (!objectId) {
      throw new Error(`Element ref "${locator.ref}" is no longer attached to the DOM.`);
    }
    return objectId;
  }

  if (locator.selector) {
    const evalRes = await cdp.send<{ result?: { objectId?: string; subtype?: string } }>(
      'Runtime.evaluate',
      {
        expression: `document.querySelector(${JSON.stringify(locator.selector)})`,
        returnByValue: false,
      },
    );
    const objectId = evalRes.result?.objectId;
    if (!objectId || evalRes.result?.subtype === 'null') {
      throw new Error(`No element matched selector "${locator.selector}".`);
    }
    return objectId;
  }

  throw new Error('Target locator requires either "ref" or "selector".');
}

export async function resolveElementBox(
  cdp: CdpSession,
  locator: { readonly ref?: string; readonly selector?: string },
): Promise<ResolvedElementBox> {
  const objectId = await resolveElementObjectId(cdp, locator);
  const res = await cdp.send<{ result?: { value?: string } }>('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: `function() {
      this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = this.getBoundingClientRect();
      return JSON.stringify({ x: r.left, y: r.top, width: r.width, height: r.height });
    }`,
    returnByValue: true,
  });
  if (!res.result?.value) {
    throw new Error('Failed to compute bounding box for target element.');
  }
  const rect = JSON.parse(res.result.value) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error('Target element has zero rendered size.');
  }
  return {
    ...rect,
    centerX: rect.x + rect.width / 2,
    centerY: rect.y + rect.height / 2,
    objectId,
  };
}

export async function focusElement(
  cdp: CdpSession,
  locator: { readonly ref?: string; readonly selector?: string },
): Promise<string> {
  const objectId = await resolveElementObjectId(cdp, locator);
  await cdp.send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: `function() {
      this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      if (typeof this.focus === 'function') this.focus();
    }`,
    returnByValue: true,
  });
  return objectId;
}

export function buildKeyInputPlan(
  rawCombo: string,
  platform: NodeJS.Platform = process.platform,
): ElectronKeyInputPlan {
  const parts =
    rawCombo === ' '
      ? [' ']
      : rawCombo
          .split('+')
          .map((p) => p.trim())
          .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('Key combination cannot be empty');
  }

  const keyPart = parts.pop()!;
  const modifiers: Array<'alt' | 'control' | 'meta' | 'shift'> = [];
  for (const mod of parts) {
    const mapped = ELECTRON_MODIFIERS[mod.toLowerCase()];
    if (!mapped) {
      throw new Error(`Unsupported key modifier: "${mod}"`);
    }
    if (!modifiers.includes(mapped)) {
      modifiers.push(mapped);
    }
  }

  const hasAlt = modifiers.includes('alt');
  const hasCtrl = modifiers.includes('control');
  const hasMeta = modifiers.includes('meta');
  const hasShift = modifiers.includes('shift');
  const isPrimaryMod =
    platform === 'darwin' ? hasMeta && !hasCtrl && !hasAlt : hasCtrl && !hasMeta && !hasAlt;

  const lowerKey = keyPart.toLowerCase();
  if (isPrimaryMod) {
    if (!hasShift && lowerKey === 'a') return { events: [], editingCommand: 'selectAll' };
    if (!hasShift && lowerKey === 'c') return { events: [], editingCommand: 'copy' };
    if (!hasShift && lowerKey === 'x') return { events: [], editingCommand: 'cut' };
    if (!hasShift && lowerKey === 'v') return { events: [], editingCommand: 'paste' };
    if (!hasShift && lowerKey === 'z') return { events: [], editingCommand: 'undo' };
    if (hasShift && lowerKey === 'z') return { events: [], editingCommand: 'redo' };
  }

  const modOpts = modifiers.length > 0 ? { modifiers } : {};
  const special = ELECTRON_SPECIAL_KEYS[lowerKey];
  if (special) {
    const events: Electron.KeyboardInputEvent[] = [
      { type: 'keyDown', keyCode: special.keyCode, ...modOpts },
    ];
    if (special.char && !hasCtrl && !hasMeta && !hasAlt) {
      events.push({ type: 'char', keyCode: special.char, ...modOpts });
    }
    events.push({ type: 'keyUp', keyCode: special.keyCode, ...modOpts });
    return { events };
  }

  const isSinglePrintable = keyPart.length === 1;
  const keyCode = isSinglePrintable && /[a-z]/i.test(keyPart) ? keyPart.toUpperCase() : keyPart;
  const charValue =
    isSinglePrintable && !hasCtrl && !hasMeta && !hasAlt
      ? hasShift && /[a-z]/i.test(keyPart)
        ? keyPart.toUpperCase()
        : keyPart
      : undefined;

  const events: Electron.KeyboardInputEvent[] = [{ type: 'keyDown', keyCode, ...modOpts }];
  if (charValue !== undefined) {
    events.push({ type: 'char', keyCode: charValue, ...modOpts });
  }
  events.push({ type: 'keyUp', keyCode, ...modOpts });
  return { events };
}

export async function dispatchKeyCombo(wc: WebContents, rawCombo: string): Promise<void> {
  if (wc.isDestroyed()) {
    throw new Error('Browser webContents has been destroyed');
  }
  const plan = buildKeyInputPlan(rawCombo);
  wc.setIgnoreMenuShortcuts(true);
  try {
    if (plan.editingCommand) {
      wc[plan.editingCommand]();
    } else {
      for (const event of plan.events) {
        wc.sendInputEvent(event);
      }
    }
    await sleepMs(0);
  } finally {
    if (!wc.isDestroyed()) {
      wc.setIgnoreMenuShortcuts(false);
    }
  }
}

export async function typeTextIntoGuest(wc: WebContents, text: string): Promise<void> {
  if (!text) return;
  if (wc.isDestroyed()) {
    throw new Error('Browser webContents has been destroyed');
  }
  await wc.insertText(text);
  await sleepMs(0);
}

export async function clearEditableElement(cdp: CdpSession, objectId: string): Promise<void> {
  await cdp.send('Runtime.callFunctionOn', {
    objectId,
    functionDeclaration: `function() {
      if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) {
        if (this.value.length === 0) return;
        const proto = this instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(this, '');
        else this.value = '';
        this.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      if (this.isContentEditable) {
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(this);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        const deleted = document.execCommand && document.execCommand('delete');
        if (!deleted) {
          this.textContent = '';
          this.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
        }
      }
    }`,
    returnByValue: true,
  });
}

export async function settleOneFrame(cdp: CdpSession, maxWaitMs = 50): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      cdp.send('Runtime.evaluate', {
        expression: 'new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)))',
        awaitPromise: true,
      }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxWaitMs);
      }),
    ]);
  } catch {
    // Best-effort render settle; ignore transient eval errors after navigation
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function sleepMs(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}
