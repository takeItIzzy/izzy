import type { DatabaseSync } from 'node:sqlite';

/**
 * Idempotently creates `butler_watches` and its recency index on existing databases.
 */
export function ensureButlerWatchMigrations(sqlite: DatabaseSync): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS butler_watches (
      target_kind        TEXT NOT NULL CHECK (target_kind IN ('session', 'workflow_run')),
      target_id          TEXT NOT NULL,
      workspace_id       TEXT NOT NULL,
      title              TEXT NOT NULL,
      mode               TEXT NOT NULL DEFAULT 'notify' CHECK (mode IN ('notify', 'delegate')),
      guidance           TEXT,
      turn_id            TEXT,
      skip_turn_id       TEXT,
      last_notified_key  TEXT,
      created_at         INTEGER NOT NULL,
      updated_at         INTEGER NOT NULL,
      PRIMARY KEY (target_kind, target_id)
    );

    CREATE INDEX IF NOT EXISTS idx_butler_watches_updated
      ON butler_watches(updated_at DESC);
  `);
}
