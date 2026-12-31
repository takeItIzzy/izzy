import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import type { Duplex } from 'node:stream';
import {
  CreatePublicShareCommentPayloadSchema,
  SHARE_RUNTIME_SCRIPT,
  SHARE_SNAPSHOT_HELPER_SCRIPT,
  UnlockShareRequestSchema,
} from '@izzy/shared';
import type { StoredShareRow } from '../db/repos/shareRepo';
import { resolveTrustedClientIp } from '../http/clientIp';
import { AppError } from '../http/errors';
import { parseCookieValue } from '../mobile/mobileAuthService';
import { verifyPasscode } from './shareCrypto';
import { renderPasscodeHtml, renderStatusHtml } from './shareGateTemplates';
import {
  PASSCODE_LOCKOUT_MS,
  PASSCODE_MAX_FAILURES,
  PASSCODE_WINDOW_MS,
  type ShareService,
} from './shareService';

export const SHARE_PASSCODE_COOKIE_NAME = '__izzy_share_auth';

const RUNTIME_HASH = crypto
  .createHash('sha256')
  .update(SHARE_RUNTIME_SCRIPT)
  .digest('hex')
  .slice(0, 12);
const SNAPSHOT_HASH = crypto
  .createHash('sha256')
  .update(SHARE_SNAPSHOT_HELPER_SCRIPT)
  .digest('hex')
  .slice(0, 12);

export const SHARE_RUNTIME_SCRIPT_URL = `/__izzy_share__/runtime.js?v=${RUNTIME_HASH}`;
export const SHARE_SNAPSHOT_HELPER_URL = `/__izzy_share__/snapshot-helper.js?v=${SNAPSHOT_HASH}`;

export type LocalServerShareProxy = {
  handleHttp(share: StoredShareRow, req: Request, url: URL): Promise<Response>;
  handleUpgrade(share: StoredShareRow, req: IncomingMessage, socket: Duplex, head: Buffer): void;
};

const PASSCODE_GLOBAL_MAX_FAILURES = 20;

function resolveClientIp(req: Request, remoteAddress?: string): string {
  return resolveTrustedClientIp((name) => req.headers.get(name), remoteAddress, 'unknown');
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(extraHeaders ?? {}),
    },
  });
}

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  try {
    return new URL(req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeShareRedirectPath(
  raw: string | null | undefined,
  fallback = '/',
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\r\n\0]/.test(trimmed)) return fallback;
  if (trimmed.startsWith('/__izzy_share__')) return fallback;
  return trimmed;
}

export class ShareGateway {
  private localServerProxy: LocalServerShareProxy | null = null;

  constructor(
    private readonly shareService: ShareService,
    private readonly handleArtifact: (
      share: StoredShareRow,
      req: Request,
      url: URL,
    ) => Promise<Response>,
  ) {}

  setLocalServerProxy(proxy: LocalServerShareProxy): void {
    this.localServerProxy = proxy;
  }

  async handleHttp(
    token: string,
    req: Request,
    url: URL,
    meta?: { readonly remoteAddress?: string },
  ): Promise<Response> {
    const resolved = this.shareService.getActiveShareByToken(token);
    if (resolved.status === 'not_found' || !resolved.share) {
      return renderStatusHtml('分享不存在', '该链接无效或已被删除。', 404, 'error');
    }
    if (resolved.status === 'paused') {
      return renderStatusHtml('分享已暂停', '作者已暂时关闭该链接的访问。', 410, 'warning');
    }
    if (resolved.status === 'revoked') {
      return renderStatusHtml('分享已撤销', '该链接已被撤销。', 410, 'error');
    }
    if (resolved.status === 'expired') {
      return renderStatusHtml('分享已过期', '该链接已超过有效期。', 410, 'error');
    }

    const share = resolved.share;
    if (url.pathname === '/__izzy_share__/unlock' && req.method === 'POST') {
      return this.handleUnlock(share, req, meta?.remoteAddress);
    }

    if (share.passcodeHash) {
      const cookieVal = parseCookieValue(req.headers.get('cookie') ?? undefined, SHARE_PASSCODE_COOKIE_NAME);
      if (!this.shareService.verifyPasscodeCookie(share, cookieVal)) {
        if (url.pathname.startsWith('/__izzy_share__/')) {
          return jsonResponse({ error: 'Passcode required' }, 401);
        }
        const defaultNext = sanitizeShareRedirectPath(share.localInitialPath, '/');
        const nextPath = sanitizeShareRedirectPath(`${url.pathname}${url.search}`, defaultNext);
        return renderPasscodeHtml(share.title, undefined, nextPath);
      }
    }

    if (url.pathname === '/__izzy_share__/runtime.js') {
      return new Response(SHARE_RUNTIME_SCRIPT, {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (url.pathname === '/__izzy_share__/snapshot-helper.js') {
      const cacheControl = url.searchParams.has('v')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';
      return new Response(SHARE_SNAPSHOT_HELPER_SCRIPT, {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': cacheControl,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (url.pathname === '/__izzy_share__/meta' && req.method === 'GET') {
      return jsonResponse(this.shareService.getPublicMeta(share));
    }

    if (url.pathname === '/__izzy_share__/comments') {
      if (req.method === 'GET') {
        const authorKey = req.headers.get('x-share-author-key');
        const comments = this.shareService.listPublicComments(share.id, authorKey);
        const payload = { comments };
        const etag = `"${crypto.createHash('sha1').update(JSON.stringify(payload)).digest('hex').slice(0, 16)}"`;
        if (req.headers.get('if-none-match') === etag) {
          return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-cache' } });
        }
        return jsonResponse(payload, 200, { ETag: etag, 'Cache-Control': 'no-cache' });
      }
      if (req.method === 'POST') {
        return this.handleCreateComment(share, req, meta?.remoteAddress);
      }
      return new Response('Method Not Allowed', { status: 405 });
    }

    const deleteMatch = /^\/__izzy_share__\/comments\/([^/]+)$/.exec(url.pathname);
    if (deleteMatch && req.method === 'DELETE') {
      const commentId = decodeURIComponent(deleteMatch[1]!);
      const authorKey = req.headers.get('x-share-author-key') ?? '';
      try {
        await this.shareService.deletePublicComment(share, commentId, authorKey);
        return new Response(null, { status: 204 });
      } catch (err) {
        if (err instanceof AppError) {
          return jsonResponse({ error: err.message }, err.status);
        }
        return jsonResponse({ error: 'Delete failed' }, 500);
      }
    }

    const snapMatch = /^\/__izzy_share__\/snapshots\/([^/]+)$/.exec(url.pathname);
    if (snapMatch && req.method === 'GET') {
      const commentId = decodeURIComponent(snapMatch[1]!);
      const row = this.shareService.getCommentSnapshot(commentId, share.id);
      if (!row?.snapshotPath) {
        return new Response('Not Found', { status: 404 });
      }
      const stat = await fsp.stat(row.snapshotPath).catch(() => null);
      if (!stat?.isFile()) {
        return new Response('Not Found', { status: 404 });
      }
      const stream = Readable.toWeb(fs.createReadStream(row.snapshotPath)) as ReadableStream<Uint8Array>;
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(stat.size),
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (share.targetKind === 'artifact_html') {
      return this.handleArtifact(share, req, url);
    }

    if (this.localServerProxy) {
      return this.localServerProxy.handleHttp(share, req, url);
    }
    return renderStatusHtml('暂不支持', '本地开发服务器代理未启用。', 503, 'error');
  }

  handleUpgrade(token: string, req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const resolved = this.shareService.getActiveShareByToken(token);
    if (resolved.status !== 'active' || !resolved.share) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const share = resolved.share;
    if (share.passcodeHash) {
      const cookieVal = parseCookieValue(req.headers.cookie, SHARE_PASSCODE_COOKIE_NAME);
      if (!this.shareService.verifyPasscodeCookie(share, cookieVal)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    if (share.targetKind !== 'local_server' || !this.localServerProxy) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    this.localServerProxy.handleUpgrade(share, req, socket, head);
  }

  private async handleUnlock(
    share: StoredShareRow,
    req: Request,
    remoteAddress?: string,
  ): Promise<Response> {
    const contentType = (req.headers.get('content-type') ?? '').toLowerCase();
    const isJson = contentType.includes('application/json');
    const defaultNext = sanitizeShareRedirectPath(share.localInitialPath, '/');

    const clientIp = resolveClientIp(req, remoteAddress);
    const lockKey = `pass:${share.id}:${clientIp}`;
    const globalLockKey = `pass_global:${share.id}`;
    const lockState = this.shareService.rateLimiter.isLocked(lockKey);
    const globalLockState = this.shareService.rateLimiter.isLocked(globalLockKey);
    const activeLock = lockState.locked ? lockState : globalLockState;
    if (activeLock.locked) {
      const message = `尝试次数过多，请 ${activeLock.retryAfterSec} 秒后再试`;
      return isJson
        ? jsonResponse({ error: message }, 429)
        : renderPasscodeHtml(share.title, message, defaultNext);
    }

    let passcode = '';
    let rawNext: string | undefined;
    if (isJson) {
      const raw = await req.json().catch(() => null);
      const parsed = UnlockShareRequestSchema.safeParse(raw);
      passcode = parsed.success ? parsed.data.passcode : '';
      rawNext = parsed.success ? parsed.data.next : undefined;
    } else {
      const form = await req.formData().catch(() => null);
      const value = form?.get('passcode');
      const nextValue = form?.get('next');
      passcode = typeof value === 'string' ? value : '';
      rawNext = typeof nextValue === 'string' ? nextValue : undefined;
    }
    const nextPath = sanitizeShareRedirectPath(rawNext, defaultNext);

    if (!share.passcodeHash || !passcode || !verifyPasscode(passcode, share.passcodeHash)) {
      this.shareService.rateLimiter.recordFailure(
        lockKey,
        PASSCODE_MAX_FAILURES,
        PASSCODE_WINDOW_MS,
        PASSCODE_LOCKOUT_MS,
      );
      this.shareService.rateLimiter.recordFailure(
        globalLockKey,
        PASSCODE_GLOBAL_MAX_FAILURES,
        PASSCODE_WINDOW_MS,
        PASSCODE_LOCKOUT_MS,
      );
      return isJson
        ? jsonResponse({ error: '口令错误' }, 401)
        : renderPasscodeHtml(share.title, '口令错误', nextPath);
    }

    this.shareService.rateLimiter.reset(lockKey);
    this.shareService.rateLimiter.reset(globalLockKey);
    const cookieVal = this.shareService.buildPasscodeCookieValue(share);
    const parts = [
      `${SHARE_PASSCODE_COOKIE_NAME}=${encodeURIComponent(cookieVal)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      'Max-Age=86400',
    ];
    if (isHttpsRequest(req)) parts.push('Secure');

    if (isJson) {
      return new Response(JSON.stringify({ ok: true, redirectTo: nextPath }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': parts.join('; '),
        },
      });
    }
    return new Response(null, {
      status: 303,
      headers: { Location: nextPath, 'Set-Cookie': parts.join('; ') },
    });
  }

  private async handleCreateComment(
    share: StoredShareRow,
    req: Request,
    remoteAddress?: string,
  ): Promise<Response> {
    const form = await req.formData().catch(() => null);
    if (!form) return jsonResponse({ error: 'Expected multipart form-data' }, 400);
    const rawPayload = form.get('payload');
    if (typeof rawPayload !== 'string') {
      return jsonResponse({ error: 'Missing payload field' }, 400);
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawPayload);
    } catch {
      return jsonResponse({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = CreatePublicShareCommentPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return jsonResponse({ error: 'Invalid comment fields', details: parsed.error.flatten() }, 400);
    }

    let snapshot: { buffer: Buffer; width?: number; height?: number } | undefined;
    const rawSnap = form.get('snapshot');
    if (rawSnap && typeof rawSnap !== 'string') {
      const arrayBuf = await rawSnap.arrayBuffer();
      snapshot = {
        buffer: Buffer.from(arrayBuf),
        ...(parsed.data.snapshotWidth ? { width: parsed.data.snapshotWidth } : {}),
        ...(parsed.data.snapshotHeight ? { height: parsed.data.snapshotHeight } : {}),
      };
    }

    try {
      const comment = await this.shareService.createPublicComment({
        share,
        clientKey: resolveClientIp(req, remoteAddress),
        authorKeyRaw: req.headers.get('x-share-author-key') ?? '',
        authorName: parsed.data.authorName,
        authorColor: parsed.data.authorColor,
        text: parsed.data.text,
        routePath: parsed.data.routePath,
        pageTitle: parsed.data.pageTitle,
        artifactVersionId: parsed.data.artifactVersionId,
        anchor: parsed.data.anchor,
        actionTrail: parsed.data.actionTrail,
        snapshot,
      });
      return jsonResponse({ comment }, 201);
    } catch (err) {
      if (err instanceof AppError) {
        return jsonResponse({ error: err.message }, err.status);
      }
      return jsonResponse({ error: 'Failed to save comment' }, 500);
    }
  }
}
