import type {
  ArtifactCanvasLayoutUpdateItem,
  ArtifactKind,
  TurnArtifactBinding,
} from '@izzy/shared';
import type { ArtifactPreviewSigner } from '../../artifacts/artifactPreviewSigner';
import type { DaemonDatabase } from '../database';
import {
  buildPreviewUrlIfHtml,
  buildVersionContentUrl,
  buildVersionRawUrl,
  mapArtifactRow as mapArtifact,
  mapArtifactVersionRow as mapArtifactVersion,
  toArtifactMeta,
  toArtifactVersionMeta,
  type ArtifactRow,
  type ArtifactVersionRow,
  type StoredArtifact,
  type StoredArtifactVersion,
  type TurnBindingJoinedRow,
} from './artifactRepoMapper';

export {
  buildVersionContentUrl,
  buildVersionRawUrl,
  toArtifactMeta,
  toArtifactVersionMeta,
  type StoredArtifact,
  type StoredArtifactVersion,
};

const ARTIFACT_JOINED_SELECT = `SELECT a.id, a.workspace_id, a.session_id, a.turn_id, a.kind, a.title, a.source_path,
  a.snapshot_path, a.mime_type, a.size_bytes, a.latest_version_id,
  a.canvas_x, a.canvas_y, a.canvas_w, a.canvas_h, a.canvas_z, a.created_at, a.updated_at,
  lv.bundle_entry_rel AS latest_bundle_entry_rel
  FROM artifacts a
  LEFT JOIN artifact_versions lv ON lv.id = a.latest_version_id`;

const VERSION_SELECT_COLS = `av.id, av.artifact_id, av.workspace_id, av.version_num, av.snapshot_path,
  av.mime_type, av.size_bytes, av.source_mtime_ms, av.bundle_root, av.bundle_entry_rel,
  av.bundle_deps_json, av.created_at, a.kind, a.source_path`;

export interface ArtifactListPageOptions {
  readonly workspaceId?: string;
  readonly sessionId?: string;
  readonly kind?: ArtifactKind;
  readonly cursor?: { readonly updatedAt: number; readonly id: string };
  readonly limit: number;
}

export interface ArtifactListPageResult {
  readonly items: StoredArtifact[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

export class ArtifactRepo {
  constructor(
    private readonly db: DaemonDatabase,
    private readonly previewSigner?: ArtifactPreviewSigner,
  ) {}

  listAll(): StoredArtifact[] {
    const rows = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} ORDER BY a.updated_at DESC`)
      .all() as unknown as ArtifactRow[];
    return rows.map((row) => mapArtifact(row, this.previewSigner));
  }

  listByWorkspace(workspaceId: string): StoredArtifact[] {
    const rows = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} WHERE a.workspace_id = ? ORDER BY a.updated_at DESC`)
      .all(workspaceId) as unknown as ArtifactRow[];
    return rows.map((row) => mapArtifact(row, this.previewSigner));
  }

  listBySession(sessionId: string): StoredArtifact[] {
    const rows = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} WHERE a.session_id = ? ORDER BY a.updated_at DESC`)
      .all(sessionId) as unknown as ArtifactRow[];
    return rows.map((row) => mapArtifact(row, this.previewSigner));
  }

  listPage(opts: ArtifactListPageOptions): ArtifactListPageResult {
    const filterClauses: string[] = [];
    const filterParams: (string | number)[] = [];
    if (opts.workspaceId) {
      filterClauses.push('a.workspace_id = ?');
      filterParams.push(opts.workspaceId);
    }
    if (opts.sessionId) {
      filterClauses.push('a.session_id = ?');
      filterParams.push(opts.sessionId);
    }
    if (opts.kind) {
      filterClauses.push('a.kind = ?');
      filterParams.push(opts.kind);
    }
    const countWhere = filterClauses.length > 0 ? `WHERE ${filterClauses.join(' AND ')}` : '';
    const countRow = this.db.sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM artifacts a ${countWhere}`)
      .get(...filterParams) as { cnt: number };

    const pageClauses = [...filterClauses];
    const pageParams = [...filterParams];
    if (opts.cursor) {
      pageClauses.push('(a.updated_at, a.id) < (?, ?)');
      pageParams.push(opts.cursor.updatedAt, opts.cursor.id);
    }
    const pageWhere = pageClauses.length > 0 ? `WHERE ${pageClauses.join(' AND ')}` : '';
    const rows = this.db.sqlite
      .prepare(
        `${ARTIFACT_JOINED_SELECT} ${pageWhere} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`,
      )
      .all(...pageParams, opts.limit + 1) as unknown as ArtifactRow[];

    const hasMore = rows.length > opts.limit;
    const pageRows = hasMore ? rows.slice(0, opts.limit) : rows;
    return {
      items: pageRows.map((row) => mapArtifact(row, this.previewSigner)),
      totalCount: countRow.cnt,
      hasMore,
    };
  }

  findByIds(ids: readonly string[]): Map<string, StoredArtifact> {
    const result = new Map<string, StoredArtifact>();
    if (ids.length === 0) return result;
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} WHERE a.id IN (${placeholders})`)
      .all(...unique) as unknown as ArtifactRow[];
    for (const row of rows) {
      result.set(row.id, mapArtifact(row, this.previewSigner));
    }
    return result;
  }

  countByWorkspace(workspaceId: string): number {
    const row = this.db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM artifacts WHERE workspace_id = ?')
      .get(workspaceId) as { cnt: number };
    return row.cnt;
  }

  findById(id: string): StoredArtifact | null {
    const row = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} WHERE a.id = ?`)
      .get(id) as unknown as ArtifactRow | undefined;
    return row ? mapArtifact(row, this.previewSigner) : null;
  }

  findByWorkspaceAndSource(workspaceId: string, sourcePath: string): StoredArtifact | null {
    const row = this.db.sqlite
      .prepare(`${ARTIFACT_JOINED_SELECT} WHERE a.workspace_id = ? AND a.source_path = ? LIMIT 1`)
      .get(workspaceId, sourcePath) as unknown as ArtifactRow | undefined;
    return row ? mapArtifact(row, this.previewSigner) : null;
  }

  upsert(item: StoredArtifact): StoredArtifact {
    const layout = item.canvasLayout;
    this.db.sqlite
      .prepare(
        `INSERT INTO artifacts (
           id, workspace_id, session_id, turn_id, kind, title, source_path, snapshot_path,
           mime_type, size_bytes, latest_version_id,
           canvas_x, canvas_y, canvas_w, canvas_h, canvas_z, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           turn_id = COALESCE(excluded.turn_id, artifacts.turn_id),
           kind = excluded.kind,
           title = excluded.title,
           snapshot_path = excluded.snapshot_path,
           mime_type = excluded.mime_type,
           size_bytes = excluded.size_bytes,
           latest_version_id = COALESCE(excluded.latest_version_id, artifacts.latest_version_id),
           canvas_x = COALESCE(artifacts.canvas_x, excluded.canvas_x),
           canvas_y = COALESCE(artifacts.canvas_y, excluded.canvas_y),
           canvas_w = COALESCE(artifacts.canvas_w, excluded.canvas_w),
           canvas_h = COALESCE(artifacts.canvas_h, excluded.canvas_h),
           canvas_z = COALESCE(artifacts.canvas_z, excluded.canvas_z),
           updated_at = excluded.updated_at`,
      )
      .run(
        item.id,
        item.workspaceId,
        item.sessionId,
        item.turnId ?? null,
        item.kind,
        item.title,
        item.sourcePath ?? null,
        item.snapshotPath,
        item.mimeType,
        item.sizeBytes,
        item.latestVersionId ?? null,
        layout?.x ?? null,
        layout?.y ?? null,
        layout?.width ?? null,
        layout?.height ?? null,
        layout?.zIndex ?? null,
        item.createdAt,
        item.updatedAt,
      );
    return item;
  }

  updateCanvasLayouts(
    workspaceId: string,
    updates: readonly ArtifactCanvasLayoutUpdateItem[],
  ): StoredArtifact[] {
    if (updates.length === 0) return [];
    return this.db.runInTransaction(() => {
      const updateStmt = this.db.sqlite.prepare(
        `UPDATE artifacts
         SET canvas_x = ?, canvas_y = ?, canvas_w = ?, canvas_h = ?, canvas_z = ?
         WHERE id = ? AND workspace_id = ?`,
      );
      const selectStmt = this.db.sqlite.prepare(
        `${ARTIFACT_JOINED_SELECT} WHERE a.workspace_id = ? AND a.id = ?`,
      );
      const updatedIds = new Set<string>();
      for (const item of updates) {
        const res = updateStmt.run(
          item.layout.x,
          item.layout.y,
          item.layout.width,
          item.layout.height,
          item.layout.zIndex,
          item.artifactId,
          workspaceId,
        );
        if (Number(res.changes) > 0) {
          updatedIds.add(item.artifactId);
        }
      }
      const results: StoredArtifact[] = [];
      for (const id of updatedIds) {
        const row = selectStmt.get(workspaceId, id) as unknown as ArtifactRow | undefined;
        if (row) results.push(mapArtifact(row, this.previewSigner));
      }
      return results;
    });
  }

  findVersionById(artifactId: string, versionId: string): StoredArtifactVersion | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT ${VERSION_SELECT_COLS}
         FROM artifact_versions av
         JOIN artifacts a ON a.id = av.artifact_id
         WHERE av.artifact_id = ? AND av.id = ?`,
      )
      .get(artifactId, versionId) as unknown as ArtifactVersionRow | undefined;
    return row ? mapArtifactVersion(row, this.previewSigner) : null;
  }

  findLatestVersion(artifactId: string): StoredArtifactVersion | null {
    const pinnedRow = this.db.sqlite
      .prepare(
        `SELECT ${VERSION_SELECT_COLS}
         FROM artifacts a
         JOIN artifact_versions av ON av.id = a.latest_version_id
         WHERE a.id = ?`,
      )
      .get(artifactId) as unknown as ArtifactVersionRow | undefined;
    if (pinnedRow) {
      return mapArtifactVersion(pinnedRow, this.previewSigner);
    }

    const fallbackRow = this.db.sqlite
      .prepare(
        `SELECT ${VERSION_SELECT_COLS}
         FROM artifact_versions av
         JOIN artifacts a ON a.id = av.artifact_id
         WHERE av.artifact_id = ?
         ORDER BY av.version_num DESC
         LIMIT 1`,
      )
      .get(artifactId) as unknown as ArtifactVersionRow | undefined;
    return fallbackRow ? mapArtifactVersion(fallbackRow, this.previewSigner) : null;
  }

  nextVersionNum(artifactId: string): number {
    const row = this.db.sqlite
      .prepare('SELECT COALESCE(MAX(version_num), 0) + 1 AS nextNum FROM artifact_versions WHERE artifact_id = ?')
      .get(artifactId) as { nextNum: number };
    return row.nextNum;
  }

  updateVersionSourceMtime(versionId: string, sourceMtimeMs: number): void {
    this.db.sqlite
      .prepare('UPDATE artifact_versions SET source_mtime_ms = ? WHERE id = ?')
      .run(sourceMtimeMs, versionId);
  }

  turnBelongsToWorkspace(turnId: string, workspaceId: string): boolean {
    const row = this.db.sqlite
      .prepare(
        `SELECT 1 AS found
         FROM turns t
         JOIN sessions s ON s.id = t.session_id
         WHERE t.id = ? AND s.workspace_id = ?
         LIMIT 1`,
      )
      .get(turnId, workspaceId) as { found: number } | undefined;
    return row !== undefined;
  }

  findTurnBinding(turnId: string, artifactId: string): TurnArtifactBinding | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT tav.turn_id, ${VERSION_SELECT_COLS}
         FROM turn_artifact_versions tav
         JOIN artifact_versions av ON av.id = tav.version_id
         JOIN artifacts a ON a.id = tav.artifact_id
         WHERE tav.turn_id = ? AND tav.artifact_id = ?`,
      )
      .get(turnId, artifactId) as unknown as TurnBindingJoinedRow | undefined;
    if (!row) return null;
    return {
      turnId: row.turn_id,
      artifactId: row.artifact_id,
      version: toArtifactVersionMeta(mapArtifactVersion(row, this.previewSigner)),
    };
  }

  listTurnBindingsByWorkspace(workspaceId: string): TurnArtifactBinding[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT tav.turn_id, ${VERSION_SELECT_COLS}
         FROM turn_artifact_versions tav
         JOIN artifact_versions av ON av.id = tav.version_id
         JOIN artifacts a ON a.id = tav.artifact_id
         WHERE tav.workspace_id = ?
         ORDER BY tav.created_at ASC`,
      )
      .all(workspaceId) as unknown as TurnBindingJoinedRow[];
    return rows.map((row) => ({
      turnId: row.turn_id,
      artifactId: row.artifact_id,
      version: toArtifactVersionMeta(mapArtifactVersion(row, this.previewSigner)),
    }));
  }

  upsertTurnBinding(params: {
    readonly turnId: string;
    readonly artifactId: string;
    readonly versionId: string;
    readonly workspaceId: string;
    readonly createdAt: number;
  }): { changed: boolean } {
    const existing = this.db.sqlite
      .prepare('SELECT version_id FROM turn_artifact_versions WHERE turn_id = ? AND artifact_id = ?')
      .get(params.turnId, params.artifactId) as { version_id: string } | undefined;
    if (existing?.version_id === params.versionId) {
      return { changed: false };
    }
    this.db.sqlite
      .prepare(
        `INSERT INTO turn_artifact_versions (turn_id, artifact_id, version_id, workspace_id, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(turn_id, artifact_id) DO UPDATE SET
           version_id = excluded.version_id,
           created_at = excluded.created_at`,
      )
      .run(params.turnId, params.artifactId, params.versionId, params.workspaceId, params.createdAt);
    return { changed: true };
  }

  commitNewVersion(params: {
    readonly artifact: StoredArtifact;
    readonly version: StoredArtifactVersion;
    readonly turnId?: string;
  }): { artifact: StoredArtifact; turnBinding?: TurnArtifactBinding } {
    return this.db.runInTransaction(() => {
      this.upsert(params.artifact);
      this.db.sqlite
        .prepare(
          `INSERT INTO artifact_versions (
             id, artifact_id, workspace_id, version_num, snapshot_path,
             mime_type, size_bytes, source_mtime_ms, bundle_root, bundle_entry_rel,
             bundle_deps_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.version.id,
          params.version.artifactId,
          params.version.workspaceId,
          params.version.versionNum,
          params.version.snapshotPath,
          params.version.mimeType,
          params.version.sizeBytes,
          params.version.sourceMtimeMs ?? null,
          params.version.bundleRoot ?? null,
          params.version.bundleEntryRel ?? null,
          params.version.bundleDeps && params.version.bundleDeps.length > 0
            ? JSON.stringify(params.version.bundleDeps)
            : null,
          params.version.createdAt,
        );

      const previewUrl = buildPreviewUrlIfHtml(
        this.previewSigner,
        params.artifact.kind,
        params.artifact.id,
        params.version.id,
        params.artifact.sourcePath,
        params.version.snapshotPath,
        params.version.bundleEntryRel,
      );
      const savedArtifact: StoredArtifact = previewUrl
        ? { ...params.artifact, previewUrl }
        : params.artifact;
      const savedVersion: StoredArtifactVersion = previewUrl
        ? { ...params.version, previewUrl }
        : params.version;

      let turnBinding: TurnArtifactBinding | undefined;
      if (params.turnId) {
        this.upsertTurnBinding({
          turnId: params.turnId,
          artifactId: savedArtifact.id,
          versionId: savedVersion.id,
          workspaceId: savedArtifact.workspaceId,
          createdAt: savedVersion.createdAt,
        });
        turnBinding = {
          turnId: params.turnId,
          artifactId: savedArtifact.id,
          version: toArtifactVersionMeta(savedVersion),
        };
      }

      return { artifact: savedArtifact, ...(turnBinding ? { turnBinding } : {}) };
    });
  }
}
