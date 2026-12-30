import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import type { WebContents } from 'electron';
import { CdpSession, CdpSessionPool } from '../cdpSession';
import {
  extractContentLength,
  extractStatusText,
  MAX_LOG_TEXT_CHARS,
  normalizeConsoleLevel,
  normalizeWebRequestResourceType,
  truncateLogText,
  type PassiveWebRequestCompletedDetails,
  type PassiveWebRequestErrorDetails,
  type PassiveWebRequestStartDetails,
  type WebRequestSessionLike,
} from '../passiveBrowserObserver';

function createFakeSession() {
  let sendHeadersListener: ((details: PassiveWebRequestStartDetails) => void) | null = null;
  let completedListener: ((details: PassiveWebRequestCompletedDetails) => void) | null = null;
  let errorListener: ((details: PassiveWebRequestErrorDetails) => void) | null = null;
  let registerCalls = 0;

  const session: WebRequestSessionLike = {
    webRequest: {
      onSendHeaders: (fn) => {
        if (fn) registerCalls++;
        sendHeadersListener = fn;
      },
      onCompleted: (fn) => {
        completedListener = fn;
      },
      onErrorOccurred: (fn) => {
        errorListener = fn;
      },
    },
  };

  return {
    session,
    getRegisterCalls: () => registerCalls,
    hasListeners: () =>
      sendHeadersListener !== null || completedListener !== null || errorListener !== null,
    emitSendHeaders: (details: PassiveWebRequestStartDetails) => sendHeadersListener?.(details),
    emitCompleted: (details: PassiveWebRequestCompletedDetails) => completedListener?.(details),
    emitError: (details: PassiveWebRequestErrorDetails) => errorListener?.(details),
  };
}

function createFakeWebContents(id: number, session: WebRequestSessionLike) {
  const wcEmitter = new EventEmitter();
  const dbgEmitter = new EventEmitter();
  let attached = false;
  let attachCount = 0;
  let detachCount = 0;

  const dbg = Object.assign(dbgEmitter, {
    isAttached: () => attached,
    attach: () => {
      attached = true;
      attachCount++;
    },
    detach: () => {
      if (!attached) return;
      attached = false;
      detachCount++;
      dbgEmitter.emit('detach');
    },
    sendCommand: async () => ({}),
  });

  const wc = Object.assign(wcEmitter, {
    id,
    session,
    debugger: dbg,
    isDestroyed: () => false,
  }) as unknown as WebContents;

  return {
    wc,
    wcEmitter,
    dbgEmitter,
    getAttachCount: () => attachCount,
    getDetachCount: () => detachCount,
    isNativeAttached: () => attached,
    emitCdpMessage: (method: string, params: Record<string, unknown>) =>
      dbgEmitter.emit('message', {}, method, params),
  };
}

describe('passiveBrowserObserver helpers', () => {
  it('normalizes console levels, resource types, status text, content length, and truncates long logs', () => {
    assert.equal(normalizeConsoleLevel('warning'), 'warn');
    assert.equal(normalizeConsoleLevel('error'), 'error');
    assert.equal(normalizeConsoleLevel('unknown'), 'log');

    assert.equal(normalizeWebRequestResourceType('mainFrame'), 'Document');
    assert.equal(normalizeWebRequestResourceType('subFrame'), 'Document');
    assert.equal(normalizeWebRequestResourceType('xhr'), 'XHR');
    assert.equal(normalizeWebRequestResourceType('webSocket'), 'WebSocket');
    assert.equal(normalizeWebRequestResourceType('custom'), 'Other');

    assert.equal(extractStatusText('HTTP/1.1 200 OK'), 'OK');
    assert.equal(extractStatusText('HTTP/2 404 Not Found'), 'Not Found');
    assert.equal(extractStatusText('HTTP/2 200'), undefined);
    assert.equal(extractStatusText(undefined), undefined);

    assert.equal(extractContentLength({ 'Content-Length': ['512'] }), 512);
    assert.equal(extractContentLength({ 'content-length': ['102.6'] }), 103);
    assert.equal(extractContentLength({ 'content-length': ['-1'] }), null);
    assert.equal(extractContentLength({}), null);

    const longText = 'x'.repeat(MAX_LOG_TEXT_CHARS + 20);
    const truncated = truncateLogText(longText);
    assert.equal(truncated.length, MAX_LOG_TEXT_CHARS);
    assert.ok(truncated.endsWith('…'));
  });
});

describe('CdpSession passive capture and on-demand lifecycle', () => {
  it('captures console and network passively (including cached and failed requests) without attaching CDP', () => {
    const fakeSession = createFakeSession();
    const guest = createFakeWebContents(1, fakeSession.session);
    const pool = new CdpSessionPool();
    const cdp = pool.getOrCreate(guest.wc);

    assert.equal(guest.getAttachCount(), 0);
    assert.equal(cdp.isAttached(), false);

    guest.wcEmitter.emit('console-message', {
      level: 'warning',
      message: 'deprecated api',
      lineNumber: 12,
      sourceId: 'http://localhost:5173/app.js',
    });

    fakeSession.emitSendHeaders({
      id: 101,
      webContentsId: 1,
      method: 'GET',
      url: 'http://localhost:5173/api/items',
      resourceType: 'xhr',
      timestamp: 1000,
    });
    fakeSession.emitCompleted({
      id: 101,
      webContentsId: 1,
      method: 'GET',
      url: 'http://localhost:5173/api/items',
      resourceType: 'xhr',
      timestamp: 1045,
      statusCode: 200,
      statusLine: 'HTTP/1.1 200 OK',
      responseHeaders: { 'Content-Length': ['256'] },
    });

    // Cached response where onSendHeaders never fired
    fakeSession.emitCompleted({
      id: 102,
      webContentsId: 1,
      method: 'GET',
      url: 'http://localhost:5173/logo.png',
      resourceType: 'image',
      timestamp: 1100,
      statusCode: 304,
      statusLine: 'HTTP/1.1 304 Not Modified',
    });

    // Failed request via onErrorOccurred
    fakeSession.emitSendHeaders({
      id: 103,
      webContentsId: 1,
      method: 'POST',
      url: 'http://localhost:5173/api/fail',
      resourceType: 'xhr',
      timestamp: 1200,
    });
    fakeSession.emitError({
      id: 103,
      webContentsId: 1,
      method: 'POST',
      url: 'http://localhost:5173/api/fail',
      resourceType: 'xhr',
      timestamp: 1230,
      error: 'net::ERR_CONNECTION_REFUSED',
    });

    assert.equal(guest.getAttachCount(), 0);

    const consoleRes = cdp.getConsoleEntries({ limit: 10, clear: false });
    assert.equal(consoleRes.entries.length, 1);
    assert.equal(consoleRes.entries[0]?.level, 'warn');
    assert.equal(consoleRes.entries[0]?.text, 'deprecated api');
    assert.equal(consoleRes.entries[0]?.sourceUrl, 'http://localhost:5173/app.js');
    assert.equal(consoleRes.entries[0]?.lineNumber, 12);

    const netRes = cdp.getNetworkEntries({ failedOnly: false, limit: 10, clear: false });
    assert.equal(netRes.entries.length, 3);
    assert.deepEqual(
      netRes.entries.map((e) => ({
        requestId: e.requestId,
        resourceType: e.resourceType,
        status: e.status,
        statusText: e.statusText,
        failed: e.failed,
        durationMs: e.durationMs,
        encodedBytes: e.encodedBytes,
        errorText: e.errorText,
      })),
      [
        {
          requestId: 'webreq-101',
          resourceType: 'XHR',
          status: 200,
          statusText: 'OK',
          failed: false,
          durationMs: 45,
          encodedBytes: 256,
          errorText: undefined,
        },
        {
          requestId: 'webreq-102',
          resourceType: 'Image',
          status: 304,
          statusText: 'Not Modified',
          failed: false,
          durationMs: 0,
          encodedBytes: null,
          errorText: undefined,
        },
        {
          requestId: 'webreq-103',
          resourceType: 'XHR',
          status: null,
          statusText: undefined,
          failed: true,
          durationMs: 30,
          encodedBytes: null,
          errorText: 'net::ERR_CONNECTION_REFUSED',
        },
      ],
    );

    pool.disposeAll();
  });

  it('demultiplexes shared session webRequest listeners across webContents and clears only after last dispose', () => {
    const fakeSession = createFakeSession();
    const guestA = createFakeWebContents(10, fakeSession.session);
    const guestB = createFakeWebContents(20, fakeSession.session);
    const pool = new CdpSessionPool();
    const cdpA = pool.getOrCreate(guestA.wc);
    const cdpB = pool.getOrCreate(guestB.wc);

    assert.equal(fakeSession.getRegisterCalls(), 1);
    assert.equal(fakeSession.hasListeners(), true);

    fakeSession.emitCompleted({
      id: 1,
      webContentsId: 10,
      method: 'GET',
      url: 'http://localhost:5173/a',
      resourceType: 'mainFrame',
      timestamp: 100,
      statusCode: 200,
      statusLine: 'HTTP/1.1 200 OK',
    });
    fakeSession.emitCompleted({
      id: 2,
      webContentsId: 20,
      method: 'GET',
      url: 'http://localhost:5173/b',
      resourceType: 'mainFrame',
      timestamp: 200,
      statusCode: 200,
      statusLine: 'HTTP/1.1 200 OK',
    });

    assert.deepEqual(
      cdpA.getNetworkEntries({ failedOnly: false, limit: 10, clear: false }).entries.map((e) => e.url),
      ['http://localhost:5173/a'],
    );
    assert.deepEqual(
      cdpB.getNetworkEntries({ failedOnly: false, limit: 10, clear: false }).entries.map((e) => e.url),
      ['http://localhost:5173/b'],
    );

    pool.disposeByWebContentsId(10);
    assert.equal(fakeSession.hasListeners(), true);

    pool.disposeByWebContentsId(20);
    assert.equal(fakeSession.hasListeners(), false);
  });

  it('deduplicates attach handoff while keeping in-flight pre-attach requests and resumes passive capture after detach', async () => {
    const fakeSession = createFakeSession();
    const guest = createFakeWebContents(5, fakeSession.session);
    const cdp = new CdpSession(guest.wc, {
      networkObserver: undefined,
    });
    cdp.dispose();

    const pool = new CdpSessionPool();
    const active = pool.getOrCreate(guest.wc);

    // Request starts passively before CDP attaches
    fakeSession.emitSendHeaders({
      id: 50,
      webContentsId: 5,
      method: 'GET',
      url: 'http://localhost:5173/inflight',
      resourceType: 'xhr',
      timestamp: 500,
    });

    await active.ensureAttached();
    assert.equal(active.isAttached(), true);

    // In-flight request completes after attach -> retained once
    fakeSession.emitCompleted({
      id: 50,
      webContentsId: 5,
      method: 'GET',
      url: 'http://localhost:5173/inflight',
      resourceType: 'xhr',
      timestamp: 560,
      statusCode: 200,
      statusLine: 'HTTP/1.1 200 OK',
    });

    // Post-attach native events are ignored; CDP owns capture
    fakeSession.emitSendHeaders({
      id: 51,
      webContentsId: 5,
      method: 'GET',
      url: 'http://localhost:5173/cdp-owned',
      resourceType: 'xhr',
      timestamp: 600,
    });
    fakeSession.emitCompleted({
      id: 51,
      webContentsId: 5,
      method: 'GET',
      url: 'http://localhost:5173/cdp-owned',
      resourceType: 'xhr',
      timestamp: 620,
      statusCode: 200,
      statusLine: 'HTTP/1.1 200 OK',
    });
    guest.wcEmitter.emit('console-message', {
      level: 'info',
      message: 'native-ignored',
      lineNumber: 1,
      sourceId: 'app.js',
    });

    guest.emitCdpMessage('Runtime.consoleAPICalled', {
      type: 'log',
      args: [{ type: 'string', value: 'cdp-console' }],
    });
    guest.emitCdpMessage('Network.requestWillBeSent', {
      requestId: 'cdp-1',
      type: 'XHR',
      request: { method: 'GET', url: 'http://localhost:5173/cdp-owned' },
    });
    guest.emitCdpMessage('Network.responseReceived', {
      requestId: 'cdp-1',
      response: { status: 200, statusText: 'OK' },
    });
    guest.emitCdpMessage('Network.loadingFinished', {
      requestId: 'cdp-1',
      encodedDataLength: 128,
    });

    // After detach, passive capture resumes immediately
    active.detach();
    assert.equal(active.isAttached(), false);

    guest.wcEmitter.emit('console-message', {
      level: 'error',
      message: 'after-detach',
      lineNumber: 7,
      sourceId: 'app.js',
    });
    fakeSession.emitCompleted({
      id: 52,
      webContentsId: 5,
      method: 'GET',
      url: 'http://localhost:5173/after-detach',
      resourceType: 'xhr',
      timestamp: 700,
      statusCode: 500,
      statusLine: 'HTTP/1.1 500 Internal Server Error',
    });

    assert.deepEqual(
      active.getConsoleEntries({ limit: 10, clear: false }).entries.map((e) => e.text),
      ['cdp-console', 'after-detach'],
    );
    assert.deepEqual(
      active.getNetworkEntries({ failedOnly: false, limit: 10, clear: false }).entries.map((e) => e.url),
      [
        'http://localhost:5173/inflight',
        'http://localhost:5173/cdp-owned',
        'http://localhost:5173/after-detach',
      ],
    );

    pool.disposeAll();
  });

  it('auto-detaches on idle main-frame cross-document navigation and redirect, but stays attached when busy or pinned', async () => {
    const fakeSession = createFakeSession();
    const guest = createFakeWebContents(8, fakeSession.session);
    let keepAttached = false;
    const pool = new CdpSessionPool({ shouldKeepAttached: () => keepAttached });
    const cdp = pool.getOrCreate(guest.wc);

    let detachNotifications = 0;
    cdp.onDetached(() => {
      detachNotifications++;
    });

    // Idle main-frame cross-document navigation detaches
    await cdp.ensureAttached();
    guest.wcEmitter.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    assert.equal(cdp.isAttached(), false);
    assert.equal(detachNotifications, 1);

    // Idle main-frame redirect detaches
    await cdp.ensureAttached();
    guest.wcEmitter.emit('will-redirect', { isMainFrame: true, isSameDocument: false });
    assert.equal(cdp.isAttached(), false);
    assert.equal(detachNotifications, 2);

    // Same-document and subframe navigations do not detach
    await cdp.ensureAttached();
    guest.wcEmitter.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    guest.wcEmitter.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    assert.equal(cdp.isAttached(), true);

    // Pinned by annotator does not detach
    keepAttached = true;
    guest.wcEmitter.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    assert.equal(cdp.isAttached(), true);
    keepAttached = false;

    // Active runWithAttached op does not detach
    await cdp.runWithAttached(async () => {
      guest.wcEmitter.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
      assert.equal(cdp.isAttached(), true);
    });
    assert.equal(detachNotifications, 2);

    pool.disposeAll();
  });
});
