import type { DatabaseSync } from 'node:sqlite';

function ensureColumn(
  sqlite: DatabaseSync,
  table: string,
  column: string,
  definition: string,
): void {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function ensureShareMigrations(sqlite: DatabaseSync): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS shares (
      id                  TEXT PRIMARY KEY,
      workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title               TEXT NOT NULL,
      token               TEXT NOT NULL UNIQUE,
      token_hash          TEXT NOT NULL UNIQUE,
      target_kind         TEXT NOT NULL CHECK (target_kind IN ('artifact_html', 'local_server')),
      artifact_id         TEXT REFERENCES artifacts(id) ON DELETE CASCADE,
      version_mode        TEXT CHECK (version_mode IN ('follow_latest', 'pinned')),
      pinned_version_id   TEXT REFERENCES artifact_versions(id) ON DELETE SET NULL,
      local_port          INTEGER,
      local_initial_path  TEXT,
      forward_hmr_ws      INTEGER NOT NULL DEFAULT 0,
      status              TEXT NOT NULL CHECK (status IN ('active', 'paused', 'revoked')),
      allow_comments      INTEGER NOT NULL DEFAULT 1,
      passcode_hash       TEXT,
      passcode_plain      TEXT,
      expires_at          INTEGER,
      created_at          INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS share_comments (
      id                  TEXT PRIMARY KEY,
      share_id            TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
      workspace_id        TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      author_name         TEXT NOT NULL,
      author_color        TEXT,
      author_key_hash     TEXT NOT NULL,
      text                TEXT NOT NULL,
      status              TEXT NOT NULL CHECK (status IN ('open', 'discussed', 'resolved')),
      unread              INTEGER NOT NULL DEFAULT 1,
      route_path          TEXT NOT NULL DEFAULT '/',
      page_title          TEXT NOT NULL DEFAULT '',
      artifact_version_id TEXT,
      anchor_json         TEXT NOT NULL,
      action_trail_json   TEXT NOT NULL DEFAULT '[]',
      snapshot_path       TEXT,
      snapshot_width      INTEGER,
      snapshot_height     INTEGER,
      discussed_turn_id   TEXT REFERENCES turns(id) ON DELETE SET NULL,
      created_at          INTEGER NOT NULL,
      updated_at          INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_shares_workspace_updated
      ON shares(workspace_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_shares_artifact
      ON shares(artifact_id) WHERE artifact_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_shares_active_token_hash
      ON shares(token_hash) WHERE status = 'active';
    CREATE INDEX IF NOT EXISTS idx_share_comments_share_created
      ON share_comments(share_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_share_comments_ws_unread
      ON share_comments(workspace_id, share_id) WHERE unread = 1;
    CREATE INDEX IF NOT EXISTS idx_share_comments_share_status
      ON share_comments(share_id, status);
  `);

  ensureColumn(sqlite, 'shares', 'passcode_plain', 'TEXT');
  ensureColumn(sqlite, 'share_comments', 'author_color', 'TEXT');
}
