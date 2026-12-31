import { useCallback, useEffect, useRef, useState } from 'react';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  isLoopbackHttpUrl,
  parseLoopbackUrl,
  resolveRemotePreviewUrl,
  rewriteCanonicalUrlToProxy,
  rewriteProxyUrlToCanonical,
  shouldProxyLoopbackUrl,
} from './remotePreviewResolver';

export type RemoteBrowserProxyStatus = 'idle' | 'resolving' | 'ready' | 'error';

interface ResolvedProxyEntry {
  readonly port: number;
  readonly proxyOrigin: string;
}

export interface RemoteBrowserProxyState {
  readonly status: RemoteBrowserProxyStatus;
  readonly iframeSrc: string;
  readonly proxyOrigin: string | null;
  readonly port: number | null;
  readonly errorMessage: string | null;
  readonly toCanonicalUrl: (url: string) => string;
  readonly retry: () => void;
}

export function useRemoteBrowserProxy(opts: {
  readonly enabled: boolean;
  readonly canonicalUrl: string;
}): RemoteBrowserProxyState {
  const { enabled, canonicalUrl } = opts;
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : null;
  const parsedLoopback =
    enabled && shouldProxyLoopbackUrl(canonicalUrl, currentHostname)
      ? parseLoopbackUrl(canonicalUrl)
      : null;
  const needsProxy = Boolean(parsedLoopback);
  const targetPort = parsedLoopback?.port ?? null;

  const [resolved, setResolved] = useState<ResolvedProxyEntry | null>(null);
  const [errorState, setErrorState] = useState<{
    readonly port: number;
    readonly message: string;
  } | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);
  const requestSeqRef = useRef(0);
  const lastToastedKeyRef = useRef<string | null>(null);
  const resolvedRetrySeqRef = useRef(0);

  useEffect(() => {
    if (!enabled || !targetPort || !isLoopbackHttpUrl(canonicalUrl)) {
      return;
    }
    if (resolved && resolved.port === targetPort && resolvedRetrySeqRef.current === retrySeq) {
      return;
    }
    const reqId = ++requestSeqRef.current;
    let cancelled = false;
    void resolveRemotePreviewUrl(canonicalUrl)
      .then((res) => {
        if (cancelled || requestSeqRef.current !== reqId) return;
        lastToastedKeyRef.current = null;
        resolvedRetrySeqRef.current = retrySeq;
        setErrorState(null);
        setResolved({ port: res.port, proxyOrigin: res.proxyOrigin });
      })
      .catch((err) => {
        if (cancelled || requestSeqRef.current !== reqId) return;
        const message = err instanceof Error ? err.message : '无法连接远程预览代理';
        setResolved((prev) => (prev?.port === targetPort ? null : prev));
        setErrorState({ port: targetPort, message });
        const toastKey = `${targetPort}:${retrySeq}:${message}`;
        if (lastToastedKeyRef.current !== toastKey) {
          lastToastedKeyRef.current = toastKey;
          notifyToast('error', message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canonicalUrl, enabled, resolved, retrySeq, targetPort]);

  const activeProxy = needsProxy && resolved && resolved.port === targetPort ? resolved : null;
  const activeError =
    needsProxy && !activeProxy && errorState && errorState.port === targetPort
      ? errorState.message
      : null;

  const status: RemoteBrowserProxyStatus = !needsProxy
    ? 'idle'
    : activeProxy
      ? 'ready'
      : activeError
        ? 'error'
        : 'resolving';

  const iframeSrc = !needsProxy
    ? canonicalUrl
    : activeProxy
      ? rewriteCanonicalUrlToProxy(canonicalUrl, activeProxy.proxyOrigin)
      : 'about:blank';

  const proxyOrigin = activeProxy?.proxyOrigin ?? null;
  const port = activeProxy?.port ?? targetPort;

  const toCanonicalUrl = useCallback(
    (rawUrl: string) => rewriteProxyUrlToCanonical(rawUrl, proxyOrigin, port),
    [port, proxyOrigin],
  );

  const retry = useCallback(() => {
    setErrorState(null);
    setResolved(null);
    setRetrySeq((n) => n + 1);
  }, []);

  return {
    status,
    iframeSrc,
    proxyOrigin,
    port,
    errorMessage: activeError,
    toCanonicalUrl,
    retry,
  };
}
