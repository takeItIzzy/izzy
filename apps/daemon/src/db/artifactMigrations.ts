import type { DatabaseSync } from 'node:sqlite';

/**
 * Adds nullable bundle snapshot columns to `artifact_versions` on existing databases.
 */
export function ensureArtifactBundleMigrations(sqlite: DatabaseSync): void {
  const cols = sqlite.prepare('PRAGMA table_info(artifact_versions)').all() as Array<{
    name?: string;
  }>;
  if (cols.length === 0) return;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('bundle_root')) {
    sqlite.exec('ALTER TABLE artifact_versions ADD COLUMN bundle_root TEXT;');
  }
  if (!colNames.has('bundle_entry_rel')) {
    sqlite.exec('ALTER TABLE artifact_versions ADD COLUMN bundle_entry_rel TEXT;');
  }
  if (!colNames.has('bundle_deps_json')) {
    sqlite.exec('ALTER TABLE artifact_versions ADD COLUMN bundle_deps_json TEXT;');
  }
  const hasArtifacts = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'artifacts'")
    .get();
  if (hasArtifacts) {
    sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_artifacts_session_updated ON artifacts(session_id, updated_at DESC);',
    );
  }
}
