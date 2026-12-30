import type { ArtifactKind, ArtifactMeta, ArtifactVersionMeta } from '@izzy/shared';
import {
  defaultHtmlEntryName,
  type ArtifactPreviewSigner,
} from '../../artifacts/artifactPreviewSigner';

export interface BundleDependencyRecord {
  readonly realPath: string;
  readonly bundleRel: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

export interface StoredArtifact extends ArtifactMeta {
  readonly snapshotPath: string;
}

export interface StoredArtifactVersion extends ArtifactVersionMeta {
  readonly workspaceId: string;
  readonly snapshotPath: string;
  readonly sourceMtimeMs?: number;
  readonly bundleRoot?: string;
  readonly bundleEntryRel?: string;
  readonly bundleDeps?: readonly BundleDependencyRecord[];
}

export interface ArtifactRow {
  id: string;
  workspace_id: string;
  session_id: string;
  turn_id: string | null;
  kind: ArtifactKind;
  title: string;
  source_path: string | null;
  snapshot_path: string;
  mime_type: string;
  size_bytes: number;
  latest_version_id: string | null;
  latest_bundle_entry_rel: string | null;
  canvas_x: number | null;
  canvas_y: number | null;
  canvas_w: number | null;
  canvas_h: number | null;
  canvas_z: number | null;
  created_at: number;
  updated_at: number;
}

export interface ArtifactVersionRow {
  id: string;
  artifact_id: string;
  workspace_id: string;
  version_num: number;
  snapshot_path: string;
  mime_type: string;
  size_bytes: number;
  source_mtime_ms: number | null;
  bundle_root: string | null;
  bundle_entry_rel: string | null;
  bundle_deps_json: string | null;
  created_at: number;
  kind: ArtifactKind;
  source_path: string | null;
}

export interface TurnBindingJoinedRow extends ArtifactVersionRow {
  turn_id: string;
}

export function buildVersionRawUrl(artifactId: string, versionId: string): string {
  return `/api/artifacts/${artifactId}/versions/${versionId}/raw`;
}

export function buildVersionContentUrl(artifactId: string, versionId: string): string {
  return `/api/artifacts/${artifactId}/versions/${versionId}/content`;
}

function isTextKind(kind: ArtifactKind): boolean {
  return kind === 'markdown' || kind === 'html';
}

export function buildPreviewUrlIfHtml(
  previewSigner: ArtifactPreviewSigner | undefined,
  kind: ArtifactKind,
  artifactId: string,
  versionId: string | undefined,
  sourcePath?: string,
  snapshotPath?: string,
  bundleEntryRel?: string,
): string | undefined {
  if (kind !== 'html' || !previewSigner || !versionId) return undefined;
  return previewSigner.buildPreviewUrl(
    artifactId,
    versionId,
    bundleEntryRel || defaultHtmlEntryName(sourcePath, snapshotPath),
  );
}

function parseBundleDeps(raw: string | null): BundleDependencyRecord[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    return parsed as BundleDependencyRecord[];
  } catch {
    return undefined;
  }
}

export function mapArtifactRow(
  row: ArtifactRow,
  previewSigner?: ArtifactPreviewSigner,
): StoredArtifact {
  const isText = isTextKind(row.kind);
  const latestVersionId = row.latest_version_id ?? undefined;
  const previewUrl = buildPreviewUrlIfHtml(
    previewSigner,
    row.kind,
    row.id,
    latestVersionId,
    row.source_path ?? undefined,
    row.snapshot_path,
    row.latest_bundle_entry_rel ?? undefined,
  );
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    sessionId: row.session_id,
    turnId: row.turn_id ?? undefined,
    kind: row.kind,
    title: row.title,
    sourcePath: row.source_path ?? undefined,
    snapshotPath: row.snapshot_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    rawUrl: latestVersionId
      ? buildVersionRawUrl(row.id, latestVersionId)
      : `/api/artifacts/${row.id}/raw`,
    contentUrl: isText
      ? latestVersionId
        ? buildVersionContentUrl(row.id, latestVersionId)
        : `/api/artifacts/${row.id}/content`
      : undefined,
    ...(previewUrl ? { previewUrl } : {}),
    latestVersionId,
    ...(row.canvas_x !== null &&
    row.canvas_y !== null &&
    row.canvas_w !== null &&
    row.canvas_h !== null
      ? {
          canvasLayout: {
            x: row.canvas_x,
            y: row.canvas_y,
            width: row.canvas_w,
            height: row.canvas_h,
            zIndex: row.canvas_z ?? 0,
          },
        }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapArtifactVersionRow(
  row: ArtifactVersionRow,
  previewSigner?: ArtifactPreviewSigner,
): StoredArtifactVersion {
  const previewUrl = buildPreviewUrlIfHtml(
    previewSigner,
    row.kind,
    row.artifact_id,
    row.id,
    row.source_path ?? undefined,
    row.snapshot_path,
    row.bundle_entry_rel ?? undefined,
  );
  const bundleDeps = parseBundleDeps(row.bundle_deps_json);
  return {
    id: row.id,
    artifactId: row.artifact_id,
    workspaceId: row.workspace_id,
    versionNum: row.version_num,
    snapshotPath: row.snapshot_path,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    rawUrl: buildVersionRawUrl(row.artifact_id, row.id),
    contentUrl: isTextKind(row.kind) ? buildVersionContentUrl(row.artifact_id, row.id) : undefined,
    ...(previewUrl ? { previewUrl } : {}),
    sourceMtimeMs: row.source_mtime_ms ?? undefined,
    ...(row.bundle_root ? { bundleRoot: row.bundle_root } : {}),
    ...(row.bundle_entry_rel ? { bundleEntryRel: row.bundle_entry_rel } : {}),
    ...(bundleDeps ? { bundleDeps } : {}),
    createdAt: row.created_at,
  };
}

export function toArtifactMeta(artifact: StoredArtifact): ArtifactMeta {
  const { snapshotPath: _ignored, ...meta } = artifact;
  return meta;
}

export function toArtifactVersionMeta(version: StoredArtifactVersion): ArtifactVersionMeta {
  const {
    snapshotPath: _s,
    workspaceId: _w,
    sourceMtimeMs: _m,
    bundleRoot: _br,
    bundleEntryRel: _be,
    bundleDeps: _bd,
    ...meta
  } = version;
  return meta;
}
