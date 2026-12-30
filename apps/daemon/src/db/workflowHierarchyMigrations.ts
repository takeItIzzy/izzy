import type { DatabaseSync } from 'node:sqlite';

/**
 * Adds nested workflow hierarchy columns/indexes and structured turn origin
 * storage on existing databases.
 */
export function ensureWorkflowHierarchyMigrations(sqlite: DatabaseSync): void {
  const turnCols = sqlite.prepare('PRAGMA table_info(turns)').all() as Array<{ name?: string }>;
  const turnColNames = new Set(turnCols.map((c) => c.name));
  if (!turnColNames.has('origin_json')) {
    sqlite.exec('ALTER TABLE turns ADD COLUMN origin_json TEXT;');
  }

  const wfrCols = sqlite.prepare('PRAGMA table_info(workflow_runs)').all() as Array<{
    name?: string;
  }>;
  const wfrColNames = new Set(wfrCols.map((c) => c.name));
  if (!wfrColNames.has('parent_run_id')) {
    sqlite.exec(
      'ALTER TABLE workflow_runs ADD COLUMN parent_run_id TEXT REFERENCES workflow_runs(id) ON DELETE CASCADE;',
    );
  }
  if (!wfrColNames.has('parent_node_id')) {
    sqlite.exec('ALTER TABLE workflow_runs ADD COLUMN parent_node_id TEXT;');
  }
  if (!wfrColNames.has('parent_session_id')) {
    sqlite.exec(
      'ALTER TABLE workflow_runs ADD COLUMN parent_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;',
    );
  }
  if (!wfrColNames.has('depth')) {
    sqlite.exec('ALTER TABLE workflow_runs ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;');
  }
  if (!wfrColNames.has('round_in_parent')) {
    sqlite.exec('ALTER TABLE workflow_runs ADD COLUMN round_in_parent INTEGER;');
  }
  if (!wfrColNames.has('completed_exit_id')) {
    sqlite.exec('ALTER TABLE workflow_runs ADD COLUMN completed_exit_id TEXT;');
  }
  if (!wfrColNames.has('recent_transitions_json')) {
    sqlite.exec("ALTER TABLE workflow_runs ADD COLUMN recent_transitions_json TEXT NOT NULL DEFAULT '[]';");
  }

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_parent
      ON workflow_runs(parent_run_id, updated_at DESC) WHERE parent_run_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_parent_session
      ON workflow_runs(parent_session_id, updated_at DESC) WHERE parent_session_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_workflow_runs_ws_root
      ON workflow_runs(workspace_id, updated_at DESC) WHERE parent_run_id IS NULL;
  `);
}
