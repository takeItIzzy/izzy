import type { AnnotatorHostCommand, AnnotatorPageEvent } from '../protocol';
import { runInPageSnapshotCapture } from './inPageCapture';
import { createLocationWatcher } from './locationWatcher';
import { createPageAnnotatorController, type PageAnnotatorController } from './pageRuntime';

interface RuntimeGlobal {
  __izzyWebAnnotatorRuntime?: PageAnnotatorController;
  __izzyWebAnnotatorDispatch?: (command: AnnotatorHostCommand) => void;
  __izzyWebAnnotatorEmit?: (payloadJson: string) => void;
}

const CONNECT_MSG_TYPE = 'izzy:web-annotator:connect';

function installRuntime(): void {
  const g = globalThis as unknown as RuntimeGlobal;
  if (g.__izzyWebAnnotatorRuntime) return;

  const isCdpMode = typeof g.__izzyWebAnnotatorEmit === 'function';
  let activePort: MessagePort | null = null;

  const emit = (event: AnnotatorPageEvent): void => {
    if (typeof g.__izzyWebAnnotatorEmit === 'function') {
      g.__izzyWebAnnotatorEmit(JSON.stringify(event));
      return;
    }
    if (activePort) {
      activePort.postMessage(event);
    }
  };

  const controller = createPageAnnotatorController({
    doc: document,
    win: window,
    emit,
  });

  const locationWatcher = createLocationWatcher(window, document, (url, title) => {
    emit({ type: 'location_changed', url, title });
  });

  const dispatchCommand = (cmd: AnnotatorHostCommand): void => {
    if (cmd.type === 'capture_in_page') {
      void runInPageSnapshotCapture(document, {
        helperUrl: cmd.helperUrl,
        rect: cmd.rect,
        viewport: cmd.viewport,
        accentColor: cmd.accentColor,
      }).then((result) => {
        emit({
          type: 'in_page_capture_result',
          requestId: cmd.requestId,
          ...result,
        });
      });
      return;
    }
    if (cmd.type === 'destroy') {
      locationWatcher.destroy();
    }
    controller.handleCommand(cmd);
  };

  g.__izzyWebAnnotatorRuntime = controller;
  g.__izzyWebAnnotatorDispatch = dispatchCommand;

  if (isCdpMode) {
    emit({ type: 'ready', url: window.location.href, title: document.title });
    return;
  }

  const onConnect = (ev: MessageEvent) => {
    const data = ev.data as { type?: unknown } | null;
    const port = ev.ports?.[0];
    if (data?.type !== CONNECT_MSG_TYPE || !port) return;
    if (ev.source && ev.source !== window.parent) return;
    if (activePort) {
      activePort.onmessage = null;
      activePort.close();
      activePort = null;
    }
    activePort = port;
    port.onmessage = (portEv: MessageEvent) => {
      const cmd = portEv.data as AnnotatorHostCommand | undefined;
      if (cmd && typeof cmd.type === 'string') {
        dispatchCommand(cmd);
      }
    };
    port.start?.();
    emit({ type: 'ready', url: window.location.href, title: document.title });
  };

  window.addEventListener('message', onConnect);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.documentElement) {
    installRuntime();
  } else {
    document.addEventListener('DOMContentLoaded', installRuntime, { once: true });
  }
}
