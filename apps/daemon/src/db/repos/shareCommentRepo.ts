import {
  pickShareVisitorPalette,
  type PublicShareComment,
  type ShareActionStep,
  type ShareComment,
  type ShareCommentStatus,
  type WebElementAnchor,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';

export interface StoredShareCommentRow {
  readonly id: string;
  readonly shareId: string;
  readonly workspaceId: string;
  readonly authorName: string;
  readonly authorColor: string | null;
  readonly authorKeyHash: string;
  readonly text: string;
  readonly status: ShareCommentStatus;
  readonly unread: boolean;
  readonly routePath: string;
  readonly pageTitle: string;
  readonly artifactVersionId: string | null;
  readonly anchor: WebElementAnchor;
  readonly actionTrail: ShareActionStep[];
  readonly snapshotPath: string | null;
  readonly snapshotWidth: number | null;
  readonly snapshotHeight: number | null;
  readonly discussedTurnId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

interface RawShareCommentRow {
  id: string;
  share_id: string;
  workspace_id: string;
  author_name: string;
  author_color: string | null;
  author_key_hash: string;
  text: string;
  status: ShareCommentStatus;
  unread: number;
  route_path: string;
  page_title: string;
  artifact_version_id: string | null;
  anchor_json: string;
  action_trail_json: string;
  snapshot_path: string | null;
  snapshot_width: number | null;
  snapshot_height: number | null;
  discussed_turn_id: string | null;
  created_at: number;
  updated_at: number;
}

function mapRow(row: RawShareCommentRow): StoredShareCommentRow {
  let actionTrail: ShareActionStep[] = [];
  try {
    const parsed = JSON.parse(row.action_trail_json) as unknown;
    if (Array.isArray(parsed)) actionTrail = parsed as ShareActionStep[];
  } catch {
    actionTrail = [];
  }
  return {
    id: row.id,
    shareId: row.share_id,
    workspaceId: row.workspace_id,
    authorName: row.author_name,
    authorColor: row.author_color ?? null,
    authorKeyHash: row.author_key_hash,
    text: row.text,
    status: row.status,
    unread: row.unread === 1,
    routePath: row.route_path,
    pageTitle: row.page_title,
    artifactVersionId: row.artifact_version_id,
    anchor: JSON.parse(row.anchor_json) as WebElementAnchor,
    actionTrail,
    snapshotPath: row.snapshot_path,
    snapshotWidth: row.snapshot_width,
    snapshotHeight: row.snapshot_height,
    discussedTurnId: row.discussed_turn_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toShareComment(row: StoredShareCommentRow): ShareComment {
  return {
    id: row.id,
    shareId: row.shareId,
    workspaceId: row.workspaceId,
    authorName: row.authorName,
    authorColor: row.authorColor ?? pickShareVisitorPalette(row.authorKeyHash).accent,
    text: row.text,
    status: row.status,
    unread: row.unread,
    routePath: row.routePath,
    pageTitle: row.pageTitle,
    ...(row.artifactVersionId ? { artifactVersionId: row.artifactVersionId } : {}),
    anchor: row.anchor,
    actionTrail: row.actionTrail,
    ...(row.snapshotPath
      ? { snapshotUrl: `/api/share-comments/${encodeURIComponent(row.id)}/snapshot` }
      : {}),
    ...(row.snapshotWidth ? { snapshotWidth: row.snapshotWidth } : {}),
    ...(row.snapshotHeight ? { snapshotHeight: row.snapshotHeight } : {}),
    ...(row.discussedTurnId ? { discussedTurnId: row.discussedTurnId } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicShareComment(
  row: StoredShareCommentRow,
  presenterAuthorKeyHash?: string | null,
): PublicShareComment {
  return {
    id: row.id,
    authorName: row.authorName,
    authorColor: row.authorColor ?? pickShareVisitorPalette(row.authorKeyHash).accent,
    text: row.text,
    status: row.status,
    routePath: row.routePath,
    pageTitle: row.pageTitle,
    ...(row.artifactVersionId ? { artifactVersionId: row.artifactVersionId } : {}),
    anchor: row.anchor,
    ...(row.snapshotPath
      ? { snapshotUrl: `/__izzy_share__/snapshots/${encodeURIComponent(row.id)}` }
      : {}),
    ...(row.snapshotWidth ? { snapshotWidth: row.snapshotWidth } : {}),
    ...(row.snapshotHeight ? { snapshotHeight: row.snapshotHeight } : {}),
    canDelete: Boolean(presenterAuthorKeyHash && presenterAuthorKeyHash === row.authorKeyHash),
    createdAt: row.createdAt,
  };
}

export interface InsertShareCommentInput {
  readonly id: string;
  readonly shareId: string;
  readonly workspaceId: string;
  readonly authorName: string;
  readonly authorColor?: string | null;
  readonly authorKeyHash: string;
  readonly text: string;
  readonly routePath: string;
  readonly pageTitle: string;
  readonly artifactVersionId?: string | null;
  readonly anchor: WebElementAnchor;
  readonly actionTrail: readonly ShareActionStep[];
  readonly snapshotPath?: string | null;
  readonly snapshotWidth?: number | null;
  readonly snapshotHeight?: number | null;
  readonly now: number;
}

export class ShareCommentRepo {
  constructor(private readonly db: DaemonDatabase) {}

  insert(input: InsertShareCommentInput): StoredShareCommentRow {
    this.db.sqlite
      .prepare(
        `INSERT INTO share_comments (
           id, share_id, workspace_id, author_name, author_color, author_key_hash,
           text, status, unread, route_path, page_title, artifact_version_id,
           anchor_json, action_trail_json, snapshot_path, snapshot_width, snapshot_height,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.shareId,
        input.workspaceId,
        input.authorName,
        input.authorColor ?? null,
        input.authorKeyHash,
        input.text,
        input.routePath,
        input.pageTitle,
        input.artifactVersionId ?? null,
        JSON.stringify(input.anchor),
        JSON.stringify(input.actionTrail),
        input.snapshotPath ?? null,
        input.snapshotWidth ?? null,
        input.snapshotHeight ?? null,
        input.now,
        input.now,
      );
    return this.findById(input.id)!;
  }

  findById(id: string): StoredShareCommentRow | null {
    const row = this.db.sqlite.prepare('SELECT * FROM share_comments WHERE id = ?').get(id) as
      | RawShareCommentRow
      | undefined;
    return row ? mapRow(row) : null;
  }

  findManyByIds(workspaceId: string, ids: readonly string[]): StoredShareCommentRow[] {
    if (ids.length === 0) return [];
    const uniqueIds = [...new Set(ids)];
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(
        `SELECT * FROM share_comments
         WHERE workspace_id = ? AND id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(workspaceId, ...uniqueIds) as unknown as RawShareCommentRow[];
    return rows.map(mapRow);
  }

  listByShare(
    shareId: string,
    status: ShareCommentStatus | 'all' = 'all',
  ): StoredShareCommentRow[] {
    const rows =
      status === 'all'
        ? (this.db.sqlite
            .prepare('SELECT * FROM share_comments WHERE share_id = ? ORDER BY created_at ASC')
            .all(shareId) as unknown as RawShareCommentRow[])
        : (this.db.sqlite
            .prepare(
              'SELECT * FROM share_comments WHERE share_id = ? AND status = ? ORDER BY created_at ASC',
            )
            .all(shareId, status) as unknown as RawShareCommentRow[]);
    return rows.map(mapRow);
  }

  countByShare(shareId: string): number {
    const row = this.db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM share_comments WHERE share_id = ?')
      .get(shareId) as { cnt: number };
    return Number(row.cnt ?? 0);
  }

  countSnapshotsByShare(shareId: string): number {
    const row = this.db.sqlite
      .prepare(
        'SELECT COUNT(*) AS cnt FROM share_comments WHERE share_id = ? AND snapshot_path IS NOT NULL',
      )
      .get(shareId) as { cnt: number };
    return Number(row.cnt ?? 0);
  }

  markRead(shareId: string, commentIds?: readonly string[], now = Date.now()): number {
    if (commentIds && commentIds.length === 0) return 0;
    if (commentIds && commentIds.length > 0) {
      const unique = [...new Set(commentIds)];
      const placeholders = unique.map(() => '?').join(', ');
      const res = this.db.sqlite
        .prepare(
          `UPDATE share_comments
           SET unread = 0, updated_at = ?
           WHERE share_id = ? AND unread = 1 AND id IN (${placeholders})`,
        )
        .run(now, shareId, ...unique);
      return Number(res.changes);
    }
    const res = this.db.sqlite
      .prepare('UPDATE share_comments SET unread = 0, updated_at = ? WHERE share_id = ? AND unread = 1')
      .run(now, shareId);
    return Number(res.changes);
  }

  markDiscussed(
    workspaceId: string,
    commentIds: readonly string[],
    turnId: string,
    now = Date.now(),
  ): StoredShareCommentRow[] {
    if (commentIds.length === 0) return [];
    const unique = [...new Set(commentIds)];
    const placeholders = unique.map(() => '?').join(', ');
    this.db.sqlite
      .prepare(
        `UPDATE share_comments
         SET status = CASE WHEN status = 'open' THEN 'discussed' ELSE status END,
             unread = 0,
             discussed_turn_id = ?,
             updated_at = ?
         WHERE workspace_id = ? AND id IN (${placeholders})`,
      )
      .run(turnId, now, workspaceId, ...unique);
    return this.findManyByIds(workspaceId, unique);
  }

  updateStatus(id: string, status: ShareCommentStatus, now = Date.now()): StoredShareCommentRow | null {
    const res = this.db.sqlite
      .prepare('UPDATE share_comments SET status = ?, unread = 0, updated_at = ? WHERE id = ?')
      .run(status, now, id);
    if (res.changes === 0) return null;
    return this.findById(id);
  }

  deleteById(id: string): StoredShareCommentRow | null {
    const existing = this.findById(id);
    if (!existing) return null;
    this.db.sqlite.prepare('DELETE FROM share_comments WHERE id = ?').run(id);
    return existing;
  }
}
