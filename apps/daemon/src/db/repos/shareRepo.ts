import crypto from 'node:crypto';
import type {
  ArtifactShareVersionMode,
  ShareMeta,
  ShareStatus,
  ShareTarget,
  ShareTargetKind,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';

export interface StoredShareRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly token: string;
  readonly tokenHash: string;
  readonly targetKind: ShareTargetKind;
  readonly artifactId: string | null;
  readonly versionMode: ArtifactShareVersionMode | null;
  readonly pinnedVersionId: string | null;
  readonly localPort: number | null;
  readonly localInitialPath: string | null;
  readonly forwardHmrWs: boolean;
  readonly storedStatus: 'active' | 'paused' | 'revoked';
  readonly allowComments: boolean;
  readonly passcodeHash: string | null;
  readonly passcodePlain: string | null;
  readonly expiresAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface StoredShareWithCounts extends StoredShareRow {
  readonly totalCommentCount: number;
  readonly openCommentCount: number;
  readonly unreadCommentCount: number;
  readonly lastCommentAt: number | null;
}

interface RawShareRow {
  id: string;
  workspace_id: string;
  title: string;
  token: string;
  token_hash: string;
  target_kind: ShareTargetKind;
  artifact_id: string | null;
  version_mode: ArtifactShareVersionMode | null;
  pinned_version_id: string | null;
  local_port: number | null;
  local_initial_path: string | null;
  forward_hmr_ws: number;
  status: 'active' | 'paused' | 'revoked';
  allow_comments: number;
  passcode_hash: string | null;
  passcode_plain: string | null;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
  total_count?: number | null;
  open_count?: number | null;
  unread_count?: number | null;
  last_comment_at?: number | null;
}

const AGG_SUBQUERY = `
  SELECT share_id,
         COUNT(*) AS total_count,
         SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
         SUM(CASE WHEN unread = 1 THEN 1 ELSE 0 END) AS unread_count,
         MAX(created_at) AS last_comment_at
  FROM share_comments
  GROUP BY share_id
`;

export function hashShareToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.toLowerCase(), 'utf8').digest('hex');
}

export function resolveEffectiveShareStatus(
  storedStatus: 'active' | 'paused' | 'revoked',
  expiresAt: number | null,
  now = Date.now(),
): ShareStatus {
  if (storedStatus === 'active' && expiresAt !== null && now >= expiresAt) {
    return 'expired';
  }
  return storedStatus;
}

function mapBaseRow(row: RawShareRow): StoredShareRow {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    token: row.token,
    tokenHash: row.token_hash,
    targetKind: row.target_kind,
    artifactId: row.artifact_id,
    versionMode: row.version_mode,
    pinnedVersionId: row.pinned_version_id,
    localPort: row.local_port,
    localInitialPath: row.local_initial_path,
    forwardHmrWs: row.forward_hmr_ws === 1,
    storedStatus: row.status,
    allowComments: row.allow_comments === 1,
    passcodeHash: row.passcode_hash,
    passcodePlain: row.passcode_plain ?? null,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRowWithCounts(row: RawShareRow): StoredShareWithCounts {
  return {
    ...mapBaseRow(row),
    totalCommentCount: Number(row.total_count ?? 0),
    openCommentCount: Number(row.open_count ?? 0),
    unreadCommentCount: Number(row.unread_count ?? 0),
    lastCommentAt: row.last_comment_at ?? null,
  };
}

export function toShareMeta(
  row: StoredShareWithCounts,
  buildShareUrl: (share: StoredShareRow) => string,
  now = Date.now(),
): ShareMeta {
  const target: ShareTarget =
    row.targetKind === 'artifact_html'
      ? {
          kind: 'artifact_html',
          artifactId: row.artifactId ?? '',
          versionMode: row.versionMode ?? 'follow_latest',
          ...(row.pinnedVersionId ? { pinnedVersionId: row.pinnedVersionId } : {}),
        }
      : {
          kind: 'local_server',
          port: row.localPort ?? 0,
          initialPath: row.localInitialPath ?? '/',
          forwardHmrWs: row.forwardHmrWs,
        };

  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    token: row.token,
    shareUrl: buildShareUrl(row),
    target,
    status: resolveEffectiveShareStatus(row.storedStatus, row.expiresAt, now),
    allowComments: row.allowComments,
    hasPasscode: Boolean(row.passcodeHash),
    passcode: row.passcodePlain ?? null,
    expiresAt: row.expiresAt,
    openCommentCount: row.openCommentCount,
    unreadCommentCount: row.unreadCommentCount,
    totalCommentCount: row.totalCommentCount,
    lastCommentAt: row.lastCommentAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface InsertShareInput {
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly token: string;
  readonly target: ShareTarget;
  readonly allowComments: boolean;
  readonly passcodeHash: string | null;
  readonly passcodePlain: string | null;
  readonly expiresAt: number | null;
  readonly now: number;
}

export interface UpdateSharePatch {
  readonly title?: string;
  readonly status?: 'active' | 'paused' | 'revoked';
  readonly allowComments?: boolean;
  readonly passcodeHash?: string | null;
  readonly passcodePlain?: string | null;
  readonly expiresAt?: number | null;
  readonly versionMode?: ArtifactShareVersionMode;
  readonly pinnedVersionId?: string | null;
  readonly forwardHmrWs?: boolean;
  readonly updatedAt: number;
}

export class ShareRepo {
  constructor(private readonly db: DaemonDatabase) {}

  insert(input: InsertShareInput): StoredShareRow {
    const token = input.token.toLowerCase();
    const tokenHash = hashShareToken(token);
    const isHtml = input.target.kind === 'artifact_html';
    this.db.sqlite
      .prepare(
        `INSERT INTO shares (
           id, workspace_id, title, token, token_hash, target_kind,
           artifact_id, version_mode, pinned_version_id,
           local_port, local_initial_path, forward_hmr_ws,
           status, allow_comments, passcode_hash, passcode_plain, expires_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.workspaceId,
        input.title,
        token,
        tokenHash,
        input.target.kind,
        isHtml ? input.target.artifactId : null,
        isHtml ? input.target.versionMode : null,
        isHtml ? (input.target.pinnedVersionId ?? null) : null,
        isHtml ? null : input.target.port,
        isHtml ? null : input.target.initialPath,
        isHtml ? 0 : input.target.forwardHmrWs ? 1 : 0,
        input.allowComments ? 1 : 0,
        input.passcodeHash,
        input.passcodePlain,
        input.expiresAt,
        input.now,
        input.now,
      );
    return this.findById(input.id)!;
  }

  findById(id: string): StoredShareRow | null {
    const row = this.db.sqlite.prepare('SELECT * FROM shares WHERE id = ?').get(id) as
      | RawShareRow
      | undefined;
    return row ? mapBaseRow(row) : null;
  }

  findByTokenHash(tokenHash: string): StoredShareRow | null {
    const row = this.db.sqlite
      .prepare('SELECT * FROM shares WHERE token_hash = ? LIMIT 1')
      .get(tokenHash) as RawShareRow | undefined;
    return row ? mapBaseRow(row) : null;
  }

  findByIdWithCounts(id: string): StoredShareWithCounts | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT s.*, c.total_count, c.open_count, c.unread_count, c.last_comment_at
         FROM shares s
         LEFT JOIN (${AGG_SUBQUERY}) c ON c.share_id = s.id
         WHERE s.id = ?
         LIMIT 1`,
      )
      .get(id) as RawShareRow | undefined;
    return row ? mapRowWithCounts(row) : null;
  }

  listByWorkspaceWithCounts(workspaceId: string, includeRevoked = true): StoredShareWithCounts[] {
    const whereClause = includeRevoked
      ? 'WHERE s.workspace_id = ?'
      : "WHERE s.workspace_id = ? AND s.status != 'revoked'";
    const rows = this.db.sqlite
      .prepare(
        `SELECT s.*, c.total_count, c.open_count, c.unread_count, c.last_comment_at
         FROM shares s
         LEFT JOIN (${AGG_SUBQUERY}) c ON c.share_id = s.id
         ${whereClause}
         ORDER BY s.updated_at DESC`,
      )
      .all(workspaceId) as unknown as RawShareRow[];
    return rows.map(mapRowWithCounts);
  }

  listAllWithCounts(includeRevoked = false): StoredShareWithCounts[] {
    const whereClause = includeRevoked ? '' : "WHERE s.status != 'revoked'";
    const rows = this.db.sqlite
      .prepare(
        `SELECT s.*, c.total_count, c.open_count, c.unread_count, c.last_comment_at
         FROM shares s
         LEFT JOIN (${AGG_SUBQUERY}) c ON c.share_id = s.id
         ${whereClause}
         ORDER BY s.updated_at DESC`,
      )
      .all() as unknown as RawShareRow[];
    return rows.map(mapRowWithCounts);
  }

  update(id: string, patch: UpdateSharePatch): StoredShareRow | null {
    const sets: string[] = ['updated_at = ?'];
    const params: Array<string | number | null> = [patch.updatedAt];

    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.allowComments !== undefined) {
      sets.push('allow_comments = ?');
      params.push(patch.allowComments ? 1 : 0);
    }
    if (patch.passcodeHash !== undefined) {
      sets.push('passcode_hash = ?');
      params.push(patch.passcodeHash);
    }
    if (patch.passcodePlain !== undefined) {
      sets.push('passcode_plain = ?');
      params.push(patch.passcodePlain);
    }
    if (patch.expiresAt !== undefined) {
      sets.push('expires_at = ?');
      params.push(patch.expiresAt);
    }
    if (patch.versionMode !== undefined) {
      sets.push('version_mode = ?');
      params.push(patch.versionMode);
    }
    if (patch.pinnedVersionId !== undefined) {
      sets.push('pinned_version_id = ?');
      params.push(patch.pinnedVersionId);
    }
    if (patch.forwardHmrWs !== undefined) {
      sets.push('forward_hmr_ws = ?');
      params.push(patch.forwardHmrWs ? 1 : 0);
    }

    params.push(id);
    const result = this.db.sqlite
      .prepare(`UPDATE shares SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params);
    if (result.changes === 0) return null;
    return this.findById(id);
  }

  deleteById(id: string): boolean {
    const result = this.db.sqlite.prepare('DELETE FROM shares WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  listIdsByWorkspace(workspaceId: string): string[] {
    const rows = this.db.sqlite
      .prepare('SELECT id FROM shares WHERE workspace_id = ?')
      .all(workspaceId) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }
}
