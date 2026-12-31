import type { DatabaseSync } from 'node:sqlite';

const REQUIRED_TURN_ITEM_TYPES = [
  "'user_input'",
  "'task_ref'",
  "'workflow_run_ref'",
  "'session_ref'",
] as const;

/**
 * Rebuilds `turn_items` when an older database CHECK constraint lacks newer
 * turn item types (preserving all existing rows and indexes).
 */
export function ensureTurnItemsMigrations(
  sqlite: DatabaseSync,
  runInTransaction: <T>(fn: () => T) => T,
): void {
  const turnItemsDdl = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'turn_items'")
    .get() as { sql?: string } | undefined;
  if (!turnItemsDdl?.sql) return;
  if (REQUIRED_TURN_ITEM_TYPES.every((t) => turnItemsDdl.sql!.includes(t))) return;

  sqlite.exec('PRAGMA foreign_keys = OFF;');
  try {
    runInTransaction(() => {
      sqlite.exec(`
        CREATE TABLE turn_items_new (
          id                TEXT PRIMARY KEY,
          turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
          seq               INTEGER NOT NULL,
          type              TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input', 'task_ref', 'workflow_run_ref', 'session_ref')),
          payload_json      TEXT NOT NULL,
          created_at        INTEGER NOT NULL,
          updated_at        INTEGER NOT NULL,
          UNIQUE (turn_id, seq)
        );
        INSERT INTO turn_items_new (id, turn_id, seq, type, payload_json, created_at, updated_at)
          SELECT id, turn_id, seq, type, payload_json, created_at, updated_at FROM turn_items;
        DROP TABLE turn_items;
        ALTER TABLE turn_items_new RENAME TO turn_items;
        CREATE INDEX IF NOT EXISTS idx_turn_items_turn_seq ON turn_items(turn_id, seq ASC);
      `);
    });
  } finally {
    sqlite.exec('PRAGMA foreign_keys = ON;');
  }
}
