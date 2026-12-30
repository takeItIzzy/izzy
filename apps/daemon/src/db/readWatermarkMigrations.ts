import type { DatabaseSync } from 'node:sqlite';

/**
 * Adds monotonic read-watermark columns for primary sessions and Butler
 * on existing databases and marks pre-upgrade history as already read.
 */
export function ensureReadWatermarkMigrations(sqlite: DatabaseSync): void {
  const sesCols = sqlite.prepare('PRAGMA table_info(sessions)').all() as Array<{ name?: string }>;
  const sesColNames = new Set(sesCols.map((c) => c.name));
  if (!sesColNames.has('last_completed_turn_seq')) {
    sqlite.exec('ALTER TABLE sessions ADD COLUMN last_completed_turn_seq INTEGER NOT NULL DEFAULT 0;');
    sqlite.exec(`
      UPDATE sessions
      SET last_completed_turn_seq = COALESCE(
        (SELECT MAX(seq) FROM turns WHERE turns.session_id = sessions.id AND turns.status = 'completed'),
        0
      )
      WHERE kind = 'primary';
    `);
  }
  if (!sesColNames.has('last_read_turn_seq')) {
    sqlite.exec('ALTER TABLE sessions ADD COLUMN last_read_turn_seq INTEGER NOT NULL DEFAULT 0;');
    sqlite.exec('UPDATE sessions SET last_read_turn_seq = last_completed_turn_seq;');
  }

  const butlerCols = sqlite.prepare('PRAGMA table_info(butler_config)').all() as Array<{
    name?: string;
  }>;
  const butlerColNames = new Set(butlerCols.map((c) => c.name));
  if (butlerColNames.size === 0) return;

  if (!butlerColNames.has('latest_notifiable_seq')) {
    sqlite.exec(
      'ALTER TABLE butler_config ADD COLUMN latest_notifiable_seq INTEGER NOT NULL DEFAULT 0;',
    );
    sqlite.exec(`
      UPDATE butler_config
      SET latest_notifiable_seq = COALESCE(
        (SELECT MAX(seq) FROM butler_entries WHERE role = 'assistant' AND status IN ('completed', 'failed')),
        0
      );
    `);
  }
  if (!butlerColNames.has('last_read_entry_seq')) {
    sqlite.exec(
      'ALTER TABLE butler_config ADD COLUMN last_read_entry_seq INTEGER NOT NULL DEFAULT 0;',
    );
    sqlite.exec('UPDATE butler_config SET last_read_entry_seq = latest_notifiable_seq;');
  }
}
