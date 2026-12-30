import type { RefObject } from 'react';
import { getDesktopBridge } from '@/api/desktopBridge';
import type { BrowserViewportHandle } from '@/features/browser/BrowserViewportInstance';
import { useBrowserWebviewAnnotator } from './useBrowserWebviewAnnotator';
import { useHtmlIframeAnnotator } from './useHtmlIframeAnnotator';

export const REMOTE_DEV_SNAPSHOT_HELPER_URL = '/__izzy_dev__/snapshot-helper.js';

export function useBrowserAnnotatorTransport(opts: {
  readonly workspaceKey: string;
  readonly handlesRef: RefObject<Map<string, BrowserViewportHandle>>;
  readonly proxyOrigin: string | null;
}) {
  const isDesktop = getDesktopBridge() !== null;
  const webviewTransport = useBrowserWebviewAnnotator({
    workspaceKey: opts.workspaceKey,
    handlesRef: opts.handlesRef,
  });
  const iframeAnnotator = useHtmlIframeAnnotator({
    supported: !isDesktop && Boolean(opts.proxyOrigin),
    targetOrigin: opts.proxyOrigin,
    inPageSnapshotHelperUrl: REMOTE_DEV_SNAPSHOT_HELPER_URL,
  });

  return {
    isDesktop,
    transport: isDesktop ? webviewTransport : iframeAnnotator.transport,
    onIframeLoad: iframeAnnotator.onIframeLoad,
  };
}
