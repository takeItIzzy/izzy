import type {
  BrowserActionStep,
  BrowserSnapshotResult,
  DesktopBrowserActData,
  DesktopBrowserEvalData,
  DesktopBrowserInspectData,
  DesktopBrowserRpcRequest,
  DesktopBrowserScreenshotData,
} from '@izzy/shared';
import type { WebContents } from 'electron';
import { buildAccessibilitySnapshot, type RawAxNode } from './axSnapshot';
import {
  clearEditableElement,
  dispatchKeyCombo,
  focusElement,
  normalizeGuestNavigationUrl,
  readPageState,
  resolveElementBox,
  resolveElementObjectId,
  settleOneFrame,
  sleepMs,
  typeTextIntoGuest,
  waitForGuestNavigation,
} from './browserDomHelpers';
import type { CdpSession } from './cdpSession';

const MAX_EVAL_JSON_CHARS = 32_000;

async function captureAxSnapshot(
  wc: WebContents,
  cdp: CdpSession,
  interactiveOnly: boolean,
  maxNodes: number,
): Promise<BrowserSnapshotResult> {
  const axRes = await cdp.send<{ nodes?: RawAxNode[] }>('Accessibility.getFullAXTree');
  const built = buildAccessibilitySnapshot(axRes.nodes ?? [], {
    url: wc.getURL() || 'about:blank',
    title: wc.getTitle() || '',
    interactiveOnly,
    maxNodes,
  });
  cdp.setRefMap(built.refToBackendNodeId);
  return built.result;
}

export async function executeInspect(
  wc: WebContents,
  cdp: CdpSession,
  req: Extract<DesktopBrowserRpcRequest, { op: 'inspect' }>,
): Promise<DesktopBrowserInspectData> {
  const sections = new Set(req.include);
  const needsCdp = sections.has('state') || sections.has('snapshot');
  const collect = async (): Promise<DesktopBrowserInspectData> => {
    const out: {
      state?: DesktopBrowserInspectData['state'];
      snapshot?: DesktopBrowserInspectData['snapshot'];
      console?: DesktopBrowserInspectData['console'];
      network?: DesktopBrowserInspectData['network'];
    } = {};

    if (sections.has('state')) {
      out.state = await readPageState(req.workspaceId, wc, cdp);
    }
    if (sections.has('snapshot')) {
      out.snapshot = await captureAxSnapshot(wc, cdp, req.interactiveOnly, req.maxNodes);
    }
    if (sections.has('console')) {
      out.console = cdp.getConsoleEntries({
        levels: req.consoleLevels,
        limit: req.consoleLimit,
        clear: req.consoleClear,
      });
    }
    if (sections.has('network')) {
      out.network = cdp.getNetworkEntries({
        failedOnly: req.networkFailedOnly,
        urlContains: req.networkUrlContains,
        limit: req.networkLimit,
        clear: req.networkClear,
      });
    }
    return out;
  };
  return needsCdp ? cdp.runWithAttached(collect) : collect();
}

export async function executeScreenshot(
  wc: WebContents,
  cdp: CdpSession,
  req: Extract<DesktopBrowserRpcRequest, { op: 'screenshot' }>,
): Promise<DesktopBrowserScreenshotData> {
  let cropRect: Electron.Rectangle | undefined;
  if (req.ref || req.selector) {
    const box = await cdp.runWithAttached(() =>
      resolveElementBox(cdp, { ref: req.ref, selector: req.selector }),
    );
    cropRect = {
      x: Math.max(0, Math.floor(box.x)),
      y: Math.max(0, Math.floor(box.y)),
      width: Math.max(1, Math.ceil(box.width)),
      height: Math.max(1, Math.ceil(box.height)),
    };
  }

  // Always capture via Electron native capturePage() — works reliably even while hidden behind host UI.
  let image = cropRect ? await wc.capturePage(cropRect) : await wc.capturePage();
  if (image.isEmpty()) {
    throw new Error('Captured screenshot image is empty (page may still be initializing).');
  }

  const size = image.getSize();
  if (size.width > req.maxWidth) {
    image = image.resize({ width: req.maxWidth });
  }
  const finalSize = image.getSize();
  const buffer = req.format === 'jpeg' ? image.toJPEG(req.quality) : image.toPNG();

  return {
    mimeType: req.format === 'jpeg' ? 'image/jpeg' : 'image/png',
    dataBase64: buffer.toString('base64'),
    width: Math.max(1, finalSize.width),
    height: Math.max(1, finalSize.height),
    url: wc.getURL() || 'about:blank',
    title: wc.getTitle() || '',
  };
}

async function runSingleStep(
  wc: WebContents,
  cdp: CdpSession,
  step: BrowserActionStep,
): Promise<void> {
  switch (step.action) {
    case 'goto': {
      const targetUrl = normalizeGuestNavigationUrl(step.url);
      await waitForGuestNavigation(wc, step.waitUntil, step.timeoutMs, () => wc.loadURL(targetUrl));
      return;
    }
    case 'reload': {
      await waitForGuestNavigation(wc, step.waitUntil, step.timeoutMs, () => {
        wc.reload();
      });
      return;
    }
    case 'back': {
      if (!wc.canGoBack()) return;
      await waitForGuestNavigation(wc, step.waitUntil, step.timeoutMs, () => {
        wc.goBack();
      });
      return;
    }
    case 'forward': {
      if (!wc.canGoForward()) return;
      await waitForGuestNavigation(wc, step.waitUntil, step.timeoutMs, () => {
        wc.goForward();
      });
      return;
    }
    case 'click': {
      let x = step.x;
      let y = step.y;
      if (step.ref || step.selector) {
        const box = await resolveElementBox(cdp, { ref: step.ref, selector: step.selector });
        x = box.centerX;
        y = box.centerY;
      }
      if (typeof x !== 'number' || typeof y !== 'number') {
        throw new Error('Click requires either ref, selector, or numeric (x, y) coordinates.');
      }
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      for (let count = 1; count <= step.clickCount; count++) {
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x,
          y,
          button: step.button,
          clickCount: count,
        });
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x,
          y,
          button: step.button,
          clickCount: count,
        });
      }
      return;
    }
    case 'fill': {
      if (step.mode === 'select') {
        const objectId = await resolveElementObjectId(cdp, {
          ref: step.ref,
          selector: step.selector,
        });
        await cdp.send('Runtime.callFunctionOn', {
          objectId,
          arguments: [{ value: step.value }],
          functionDeclaration: `function(val) {
            if (!(this instanceof HTMLSelectElement)) {
              throw new Error('Target element is not a <select> element');
            }
            const match = Array.from(this.options).find(o => o.value === val || o.text === val);
            if (!match) {
              throw new Error('No <option> matched value or label: ' + val);
            }
            this.value = match.value;
            this.dispatchEvent(new Event('input', { bubbles: true }));
            this.dispatchEvent(new Event('change', { bubbles: true }));
          }`,
          returnByValue: true,
        });
        return;
      }

      const objectId = await focusElement(cdp, { ref: step.ref, selector: step.selector });
      if (step.mode === 'fill') {
        const updated = await cdp.send<{ result?: { value?: boolean } }>('Runtime.callFunctionOn', {
          objectId,
          arguments: [{ value: step.value }, { value: step.clearFirst }],
          functionDeclaration: `function(val, clearFirst) {
            if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) {
              const proto = this instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
              const next = clearFirst ? val : (this.value + val);
              if (setter) setter.call(this, next);
              else this.value = next;
              this.dispatchEvent(new Event('input', { bubbles: true }));
              this.dispatchEvent(new Event('change', { bubbles: true }));
              return true;
            }
            return false;
          }`,
          returnByValue: true,
        });
        if (!updated.result?.value) {
          if (step.clearFirst) {
            await clearEditableElement(cdp, objectId);
          }
          if (step.value) {
            await typeTextIntoGuest(wc, step.value);
          }
        }
      } else {
        if (step.clearFirst) {
          await clearEditableElement(cdp, objectId);
        }
        if (step.value) {
          await typeTextIntoGuest(wc, step.value);
        }
      }
      if (step.submit) {
        await dispatchKeyCombo(wc, 'Enter');
      }
      return;
    }
    case 'press': {
      if (step.ref || step.selector) {
        await focusElement(cdp, { ref: step.ref, selector: step.selector });
      }
      await dispatchKeyCombo(wc, step.key);
      return;
    }
    case 'scroll': {
      if (step.ref || step.selector) {
        const box = await resolveElementBox(cdp, { ref: step.ref, selector: step.selector });
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel',
          x: box.centerX,
          y: box.centerY,
          deltaX: step.deltaX,
          deltaY: step.deltaY,
        });
      } else {
        await cdp.send('Runtime.evaluate', {
          expression: `window.scrollBy({ left: ${step.deltaX}, top: ${step.deltaY}, behavior: 'instant' })`,
          returnByValue: true,
        });
      }
      return;
    }
    case 'wait': {
      if (step.ms !== undefined && !step.text && !step.textGone && !step.selector) {
        await sleepMs(step.ms);
        return;
      }
      const deadline = Date.now() + step.timeoutMs;
      while (Date.now() <= deadline) {
        const probe = await cdp.send<{ result?: { value?: boolean } }>('Runtime.evaluate', {
          expression: `(() => {
            const bodyText = document.body ? document.body.innerText : '';
            const wantText = ${JSON.stringify(step.text ?? null)};
            const goneText = ${JSON.stringify(step.textGone ?? null)};
            const sel = ${JSON.stringify(step.selector ?? null)};
            if (wantText !== null && !bodyText.includes(wantText)) return false;
            if (goneText !== null && bodyText.includes(goneText)) return false;
            if (sel !== null && !document.querySelector(sel)) return false;
            return true;
          })()`,
          returnByValue: true,
        });
        if (probe.result?.value === true) {
          if (step.ms) await sleepMs(step.ms);
          return;
        }
        await sleepMs(100);
      }
      throw new Error(`Wait condition timed out after ${step.timeoutMs}ms.`);
    }
  }
}

export async function executeAct(
  wc: WebContents,
  cdp: CdpSession,
  req: Extract<DesktopBrowserRpcRequest, { op: 'act' }>,
): Promise<DesktopBrowserActData> {
  return cdp.runWithAttached(async () => {
    let completedSteps = 0;

    for (let i = 0; i < req.steps.length; i++) {
      const step = req.steps[i]!;
      try {
        await runSingleStep(wc, cdp, step);
        completedSteps++;
      } catch (err) {
        const state = await readPageState(req.workspaceId, wc, cdp);
        return {
          ok: false,
          completedSteps,
          failedStepIndex: i,
          error: err instanceof Error ? err.message : String(err),
          state,
        };
      }
    }

    const lastAction = req.steps.at(-1)?.action;
    if (
      req.returnSnapshot &&
      (lastAction === 'click' ||
        lastAction === 'fill' ||
        lastAction === 'press' ||
        lastAction === 'scroll')
    ) {
      await settleOneFrame(cdp);
    }
    const state = await readPageState(req.workspaceId, wc, cdp);
    const snapshot = req.returnSnapshot
      ? await captureAxSnapshot(wc, cdp, req.interactiveOnly, req.maxNodes)
      : undefined;
    return {
      ok: true,
      completedSteps,
      state,
      ...(snapshot ? { snapshot } : {}),
    };
  });
}

export async function executeEvaluate(
  _wc: WebContents,
  cdp: CdpSession,
  req: Extract<DesktopBrowserRpcRequest, { op: 'evaluate' }>,
): Promise<DesktopBrowserEvalData> {
  return cdp.runWithAttached(async () => {
    const res = await cdp.send<{
      result?: { value?: unknown; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression: req.expression,
      returnByValue: true,
      awaitPromise: req.awaitPromise,
    });

    if (res.exceptionDetails) {
      return {
        ok: false,
        truncated: false,
        error:
          res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'JavaScript evaluation failed',
      };
    }

    const rawValue = res.result?.value;
    if (rawValue === undefined) {
      return { ok: true, value: null, truncated: false };
    }

    try {
      const serialized = JSON.stringify(rawValue);
      if (serialized.length > MAX_EVAL_JSON_CHARS) {
        return {
          ok: true,
          value: serialized.slice(0, MAX_EVAL_JSON_CHARS),
          truncated: true,
        };
      }
      return { ok: true, value: rawValue, truncated: false };
    } catch {
      return {
        ok: true,
        value: res.result?.description ?? String(rawValue),
        truncated: false,
      };
    }
  });
}
