import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  injectScriptIntoHtml,
  WEB_ANNOTATOR_RUNTIME_SCRIPT,
  type AnnotatorHostCommand,
  type AnnotatorPageEvent,
  type CaptureRectInput,
} from '@izzy/shared';
import { getDesktopBridge } from '@/api/desktopBridge';
import type { DraftWebScreenshot } from '@/store/webAnnotationStoreTypes';
import type { WebAnnotatorTransport } from '../annotatorTypes';

const CONNECT_MSG_TYPE = 'izzy:web-annotator:connect';
const IN_PAGE_CAPTURE_TIMEOUT_MS = 1200;

export interface UseHtmlIframeAnnotatorOptions {
  readonly supported?: boolean;
  readonly targetOrigin?: string | null;
  readonly inPageSnapshotHelperUrl?: string;
}

/** Appends `?izzy_annotate=1` without altering fragment or unrelated query params. */
export function appendAnnotateQueryParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    parsed.searchParams.set('izzy_annotate', '1');
    if (/^https?:\/\//i.test(rawUrl)) return parsed.toString();
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    const sep = rawUrl.includes('?') ? '&' : '?';
    return `${rawUrl}${sep}izzy_annotate=1`;
  }
}

/** Injects the annotator runtime inline for `srcDoc` HTML artifacts while keeping sandbox strict. */
export function injectAnnotatorIntoSrcDoc(html: string): string {
  const safeScript = WEB_ANNOTATOR_RUNTIME_SCRIPT.replace(/<\/script/gi, '<\\/script');
  return injectScriptIntoHtml(html, `<script>${safeScript}</script>`);
}

function resolvePostMessageTargetOrigin(rawOrigin: string | null | undefined): string {
  if (!rawOrigin) return '*';
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.origin && parsed.origin !== 'null') return parsed.origin;
  } catch {
    // Fallback for sandboxed srcDoc or invalid hint
  }
  return '*';
}

function base64ToJpegBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/jpeg' });
}

export function useHtmlIframeAnnotator(opts?: UseHtmlIframeAnnotatorOptions) {
  const supported = opts?.supported ?? true;
  const targetOrigin = opts?.targetOrigin ?? null;
  const inPageSnapshotHelperUrl = opts?.inPageSnapshotHelperUrl;

  const iframeElRef = useRef<HTMLIFrameElement | null>(null);
  const portRef = useRef<MessagePort | null>(null);
  const listenersRef = useRef<Set<(event: AnnotatorPageEvent) => void>>(new Set());
  const captureSeqRef = useRef(0);
  const captureWaitersRef = useRef<Map<string, (shot: DraftWebScreenshot | undefined) => void>>(
    new Map(),
  );
  const targetOriginRef = useRef(targetOrigin);
  useEffect(() => {
    targetOriginRef.current = targetOrigin;
  }, [targetOrigin]);

  const clearPendingCaptures = useCallback(() => {
    for (const resolve of captureWaitersRef.current.values()) {
      resolve(undefined);
    }
    captureWaitersRef.current.clear();
  }, []);

  const closePort = useCallback(() => {
    clearPendingCaptures();
    const port = portRef.current;
    portRef.current = null;
    if (port) {
      port.onmessage = null;
      port.close();
    }
  }, [clearPendingCaptures]);

  const connectIframe = useCallback(
    (iframe: HTMLIFrameElement, originOverride?: string | null) => {
      closePort();
      const targetWin = iframe.contentWindow;
      if (!targetWin || typeof MessageChannel === 'undefined') return;

      const channel = new MessageChannel();
      portRef.current = channel.port1;
      channel.port1.onmessage = (ev: MessageEvent) => {
        const data = ev.data as AnnotatorPageEvent | undefined;
        if (!data || typeof data.type !== 'string') return;
        if (data.type === 'in_page_capture_result') {
          const waiter = captureWaitersRef.current.get(data.requestId);
          if (waiter) {
            captureWaitersRef.current.delete(data.requestId);
            if (
              data.dataBase64 &&
              data.width &&
              data.height &&
              typeof URL.createObjectURL === 'function'
            ) {
              try {
                const blob = base64ToJpegBlob(data.dataBase64, data.mimeType || 'image/jpeg');
                waiter({
                  blob,
                  objectUrl: URL.createObjectURL(blob),
                  width: data.width,
                  height: data.height,
                });
              } catch {
                waiter(undefined);
              }
            } else {
              waiter(undefined);
            }
          }
          return;
        }
        for (const listener of listenersRef.current) {
          listener(data);
        }
      };
      channel.port1.start?.();
      const effectiveTargetOrigin = resolvePostMessageTargetOrigin(
        originOverride !== undefined ? originOverride : targetOriginRef.current,
      );
      targetWin.postMessage({ type: CONNECT_MSG_TYPE }, effectiveTargetOrigin, [channel.port2]);
    },
    [closePort],
  );

  useEffect(() => {
    if (iframeElRef.current && supported) {
      connectIframe(iframeElRef.current);
    }
    return closePort;
  }, [closePort, connectIframe, supported]);

  const setIframeRef = useCallback((el: HTMLIFrameElement | null) => {
    iframeElRef.current = el;
  }, []);

  const handleIframeLoad = useCallback(
    (iframe: HTMLIFrameElement, originOverride?: string | null) => {
      iframeElRef.current = iframe;
      if (originOverride !== undefined) {
        targetOriginRef.current = originOverride;
      }
      connectIframe(iframe, originOverride);
    },
    [connectIframe],
  );

  const hasDesktopCapture = Boolean(getDesktopBridge()?.captureWindowRegion);

  const transport = useMemo<WebAnnotatorTransport>(
    () => ({
      supported,
      sendCommand: (command: AnnotatorHostCommand) => {
        portRef.current?.postMessage(command);
      },
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
      getViewportElement: () => iframeElRef.current,
      ...(hasDesktopCapture
        ? {
            captureRegion: async (rect: CaptureRectInput, captureOpts) => {
              const bridge = getDesktopBridge();
              const iframe = iframeElRef.current;
              if (!bridge?.captureWindowRegion || !iframe) return null;
              const iframeRect = iframe.getBoundingClientRect();
              return bridge.captureWindowRegion(
                {
                  x: iframeRect.left + rect.x,
                  y: iframeRect.top + rect.y,
                  width: rect.width,
                  height: rect.height,
                },
                captureOpts,
              );
            },
          }
        : {}),
      ...(!hasDesktopCapture && inPageSnapshotHelperUrl
        ? {
            captureElementSnapshot: (snapOpts) => {
              const port = portRef.current;
              if (!port) return Promise.resolve(undefined);
              const requestId = `cap_${++captureSeqRef.current}`;
              return new Promise<DraftWebScreenshot | undefined>((resolve) => {
                let done = false;
                const finish = (shot: DraftWebScreenshot | undefined) => {
                  if (done) return;
                  done = true;
                  captureWaitersRef.current.delete(requestId);
                  resolve(shot);
                };
                captureWaitersRef.current.set(requestId, finish);
                globalThis.setTimeout(() => finish(undefined), IN_PAGE_CAPTURE_TIMEOUT_MS);
                port.postMessage({
                  type: 'capture_in_page',
                  requestId,
                  elementKey: snapOpts.elementKey,
                  rect: snapOpts.rect,
                  viewport: snapOpts.viewport,
                  accentColor: snapOpts.accentColor,
                  helperUrl: inPageSnapshotHelperUrl,
                } satisfies AnnotatorHostCommand);
              });
            },
          }
        : {}),
    }),
    [hasDesktopCapture, inPageSnapshotHelperUrl, supported],
  );

  return {
    transport,
    iframeRef: setIframeRef,
    onIframeLoad: handleIframeLoad,
    transformPreviewUrl: appendAnnotateQueryParam,
    transformSrcDoc: injectAnnotatorIntoSrcDoc,
  };
}
