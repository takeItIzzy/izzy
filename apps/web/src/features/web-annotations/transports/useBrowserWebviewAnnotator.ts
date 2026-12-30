import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { AnnotatorHostCommand, AnnotatorPageEvent, CaptureRectInput } from '@izzy/shared';
import { getDesktopBridge } from '@/api/desktopBridge';
import type { BrowserViewportHandle } from '@/features/browser/BrowserViewportInstance';
import type { WebAnnotatorTransport } from '../annotatorTypes';

export function useBrowserWebviewAnnotator(opts: {
  readonly workspaceKey: string;
  readonly handlesRef: RefObject<Map<string, BrowserViewportHandle>>;
}) {
  const { workspaceKey, handlesRef } = opts;
  const bridge = getDesktopBridge();
  const supported = Boolean(
    bridge?.browser.sendAnnotatorCommand && bridge?.browser.onAnnotatorEvent,
  );
  const listenersRef = useRef<Set<(event: AnnotatorPageEvent) => void>>(new Set());
  const workspaceKeyRef = useRef(workspaceKey);

  useEffect(() => {
    workspaceKeyRef.current = workspaceKey;
  }, [workspaceKey]);

  useEffect(() => {
    const onEvent = bridge?.browser.onAnnotatorEvent;
    if (!onEvent) return;
    return onEvent((envelope) => {
      if (envelope.workspaceKey !== workspaceKeyRef.current) return;
      const activeHandle = handlesRef.current?.get(workspaceKeyRef.current);
      const activeWcId = activeHandle?.getWebContentsId() ?? null;
      if (activeWcId !== null && envelope.webContentsId !== activeWcId) return;
      for (const listener of listenersRef.current) {
        listener(envelope.event);
      }
    });
  }, [bridge, handlesRef]);

  return useMemo<WebAnnotatorTransport>(
    () => ({
      supported,
      sendCommand: (command: AnnotatorHostCommand) => {
        const send = getDesktopBridge()?.browser.sendAnnotatorCommand;
        const wcId = handlesRef.current?.get(workspaceKeyRef.current)?.getWebContentsId() ?? null;
        if (!send || wcId === null) return;
        void send(wcId, command).catch(() => {});
      },
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
      getViewportElement: () =>
        handlesRef.current?.get(workspaceKeyRef.current)?.getViewportElement() ?? null,
      captureRegion: bridge?.browser.captureGuestRegion
        ? async (rect: CaptureRectInput, captureOpts) => {
            const capture = getDesktopBridge()?.browser.captureGuestRegion;
            const wcId =
              handlesRef.current?.get(workspaceKeyRef.current)?.getWebContentsId() ?? null;
            if (!capture || wcId === null) return null;
            return capture(wcId, rect, captureOpts);
          }
        : undefined,
    }),
    [bridge, handlesRef, supported],
  );
}
