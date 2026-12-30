import type { DatabaseSync } from 'node:sqlite';

/**
 * Adds nullable dispatch_model_json column to butler_config on existing databases.
 */
export function ensureButlerConfigMigrations(sqlite: DatabaseSync): void {
  const cols = sqlite.prepare('PRAGMA table_info(butler_config)').all() as Array<{ name?: string }>;
  if (cols.length === 0) return;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('dispatch_model_json')) {
    sqlite.exec('ALTER TABLE butler_config ADD COLUMN dispatch_model_json TEXT;');
  }
}
