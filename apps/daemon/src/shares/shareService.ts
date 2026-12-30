import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isLoopbackShareBaseDomain,
  normalizeShareVisitorColor,
  type CreateShareRequest,
  PatchShareRequest,
  PublicShareComment,
  PublicShareMeta,
  ShareActionStep,
  ShareComment,
  ShareCommentStatus,
  ShareDomainConfig,
  ShareMeta,
  SharePreflightReport,
  ShareTarget,
  WebElementAnchor,
} from '@izzy/shared';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import { newShortId } from '../db/repos/id';
import {
  toPublicShareComment,
  toShareComment,
  type ShareCommentRepo,
  type StoredShareCommentRow,
} from '../db/repos/shareCommentRepo';
import {
  hashShareToken,
  resolveEffectiveShareStatus,
  toShareMeta,
  type ShareRepo,
  type StoredShareRow,
} from '../db/repos/shareRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { MobileSettingsStore } from '../mobile/mobileSettingsStore';
import {
  buildDefaultPreflightReport,
  buildPasscodeCookieValue,
  generateShareToken,
  hashAuthorKey,
  hashPasscode,
  isValidJpegBuffer,
  verifyPasscode,
  verifyPasscodeCookieValue,
} from './shareCrypto';
import { resolveArtifactHtmlTitle, resolveLocalServerTitle } from './shareHtmlTitle';
import { ShareRateLimiter } from './shareRateLimiter';
import { ShareTokenCache } from './shareTokenCache';

export { hashAuthorKey, hashPasscode, isValidJpegBuffer, verifyPasscode };

export const MAX_COMMENTS_PER_SHARE = 500;
export const MAX_SNAPSHOTS_PER_SHARE = 100;
export const MAX_SNAPSHOT_BYTES = 300 * 1024;
export const COMMENT_RATE_LIMIT_PER_MIN = 30;
export const PASSCODE_MAX_FAILURES = 5;
export const PASSCODE_WINDOW_MS = 5 * 60_000;
export const PASSCODE_LOCKOUT_MS = 5 * 60_000;

export type SharePreflightFn = (
  workspaceId: string,
  target: ShareTarget,
  opts?: { readonly runRuntimeProbe?: boolean },
) => Promise<SharePreflightReport>;

export interface ShareServiceDeps {
  readonly shareRepo: ShareRepo;
  readonly shareCommentRepo: ShareCommentRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly settingsStore: MobileSettingsStore;
  readonly eventBus: EventBus;
  readonly shareSnapshotsDir: string;
  readonly daemonSecret: string;
  readonly getDaemonPort?: () => number;
  readonly getMcpBridgePort?: () => number | null;
  readonly tokenCache?: ShareTokenCache;
  readonly rateLimiter?: ShareRateLimiter;
}

export class ShareService {
  readonly tokenCache: ShareTokenCache;
  readonly rateLimiter: ShareRateLimiter;
  private preflightFn?: SharePreflightFn;

  constructor(private readonly deps: ShareServiceDeps) {
    this.tokenCache = deps.tokenCache ?? new ShareTokenCache();
    this.rateLimiter = deps.rateLimiter ?? new ShareRateLimiter();
  }

  setPreflightHandler(fn: SharePreflightFn): void {
    this.preflightFn = fn;
  }

  getDomainConfig(): ShareDomainConfig | null {
    return this.deps.settingsStore.getShareDomainConfig();
  }

  buildShareUrl(share: Pick<StoredShareRow, 'token' | 'targetKind' | 'localInitialPath'>): string {
    const cfg = this.deps.settingsStore.getShareDomainConfig();
    const initialPath =
      share.targetKind === 'local_server' && share.localInitialPath ? share.localInitialPath : '/';
    if (!cfg) {
      return `http://127.0.0.1:${this.deps.getDaemonPort?.() ?? 41931}${initialPath}`;
    }
    if (isLoopbackShareBaseDomain(cfg.baseDomain)) {
      return `http://${cfg.hostPrefix}${share.token}.${cfg.baseDomain}:${this.deps.getDaemonPort?.() ?? 41931}${initialPath}`;
    }
    return `https://${cfg.hostPrefix}${share.token}.${cfg.baseDomain}${initialPath}`;
  }

  buildPasscodeCookieValue(share: Pick<StoredShareRow, 'id' | 'passcodeHash'>): string {
    return buildPasscodeCookieValue(this.deps.daemonSecret, share.id, share.passcodeHash);
  }

  verifyPasscodeCookie(share: Pick<StoredShareRow, 'id' | 'passcodeHash'>, value: string | null): boolean {
    return verifyPasscodeCookieValue(this.deps.daemonSecret, share.id, share.passcodeHash, value);
  }

  async runPreflight(
    workspaceId: string,
    target: ShareTarget,
    opts?: { readonly runRuntimeProbe?: boolean },
  ): Promise<SharePreflightReport> {
    if (this.preflightFn) {
      return this.preflightFn(workspaceId, target, opts);
    }
    return buildDefaultPreflightReport(target.kind, {
      hasDomainConfig: Boolean(this.deps.settingsStore.getShareDomainConfig()),
      port: target.kind === 'local_server' ? target.port : undefined,
      daemonPort: this.deps.getDaemonPort?.(),
      mcpPort: this.deps.getMcpBridgePort?.(),
    });
  }

  listAllShares(): ShareMeta[] {
    const now = Date.now();
    return this.deps.shareRepo
      .listAllWithCounts(false)
      .map((row) => toShareMeta(row, (s) => this.buildShareUrl(s), now));
  }

  listWorkspaceShares(workspaceId: string, includeRevoked = true): ShareMeta[] {
    const now = Date.now();
    return this.deps.shareRepo
      .listByWorkspaceWithCounts(workspaceId, includeRevoked)
      .map((row) => toShareMeta(row, (s) => this.buildShareUrl(s), now));
  }

  getShareMeta(shareId: string): ShareMeta | null {
    const row = this.deps.shareRepo.findByIdWithCounts(shareId);
    if (!row) return null;
    return toShareMeta(row, (s) => this.buildShareUrl(s));
  }

  resolveByToken(rawToken: string): StoredShareRow | null {
    const normalized = rawToken.trim().toLowerCase();
    if (!/^[a-z0-9]{8,32}$/.test(normalized)) return null;
    const tokenHash = hashShareToken(normalized);
    const cached = this.tokenCache.get(tokenHash);
    if (cached !== undefined) return cached;
    const found = this.deps.shareRepo.findByTokenHash(tokenHash);
    this.tokenCache.set(tokenHash, found);
    return found;
  }

  getActiveShareByToken(rawToken: string): {
    readonly share: StoredShareRow | null;
    readonly status: 'active' | 'not_found' | 'paused' | 'revoked' | 'expired';
  } {
    const share = this.resolveByToken(rawToken);
    if (!share) return { share: null, status: 'not_found' };
    const effective = resolveEffectiveShareStatus(share.storedStatus, share.expiresAt);
    if (effective !== 'active') return { share, status: effective };
    return { share, status: 'active' };
  }

  async createShare(
    workspaceId: string,
    input: CreateShareRequest,
    opts?: { readonly skipPreflight?: boolean },
  ): Promise<{ readonly share: ShareMeta; readonly preflight: SharePreflightReport }> {
    const workspace = this.deps.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }

    let derivedTitle = input.title?.trim();
    if (input.target.kind === 'artifact_html') {
      const artifact = this.deps.artifactRepo.findById(input.target.artifactId);
      if (!artifact || artifact.workspaceId !== workspaceId) {
        throw new AppError(404, 'NOT_FOUND', `HTML artifact not found: ${input.target.artifactId}`);
      }
      if (artifact.kind !== 'html') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Only HTML artifacts can be shared');
      }
      if (input.target.versionMode === 'pinned' && !input.target.pinnedVersionId) input.target.pinnedVersionId = artifact.latestVersionId;
      if (!derivedTitle) derivedTitle = await resolveArtifactHtmlTitle(this.deps.artifactRepo, artifact.id, input.target.pinnedVersionId ?? artifact.latestVersionId, artifact.title);
    } else {
      const daemonPort = this.deps.getDaemonPort?.();
      const mcpPort = this.deps.getMcpBridgePort?.();
      if (input.target.port === daemonPort || (mcpPort && input.target.port === mcpPort)) {
        throw new AppError(400, 'VALIDATION_ERROR', `Port ${input.target.port} is reserved by Izzy`);
      }
      if (!derivedTitle) derivedTitle = await resolveLocalServerTitle(input.target.port, input.target.initialPath, `localhost:${input.target.port}`);
    }

    const preflight = opts?.skipPreflight
      ? {
          ok: true,
          targetKind: input.target.kind,
          errors: [],
          warnings: [],
          checkedAt: Date.now(),
        }
      : await this.runPreflight(workspaceId, input.target);

    if (!preflight.ok) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Share preflight checks failed', preflight);
    }

    const now = Date.now();
    const id = newShortId('shr');
    const token = generateShareToken(10);
    const expiresAt =
      input.expiresInMs && input.expiresInMs > 0 ? now + input.expiresInMs : null;
    const passcodePlain = input.passcode?.trim() || null;
    const passcodeHash = passcodePlain ? hashPasscode(passcodePlain) : null;

    const inserted = this.deps.shareRepo.insert({
      id,
      workspaceId,
      title: derivedTitle.slice(0, 160),
      token,
      target: input.target,
      allowComments: input.allowComments ?? true,
      passcodeHash,
      passcodePlain,
      expiresAt,
      now,
    });
    this.tokenCache.set(inserted.tokenHash, inserted);
    const meta = this.getShareMeta(inserted.id)!;
    this.deps.eventBus.publish({ type: 'share_upserted', share: meta });
    return { share: meta, preflight };
  }

  updateShare(shareId: string, patch: PatchShareRequest): ShareMeta {
    const existing = this.deps.shareRepo.findById(shareId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Share not found: ${shareId}`);
    }
    const updated = this.deps.shareRepo.update(shareId, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.allowComments !== undefined ? { allowComments: patch.allowComments } : {}),
      ...(patch.passcode !== undefined
        ? { passcodeHash: patch.passcode ? hashPasscode(patch.passcode) : null, passcodePlain: patch.passcode ? patch.passcode.trim() : null }
        : {}),
      ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
      ...(patch.versionMode !== undefined ? { versionMode: patch.versionMode } : {}),
      ...(patch.pinnedVersionId !== undefined ? { pinnedVersionId: patch.pinnedVersionId } : {}),
      ...(patch.forwardHmrWs !== undefined ? { forwardHmrWs: patch.forwardHmrWs } : {}),
      updatedAt: Date.now(),
    });
    this.tokenCache.invalidate(existing.tokenHash);
    if (updated) this.tokenCache.set(updated.tokenHash, updated);
    const meta = this.getShareMeta(shareId)!;
    this.deps.eventBus.publish({ type: 'share_upserted', share: meta });
    return meta;
  }

  async deleteShare(shareId: string): Promise<void> {
    const existing = this.deps.shareRepo.findById(shareId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Share not found: ${shareId}`);
    }
    this.deps.shareRepo.deleteById(shareId);
    this.tokenCache.invalidate(existing.tokenHash);
    await fs
      .rm(path.join(this.deps.shareSnapshotsDir, shareId), { recursive: true, force: true })
      .catch(() => {});
    this.deps.eventBus.publish({
      type: 'share_deleted',
      shareId: existing.id,
      workspaceId: existing.workspaceId,
    });
  }

  async cleanupWorkspaceSnapshots(workspaceId: string): Promise<void> {
    const shareIds = this.deps.shareRepo.listIdsByWorkspace(workspaceId);
    this.tokenCache.clear();
    await Promise.all(
      shareIds.map((id) =>
        fs.rm(path.join(this.deps.shareSnapshotsDir, id), { recursive: true, force: true }).catch(() => {}),
      ),
    );
  }

  getPublicMeta(share: StoredShareRow): PublicShareMeta {
    let artifactVersionId: string | undefined;
    if (share.targetKind === 'artifact_html' && share.artifactId) {
      if (share.versionMode === 'pinned' && share.pinnedVersionId) {
        artifactVersionId = share.pinnedVersionId;
      } else {
        artifactVersionId = this.deps.artifactRepo.findById(share.artifactId)?.latestVersionId;
      }
    }
    return {
      title: share.title,
      targetKind: share.targetKind,
      allowComments: share.allowComments,
      ...(artifactVersionId ? { artifactVersionId } : {}),
    };
  }

  listComments(shareId: string, status: ShareCommentStatus | 'all' = 'all'): ShareComment[] {
    if (!this.deps.shareRepo.findById(shareId)) {
      throw new AppError(404, 'NOT_FOUND', `Share not found: ${shareId}`);
    }
    return this.deps.shareCommentRepo.listByShare(shareId, status).map(toShareComment);
  }

  listPublicComments(shareId: string, authorKeyRaw?: string | null): PublicShareComment[] {
    const authorKeyHash = authorKeyRaw?.trim() ? hashAuthorKey(authorKeyRaw.trim()) : null;
    return this.deps.shareCommentRepo
      .listByShare(shareId, 'all')
      .map((row) => toPublicShareComment(row, authorKeyHash));
  }

  async createPublicComment(input: {
    readonly share: StoredShareRow;
    readonly clientKey: string;
    readonly authorKeyRaw: string;
    readonly authorName: string;
    readonly authorColor?: string;
    readonly text: string;
    readonly routePath: string;
    readonly pageTitle: string;
    readonly artifactVersionId?: string;
    readonly anchor: WebElementAnchor;
    readonly actionTrail: readonly ShareActionStep[];
    readonly snapshot?: {
      readonly buffer: Buffer;
      readonly width?: number;
      readonly height?: number;
    };
  }): Promise<PublicShareComment> {
    if (!input.share.allowComments) {
      throw new AppError(403, 'FORBIDDEN', 'Comments are disabled for this share');
    }
    const rate = this.rateLimiter.checkLimit(
      `cmt:${input.share.id}:${input.clientKey}`,
      COMMENT_RATE_LIMIT_PER_MIN,
      60_000,
    );
    if (!rate.allowed) {
      throw new AppError(429, 'VALIDATION_ERROR', 'Too many comments, please wait', {
        retryAfterSec: rate.retryAfterSec,
      });
    }
    if (this.deps.shareCommentRepo.countByShare(input.share.id) >= MAX_COMMENTS_PER_SHARE) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Share comment limit reached');
    }

    const commentId = newShortId('shc');
    let snapshotPath: string | null = null;
    let snapshotWidth: number | null = null;
    let snapshotHeight: number | null = null;

    if (input.snapshot) {
      if (input.snapshot.buffer.length > MAX_SNAPSHOT_BYTES) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Snapshot exceeds 300KB limit');
      }
      if (!isValidJpegBuffer(input.snapshot.buffer)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Snapshot must be a valid JPEG image');
      }
      if (this.deps.shareCommentRepo.countSnapshotsByShare(input.share.id) < MAX_SNAPSHOTS_PER_SHARE) {
        const shareDir = path.join(this.deps.shareSnapshotsDir, input.share.id);
        await fs.mkdir(shareDir, { recursive: true });
        const target = path.join(shareDir, `${commentId}.jpg`);
        const tmp = `${target}.tmp`;
        await fs.writeFile(tmp, input.snapshot.buffer);
        await fs.rename(tmp, target);
        snapshotPath = target;
        snapshotWidth = input.snapshot.width ?? null;
        snapshotHeight = input.snapshot.height ?? null;
      }
    }

    const resolvedArtifactVersionId =
      input.artifactVersionId ??
      (input.share.targetKind === 'artifact_html'
        ? (input.share.pinnedVersionId ??
          (input.share.artifactId
            ? this.deps.artifactRepo.findById(input.share.artifactId)?.latestVersionId
            : undefined))
        : undefined);
    const now = Date.now();
    const authorKeyHash = hashAuthorKey(input.authorKeyRaw.trim() || commentId);
    const stored = this.deps.shareCommentRepo.insert({
      id: commentId,
      shareId: input.share.id,
      workspaceId: input.share.workspaceId,
      authorName: input.authorName.trim().slice(0, 60),
      authorColor: normalizeShareVisitorColor(input.authorColor, authorKeyHash),
      authorKeyHash,
      text: input.text.trim().slice(0, 4000),
      routePath: input.routePath.slice(0, 1024) || '/',
      pageTitle: input.pageTitle.slice(0, 256),
      artifactVersionId: resolvedArtifactVersionId ?? null,
      anchor: input.anchor,
      actionTrail: input.actionTrail.slice(-50),
      snapshotPath,
      snapshotWidth,
      snapshotHeight,
      now,
    });

    const shareMeta = this.getShareMeta(input.share.id)!;
    this.deps.eventBus.publish({
      type: 'share_comment_upserted',
      share: shareMeta,
      comment: toShareComment(stored),
    });
    return toPublicShareComment(stored, authorKeyHash);
  }

  async deletePublicComment(
    share: StoredShareRow,
    commentId: string,
    authorKeyRaw: string,
  ): Promise<void> {
    const existing = this.deps.shareCommentRepo.findById(commentId);
    if (!existing || existing.shareId !== share.id) {
      throw new AppError(404, 'NOT_FOUND', 'Comment not found');
    }
    const presenterHash = authorKeyRaw.trim() ? hashAuthorKey(authorKeyRaw.trim()) : '';
    if (!presenterHash || presenterHash !== existing.authorKeyHash) {
      throw new AppError(403, 'FORBIDDEN', 'Only the comment author can delete this comment');
    }
    await this.deleteCommentInternal(existing);
  }

  markCommentsRead(shareId: string, commentIds?: readonly string[]): {
    readonly updatedCount: number;
    readonly share: ShareMeta;
  } {
    if (!this.deps.shareRepo.findById(shareId)) {
      throw new AppError(404, 'NOT_FOUND', `Share not found: ${shareId}`);
    }
    const updatedCount = this.deps.shareCommentRepo.markRead(shareId, commentIds);
    const share = this.getShareMeta(shareId)!;
    if (updatedCount > 0) {
      this.deps.eventBus.publish({ type: 'share_upserted', share });
    }
    return { updatedCount, share };
  }

  updateCommentStatus(commentId: string, status: ShareCommentStatus): {
    readonly comment: ShareComment;
    readonly share: ShareMeta;
  } {
    const updated = this.deps.shareCommentRepo.updateStatus(commentId, status);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', `Comment not found: ${commentId}`);
    }
    const comment = toShareComment(updated);
    const share = this.getShareMeta(updated.shareId)!;
    this.deps.eventBus.publish({ type: 'share_comment_upserted', share, comment });
    return { comment, share };
  }

  async deleteComment(commentId: string): Promise<void> {
    const existing = this.deps.shareCommentRepo.findById(commentId);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Comment not found: ${commentId}`);
    }
    await this.deleteCommentInternal(existing);
  }

  getCommentSnapshot(commentId: string, requireShareId?: string): StoredShareCommentRow | null {
    const row = this.deps.shareCommentRepo.findById(commentId);
    if (!row || !row.snapshotPath) return null;
    if (requireShareId && row.shareId !== requireShareId) return null;
    return row;
  }

  private async deleteCommentInternal(existing: StoredShareCommentRow): Promise<void> {
    this.deps.shareCommentRepo.deleteById(existing.id);
    if (existing.snapshotPath) {
      await fs.rm(existing.snapshotPath, { force: true }).catch(() => {});
    }
    const share = this.getShareMeta(existing.shareId);
    if (share) {
      this.deps.eventBus.publish({
        type: 'share_comments_deleted',
        share,
        commentIds: [existing.id],
      });
    }
  }
}
