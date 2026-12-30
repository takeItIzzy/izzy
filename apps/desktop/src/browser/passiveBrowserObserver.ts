import {
  BROWSER_MAX_CONSOLE_ENTRIES,
  BROWSER_MAX_NETWORK_ENTRIES,
  type BrowserConsoleEntry,
  type BrowserConsoleLevel,
  type BrowserNetworkEntry,
} from '@izzy/shared';
import { RingBuffer } from './ringBuffer';

export const MAX_LOG_TEXT_CHARS = 2000;
const MAX_PENDING_NETWORK_ENTRIES = 400;

export function truncateLogText(text: string): string {
  if (text.length <= MAX_LOG_TEXT_CHARS) return text;
  return `${text.slice(0, MAX_LOG_TEXT_CHARS - 1)}…`;
}

export function normalizeConsoleLevel(raw: string): BrowserConsoleLevel {
  if (raw === 'warning') return 'warn';
  if (raw === 'log' || raw === 'info' || raw === 'warn' || raw === 'error' || raw === 'debug') {
    return raw;
  }
  return 'log';
}

const RESOURCE_TYPE_MAP: Readonly<Record<string, string>> = {
  mainFrame: 'Document',
  subFrame: 'Document',
  stylesheet: 'Stylesheet',
  script: 'Script',
  image: 'Image',
  font: 'Font',
  xhr: 'XHR',
  media: 'Media',
  webSocket: 'WebSocket',
  ping: 'Ping',
  cspReport: 'CSPViolationReport',
  object: 'Object',
};

export function normalizeWebRequestResourceType(raw: string): string {
  return RESOURCE_TYPE_MAP[raw] ?? 'Other';
}

export function extractStatusText(statusLine?: string): string | undefined {
  if (!statusLine) return undefined;
  const match = statusLine.trim().match(/^HTTP\/\S+\s+\d{3}\s+(.+)$/i);
  const text = match?.[1]?.trim();
  return text ? text : undefined;
}

export function extractContentLength(headers?: Record<string, string[]>): number | null {
  if (!headers) return null;
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() !== 'content-length') continue;
    const raw = values?.[0]?.trim();
    if (!raw) return null;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed);
    }
    return null;
  }
  return null;
}

export interface PassiveWebRequestStartDetails {
  readonly id: number;
  readonly url: string;
  readonly method: string;
  readonly webContentsId?: number;
  readonly resourceType: string;
  readonly timestamp: number;
}

export interface PassiveWebRequestCompletedDetails extends PassiveWebRequestStartDetails {
  readonly statusCode: number;
  readonly statusLine: string;
  readonly responseHeaders?: Record<string, string[]>;
}

export interface PassiveWebRequestErrorDetails extends PassiveWebRequestStartDetails {
  readonly error: string;
}

export interface PassiveNetworkTarget {
  readonly onSendHeaders: (details: PassiveWebRequestStartDetails) => void;
  readonly onCompleted: (details: PassiveWebRequestCompletedDetails) => void;
  readonly onErrorOccurred: (details: PassiveWebRequestErrorDetails) => void;
}

export interface WebRequestSessionLike {
  readonly webRequest: {
    onSendHeaders: (
      listener: ((details: PassiveWebRequestStartDetails) => void) | null,
    ) => void;
    onCompleted: (
      listener: ((details: PassiveWebRequestCompletedDetails) => void) | null,
    ) => void;
    onErrorOccurred: (
      listener: ((details: PassiveWebRequestErrorDetails) => void) | null,
    ) => void;
  };
}

/**
 * Demultiplexes passive `session.webRequest` events across multiple guest `webContents`
 * that share the same Electron session partition (Electron only keeps one listener per hook).
 */
export class SessionNetworkObserver {
  private readonly buckets = new Map<WebRequestSessionLike, Map<number, PassiveNetworkTarget>>();

  register(
    session: WebRequestSessionLike,
    webContentsId: number,
    target: PassiveNetworkTarget,
  ): () => void {
    let bucket = this.buckets.get(session);
    if (!bucket) {
      bucket = new Map<number, PassiveNetworkTarget>();
      this.buckets.set(session, bucket);
      const activeBucket = bucket;

      session.webRequest.onSendHeaders((details) => {
        if (typeof details.webContentsId !== 'number') return;
        activeBucket.get(details.webContentsId)?.onSendHeaders(details);
      });
      session.webRequest.onCompleted((details) => {
        if (typeof details.webContentsId !== 'number') return;
        activeBucket.get(details.webContentsId)?.onCompleted(details);
      });
      session.webRequest.onErrorOccurred((details) => {
        if (typeof details.webContentsId !== 'number') return;
        activeBucket.get(details.webContentsId)?.onErrorOccurred(details);
      });
    }

    bucket.set(webContentsId, target);

    return () => {
      const current = this.buckets.get(session);
      if (!current || current.get(webContentsId) !== target) return;
      current.delete(webContentsId);
      if (current.size === 0) {
        this.clearSessionListeners(session);
        this.buckets.delete(session);
      }
    };
  }

  disposeAll(): void {
    for (const session of this.buckets.keys()) {
      this.clearSessionListeners(session);
    }
    this.buckets.clear();
  }

  private clearSessionListeners(session: WebRequestSessionLike): void {
    session.webRequest.onSendHeaders(null);
    session.webRequest.onCompleted(null);
    session.webRequest.onErrorOccurred(null);
  }
}

interface PendingNetworkRecord {
  readonly id: number;
  readonly requestId: string;
  readonly ts: number;
  readonly method: string;
  readonly url: string;
  readonly resourceType: string;
  status: number | null;
  statusText?: string;
}

function formatRemoteArg(arg: { type?: string; value?: unknown; description?: string }): string {
  if (arg.value !== undefined) {
    return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  }
  if (arg.description) return arg.description;
  return arg.type ?? 'undefined';
}

function normalizeTimestampMs(timestamp: number): number {
  return Number.isFinite(timestamp) ? Math.max(0, Math.round(timestamp)) : Date.now();
}

/**
 * Unified console & network ring buffer fed passively by Electron native events while detached
 * and by CDP events while attached, avoiding duplicate or dropped in-flight entries at handoff.
 */
export class BrowserTelemetryStore {
  private consoleSeq = 1;
  private networkSeq = 1;
  private readonly consoleBuffer = new RingBuffer<BrowserConsoleEntry>(BROWSER_MAX_CONSOLE_ENTRIES);
  private readonly networkBuffer = new RingBuffer<BrowserNetworkEntry>(BROWSER_MAX_NETWORK_ENTRIES);
  private readonly pendingNetwork = new Map<string, PendingNetworkRecord>();
  private readonly passivePendingNetwork = new Map<number, { readonly ts: number }>();

  constructor(private readonly isCdpAttached: () => boolean) {}

  handleCdpMessage(method: string, params: Record<string, unknown>): boolean {
    if (method === 'Runtime.consoleAPICalled') {
      const args = Array.isArray(params.args)
        ? (params.args as Array<{ type?: string; value?: unknown; description?: string }>)
        : [];
      const text = truncateLogText(args.map(formatRemoteArg).join(' '));
      const trace = params.stackTrace as
        | { callFrames?: Array<{ url?: string; lineNumber?: number }> }
        | undefined;
      const topFrame = trace?.callFrames?.[0];
      this.consoleBuffer.push({
        id: this.consoleSeq++,
        ts: Date.now(),
        level: normalizeConsoleLevel(String(params.type ?? 'log')),
        text,
        ...(topFrame?.url ? { sourceUrl: topFrame.url } : {}),
        ...(typeof topFrame?.lineNumber === 'number' ? { lineNumber: topFrame.lineNumber + 1 } : {}),
      });
      return true;
    }

    if (method === 'Runtime.exceptionThrown') {
      const details = (params.exceptionDetails ?? {}) as {
        text?: string;
        url?: string;
        lineNumber?: number;
        exception?: { description?: string };
      };
      const rawText = details.exception?.description || details.text || 'Uncaught exception';
      this.consoleBuffer.push({
        id: this.consoleSeq++,
        ts: Date.now(),
        level: 'exception',
        text: truncateLogText(rawText),
        ...(details.url ? { sourceUrl: details.url } : {}),
        ...(typeof details.lineNumber === 'number' ? { lineNumber: details.lineNumber + 1 } : {}),
      });
      return true;
    }

    if (method === 'Network.requestWillBeSent') {
      const reqId = String(params.requestId ?? '');
      const req = (params.request ?? {}) as { method?: string; url?: string };
      if (!reqId || !req.url) return true;
      if (this.pendingNetwork.size >= MAX_PENDING_NETWORK_ENTRIES) {
        const firstKey = this.pendingNetwork.keys().next().value;
        if (firstKey !== undefined) this.pendingNetwork.delete(firstKey);
      }
      this.pendingNetwork.set(reqId, {
        id: this.networkSeq++,
        requestId: reqId,
        ts: Date.now(),
        method: req.method ?? 'GET',
        url: req.url,
        resourceType: String(params.type ?? 'Other'),
        status: null,
      });
      return true;
    }

    if (method === 'Network.responseReceived') {
      const reqId = String(params.requestId ?? '');
      const pending = this.pendingNetwork.get(reqId);
      const res = (params.response ?? {}) as { status?: number; statusText?: string };
      if (pending && typeof res.status === 'number') {
        pending.status = res.status;
        if (typeof res.statusText === 'string' && res.statusText) {
          pending.statusText = res.statusText;
        }
      }
      return true;
    }

    if (method === 'Network.loadingFinished') {
      const reqId = String(params.requestId ?? '');
      const pending = this.pendingNetwork.get(reqId);
      if (!pending) return true;
      this.pendingNetwork.delete(reqId);
      this.networkBuffer.push({
        id: pending.id,
        requestId: pending.requestId,
        ts: pending.ts,
        method: pending.method,
        url: pending.url,
        resourceType: pending.resourceType,
        status: pending.status,
        ...(pending.statusText ? { statusText: pending.statusText } : {}),
        failed: pending.status !== null && pending.status >= 400,
        durationMs: Math.max(0, Date.now() - pending.ts),
        encodedBytes:
          typeof params.encodedDataLength === 'number' && params.encodedDataLength >= 0
            ? Math.round(params.encodedDataLength)
            : null,
      });
      return true;
    }

    if (method === 'Network.loadingFailed') {
      const reqId = String(params.requestId ?? '');
      const pending = this.pendingNetwork.get(reqId);
      if (!pending) return true;
      this.pendingNetwork.delete(reqId);
      this.networkBuffer.push({
        id: pending.id,
        requestId: pending.requestId,
        ts: pending.ts,
        method: pending.method,
        url: pending.url,
        resourceType: pending.resourceType,
        status: pending.status,
        ...(pending.statusText ? { statusText: pending.statusText } : {}),
        failed: true,
        errorText: typeof params.errorText === 'string' ? params.errorText : 'Request failed',
        durationMs: Math.max(0, Date.now() - pending.ts),
        encodedBytes: null,
      });
      return true;
    }

    return false;
  }

  handleNativeConsoleMessage(
    details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>,
  ): void {
    if (this.isCdpAttached()) return;
    this.consoleBuffer.push({
      id: this.consoleSeq++,
      ts: Date.now(),
      level: normalizeConsoleLevel(String(details.level ?? 'info')),
      text: truncateLogText(String(details.message ?? '')),
      ...(details.sourceId ? { sourceUrl: details.sourceId } : {}),
      ...(typeof details.lineNumber === 'number' && details.lineNumber > 0
        ? { lineNumber: details.lineNumber }
        : {}),
    });
  }

  createPassiveNetworkTarget(): PassiveNetworkTarget {
    return {
      onSendHeaders: (details) => {
        if (this.isCdpAttached()) return;
        if (this.passivePendingNetwork.size >= MAX_PENDING_NETWORK_ENTRIES) {
          const firstKey = this.passivePendingNetwork.keys().next().value;
          if (firstKey !== undefined) this.passivePendingNetwork.delete(firstKey);
        }
        this.passivePendingNetwork.set(details.id, { ts: normalizeTimestampMs(details.timestamp) });
      },
      onCompleted: (details) => {
        const started = this.passivePendingNetwork.get(details.id);
        this.passivePendingNetwork.delete(details.id);
        if (this.isCdpAttached() && !started) return;
        const rawTs = normalizeTimestampMs(details.timestamp);
        const ts = started ? started.ts : rawTs;
        const status = typeof details.statusCode === 'number' ? details.statusCode : null;
        const statusText = extractStatusText(details.statusLine);
        this.networkBuffer.push({
          id: this.networkSeq++,
          requestId: `webreq-${details.id}`,
          ts,
          method: details.method || 'GET',
          url: details.url,
          resourceType: normalizeWebRequestResourceType(details.resourceType),
          status,
          ...(statusText ? { statusText } : {}),
          failed: status !== null && status >= 400,
          durationMs: started ? Math.max(0, rawTs - started.ts) : 0,
          encodedBytes: extractContentLength(details.responseHeaders),
        });
      },
      onErrorOccurred: (details) => {
        const started = this.passivePendingNetwork.get(details.id);
        this.passivePendingNetwork.delete(details.id);
        if (this.isCdpAttached() && !started) return;
        const rawTs = normalizeTimestampMs(details.timestamp);
        const ts = started ? started.ts : rawTs;
        this.networkBuffer.push({
          id: this.networkSeq++,
          requestId: `webreq-${details.id}`,
          ts,
          method: details.method || 'GET',
          url: details.url,
          resourceType: normalizeWebRequestResourceType(details.resourceType),
          status: null,
          failed: true,
          errorText: details.error || 'Request failed',
          durationMs: started ? Math.max(0, rawTs - started.ts) : null,
          encodedBytes: null,
        });
      },
    };
  }

  clearPendingCdpNetwork(): void {
    this.pendingNetwork.clear();
  }

  getConsoleEntries(opts: {
    levels?: readonly BrowserConsoleLevel[];
    limit: number;
    clear: boolean;
  }): { entries: BrowserConsoleEntry[]; totalBuffered: number } {
    const all = this.consoleBuffer.toArray();
    const totalBuffered = all.length;
    const filtered = opts.levels?.length
      ? all.filter((e) => opts.levels!.includes(e.level))
      : all;
    const entries = filtered.slice(-opts.limit);
    if (opts.clear) {
      this.consoleBuffer.clear();
    }
    return { entries, totalBuffered };
  }

  getNetworkEntries(opts: {
    failedOnly: boolean;
    urlContains?: string;
    limit: number;
    clear: boolean;
  }): { entries: BrowserNetworkEntry[]; totalBuffered: number } {
    const all = this.networkBuffer.toArray();
    const totalBuffered = all.length;
    const needle = opts.urlContains?.trim().toLowerCase();
    const filtered = all.filter((e) => {
      if (opts.failedOnly && !e.failed) return false;
      if (needle && !e.url.toLowerCase().includes(needle)) return false;
      return true;
    });
    const entries = filtered.slice(-opts.limit);
    if (opts.clear) {
      this.networkBuffer.clear();
    }
    return { entries, totalBuffered };
  }

  clear(): void {
    this.consoleBuffer.clear();
    this.networkBuffer.clear();
    this.pendingNetwork.clear();
    this.passivePendingNetwork.clear();
  }
}
