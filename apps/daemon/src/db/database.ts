import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureArtifactBundleMigrations } from './artifactMigrations';
import { ensureButlerConfigMigrations } from './butlerConfigMigrations';
import { ensureReadWatermarkMigrations } from './readWatermarkMigrations';
import { ensureShareMigrations } from './shareMigrations';
import { ensureWorkflowHierarchyMigrations } from './workflowHierarchyMigrations';
import { newShortId } from './repos/id';

function resolveSchemaSql(): string {
  const candidates = [
    path.join(import.meta.dirname, 'schema.sql'),
    path.join(import.meta.dirname, '..', 'db', 'schema.sql'),
    path.join(process.cwd(), 'apps/daemon/src/db/schema.sql'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  throw new Error(`Unable to locate daemon schema.sql (checked: ${candidates.join(', ')})`);
}

export class DaemonDatabase {
  readonly sqlite: DatabaseSync;
  private inTransaction = false;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.sqlite = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.sqlite.exec('PRAGMA journal_mode = WAL;');
    }
    this.sqlite.exec('PRAGMA synchronous = NORMAL;');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.sqlite.exec('PRAGMA busy_timeout = 5000;');
    this.sqlite.exec(resolveSchemaSql());
    this.ensureMigrations();
    this.recoverStaleRuns();
  }

  runInTransaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    this.sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.sqlite.exec('COMMIT;');
      return result;
    } catch (err) {
      this.sqlite.exec('ROLLBACK;');
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  private ensureMigrations(): void {
    const turnCols = this.sqlite.prepare('PRAGMA table_info(turns)').all() as Array<{ name?: string }>;
    const colNames = new Set(turnCols.map((c) => c.name));
    if (!colNames.has('user_messages_json')) this.sqlite.exec('ALTER TABLE turns ADD COLUMN user_messages_json TEXT;');
    if (!colNames.has('annotations_json')) this.sqlite.exec('ALTER TABLE turns ADD COLUMN annotations_json TEXT;');
    if (!colNames.has('web_annotations_json')) this.sqlite.exec('ALTER TABLE turns ADD COLUMN web_annotations_json TEXT;');
    if (!colNames.has('quotes_json')) this.sqlite.exec('ALTER TABLE turns ADD COLUMN quotes_json TEXT;');
    if (!colNames.has('origin_session_id')) this.sqlite.exec('ALTER TABLE turns ADD COLUMN origin_session_id TEXT;');

    const turnItemsDdl = this.sqlite
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'turn_items'")
      .get() as { sql?: string } | undefined;
    if (
      turnItemsDdl?.sql &&
      (!turnItemsDdl.sql.includes("'user_input'") ||
        !turnItemsDdl.sql.includes("'task_ref'") ||
        !turnItemsDdl.sql.includes("'workflow_run_ref'"))
    ) {
      this.sqlite.exec('PRAGMA foreign_keys = OFF;');
      try {
        this.runInTransaction(() => {
          this.sqlite.exec(`
            CREATE TABLE turn_items_new (
              id                TEXT PRIMARY KEY,
              turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
              seq               INTEGER NOT NULL,
              type              TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input', 'task_ref', 'workflow_run_ref')),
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
        this.sqlite.exec('PRAGMA foreign_keys = ON;');
      }
    }

    this.sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_artifacts_workspace_source ON artifacts(workspace_id, source_path) WHERE source_path IS NOT NULL;',
    );

    const artCols = this.sqlite.prepare('PRAGMA table_info(artifacts)').all() as Array<{
      name?: string;
    }>;
    const artColNames = new Set(artCols.map((c) => c.name));
    if (!artColNames.has('latest_version_id')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN latest_version_id TEXT;');
    }
    if (!artColNames.has('canvas_x')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN canvas_x REAL;');
    }
    if (!artColNames.has('canvas_y')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN canvas_y REAL;');
    }
    if (!artColNames.has('canvas_w')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN canvas_w REAL;');
    }
    if (!artColNames.has('canvas_h')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN canvas_h REAL;');
    }
    if (!artColNames.has('canvas_z')) {
      this.sqlite.exec('ALTER TABLE artifacts ADD COLUMN canvas_z INTEGER;');
    }

    this.sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_artifact_versions_artifact ON artifact_versions(artifact_id, version_num DESC);',
    );
    this.sqlite.exec(
      'CREATE INDEX IF NOT EXISTS idx_turn_artifact_versions_workspace ON turn_artifact_versions(workspace_id, turn_id);',
    );

    const unversionedArtifacts = this.sqlite
      .prepare(
        `SELECT id, workspace_id, turn_id, snapshot_path, mime_type, size_bytes, created_at, updated_at
         FROM artifacts
         WHERE latest_version_id IS NULL`,
      )
      .all() as Array<{
      id: string;
      workspace_id: string;
      turn_id: string | null;
      snapshot_path: string;
      mime_type: string;
      size_bytes: number;
      created_at: number;
      updated_at: number;
    }>;
    if (unversionedArtifacts.length > 0) {
      this.runInTransaction(() => {
        const findLatestVerStmt = this.sqlite.prepare(
          'SELECT id FROM artifact_versions WHERE artifact_id = ? ORDER BY version_num DESC LIMIT 1',
        );
        const insertVerStmt = this.sqlite.prepare(
          `INSERT INTO artifact_versions (
             id, artifact_id, workspace_id, version_num, snapshot_path,
             mime_type, size_bytes, source_mtime_ms, created_at
           ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        );
        const updateArtLatestStmt = this.sqlite.prepare(
          'UPDATE artifacts SET latest_version_id = ? WHERE id = ?',
        );
        const insertBindingStmt = this.sqlite.prepare(
          `INSERT OR IGNORE INTO turn_artifact_versions (
             turn_id, artifact_id, version_id, workspace_id, created_at
           ) VALUES (?, ?, ?, ?, ?)`,
        );

        for (const row of unversionedArtifacts) {
          const existingVer = findLatestVerStmt.get(row.id) as { id: string } | undefined;
          let versionId: string;
          if (existingVer) {
            versionId = existingVer.id;
          } else {
            versionId = newShortId('av');
            insertVerStmt.run(
              versionId,
              row.id,
              row.workspace_id,
              row.snapshot_path,
              row.mime_type,
              row.size_bytes,
              row.updated_at,
              row.created_at,
            );
          }
          updateArtLatestStmt.run(versionId, row.id);
          if (row.turn_id) {
            insertBindingStmt.run(row.turn_id, row.id, versionId, row.workspace_id, row.created_at);
          }
        }
      });
    }

    const wsCols = this.sqlite.prepare('PRAGMA table_info(workspaces)').all() as Array<{
      name?: string;
    }>;
    const wsColNames = new Set(wsCols.map((c) => c.name));
    if (!wsColNames.has('active_session_id')) {
      this.sqlite.exec('ALTER TABLE workspaces ADD COLUMN active_session_id TEXT;');
      this.sqlite.exec(
        'UPDATE workspaces SET active_session_id = primary_session_id WHERE active_session_id IS NULL;',
      );
    }

    const sesCols = this.sqlite.prepare('PRAGMA table_info(sessions)').all() as Array<{
      name?: string;
    }>;
    const sesColNames = new Set(sesCols.map((c) => c.name));
    if (!sesColNames.has('opened_at')) {
      this.sqlite.exec('ALTER TABLE sessions ADD COLUMN opened_at INTEGER NOT NULL DEFAULT 0;');
      this.sqlite.exec('UPDATE sessions SET opened_at = created_at WHERE opened_at = 0;');
    }
    if (!sesColNames.has('closed_at')) {
      this.sqlite.exec('ALTER TABLE sessions ADD COLUMN closed_at INTEGER;');
    }

    this.sqlite.exec(`
      UPDATE sessions
      SET parent_session_id = (
        SELECT primary_session_id FROM workspaces WHERE workspaces.id = sessions.workspace_id
      )
      WHERE kind = 'side' AND parent_session_id IS NULL;

      CREATE INDEX IF NOT EXISTS idx_sessions_ws_open
        ON sessions(workspace_id, opened_at ASC, created_at ASC)
        WHERE kind = 'primary' AND closed_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_sessions_ws_closed
        ON sessions(workspace_id, closed_at DESC)
        WHERE kind = 'primary' AND closed_at IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sessions_parent_kind_upd
        ON sessions(parent_session_id, kind, updated_at DESC)
        WHERE parent_session_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_sessions_ws_turns
        ON sessions(workspace_id, turn_count)
        WHERE turn_count > 0;
      CREATE INDEX IF NOT EXISTS idx_turns_created_at
        ON turns(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_templates_updated
        ON workflow_templates(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_workspace_upd
        ON workflow_runs(workspace_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_runs_active_status
        ON workflow_runs(status) WHERE status IN ('running', 'waiting_input');
      CREATE INDEX IF NOT EXISTS idx_sessions_workflow_node_run
        ON sessions(workflow_node_run_id) WHERE workflow_node_run_id IS NOT NULL;

      CREATE TABLE IF NOT EXISTS paired_devices (
        id           TEXT PRIMARY KEY,
        label        TEXT NOT NULL,
        token_hash   TEXT NOT NULL UNIQUE,
        user_agent   TEXT NOT NULL DEFAULT '',
        created_at   INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        revoked_at   INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_paired_devices_active_hash
        ON paired_devices(token_hash) WHERE revoked_at IS NULL;
      CREATE INDEX IF NOT EXISTS idx_paired_devices_active_seen
        ON paired_devices(last_seen_at DESC) WHERE revoked_at IS NULL;

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id           TEXT PRIMARY KEY,
        device_id    TEXT NOT NULL REFERENCES paired_devices(id) ON DELETE CASCADE,
        endpoint     TEXT NOT NULL UNIQUE,
        p256dh       TEXT NOT NULL,
        auth         TEXT NOT NULL,
        enabled      INTEGER NOT NULL DEFAULT 1,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_device
        ON push_subscriptions(device_id) WHERE enabled = 1;

      CREATE TABLE IF NOT EXISTS butler_config (
        id                     TEXT PRIMARY KEY CHECK (id = 'default'),
        provider               TEXT NOT NULL CHECK (provider IN ('codex', 'antigravity')),
        model_id               TEXT NOT NULL,
        thinking_level         TEXT NOT NULL,
        dispatch_model_json    TEXT,
        rolling_summary        TEXT NOT NULL DEFAULT '',
        summarized_through_seq INTEGER NOT NULL DEFAULT 0,
        latest_notifiable_seq  INTEGER NOT NULL DEFAULT 0,
        last_read_entry_seq    INTEGER NOT NULL DEFAULT 0,
        updated_at             INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS butler_segments (
        id                  TEXT PRIMARY KEY,
        provider            TEXT NOT NULL CHECK (provider IN ('codex', 'antigravity')),
        provider_session_id TEXT,
        status              TEXT NOT NULL CHECK (status IN ('active', 'archived')),
        turn_count          INTEGER NOT NULL DEFAULT 0,
        estimated_chars     INTEGER NOT NULL DEFAULT 0,
        handoff_from_seq    INTEGER NOT NULL DEFAULT 0,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL,
        archived_at         INTEGER
      );

      CREATE TABLE IF NOT EXISTS butler_entries (
        id               TEXT PRIMARY KEY,
        seq              INTEGER NOT NULL UNIQUE,
        role             TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        segment_id       TEXT REFERENCES butler_segments(id) ON DELETE SET NULL,
        provider         TEXT,
        model_id         TEXT,
        thinking_level   TEXT,
        status           TEXT CHECK (status IN ('running', 'completed', 'interrupted', 'failed')),
        user_text        TEXT,
        bubbles_json     TEXT NOT NULL DEFAULT '[]',
        steps_json       TEXT NOT NULL DEFAULT '[]',
        entity_refs_json TEXT NOT NULL DEFAULT '[]',
        live_status      TEXT,
        error_message    TEXT,
        created_at       INTEGER NOT NULL,
        completed_at     INTEGER
      );

      CREATE TABLE IF NOT EXISTS butler_confirmations (
        id                  TEXT PRIMARY KEY,
        entry_id            TEXT NOT NULL REFERENCES butler_entries(id) ON DELETE CASCADE,
        title               TEXT NOT NULL,
        summary             TEXT NOT NULL,
        confirm_label       TEXT NOT NULL,
        cancel_label        TEXT NOT NULL,
        action_payload_json TEXT NOT NULL,
        status              TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'dismissed', 'failed')),
        resolved_note       TEXT,
        reported_to_seg_id  TEXT,
        created_at          INTEGER NOT NULL,
        resolved_at         INTEGER
      );

      CREATE TABLE IF NOT EXISTS butler_memories (
        id         TEXT PRIMARY KEY,
        content    TEXT NOT NULL,
        source     TEXT NOT NULL CHECK (source IN ('user', 'butler')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_butler_segments_active
        ON butler_segments(updated_at DESC) WHERE status = 'active';
      CREATE INDEX IF NOT EXISTS idx_butler_entries_seq_desc
        ON butler_entries(seq DESC);
      CREATE INDEX IF NOT EXISTS idx_butler_entries_running
        ON butler_entries(status) WHERE status = 'running';
      CREATE INDEX IF NOT EXISTS idx_butler_confirmations_entry
        ON butler_confirmations(entry_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_butler_confirmations_pending
        ON butler_confirmations(created_at DESC) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS idx_butler_memories_created
        ON butler_memories(created_at DESC);
    `);
    ensureArtifactBundleMigrations(this.sqlite);
    ensureReadWatermarkMigrations(this.sqlite);
    ensureButlerConfigMigrations(this.sqlite);
    ensureWorkflowHierarchyMigrations(this.sqlite);
    ensureShareMigrations(this.sqlite);
  }

  private recoverStaleRuns(): void {
    const now = Date.now();
    this.runInTransaction(() => {
      const runningTurns = this.sqlite
        .prepare("SELECT id FROM turns WHERE status = 'running'")
        .all() as Array<{ id: string }>;

      const hasErrStmt = this.sqlite.prepare('SELECT 1 FROM turn_items WHERE id = ? LIMIT 1');
      const maxSeqStmt = this.sqlite.prepare(
        'SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM turn_items WHERE turn_id = ?',
      );
      const insertItemStmt = this.sqlite.prepare(
        `INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, 'error', ?, ?, ?)`,
      );

      for (const turnRow of runningTurns) {
        const interruptItemId = `err_int_${turnRow.id}`;
        if (!hasErrStmt.get(interruptItemId)) {
          const { maxSeq } = maxSeqStmt.get(turnRow.id) as { maxSeq: number };
          const seq = maxSeq + 1;
          const payload = JSON.stringify({
            id: interruptItemId,
            seq,
            type: 'error',
            code: 'INTERRUPTED',
            message: '服务已重启，轮次已中断',
          });
          insertItemStmt.run(interruptItemId, turnRow.id, seq, payload, now, now);
        }
      }

      this.sqlite
        .prepare(
          `UPDATE session_queues
           SET paused = 1, updated_at = ?
           WHERE session_id IN (SELECT id FROM sessions WHERE status = 'running')
             AND batches_json != '[]'`,
        )
        .run(now);
      this.sqlite
        .prepare(
          "UPDATE turns SET status = 'interrupted', completed_at = COALESCE(completed_at, ?) WHERE status = 'running'",
        )
        .run(now);
      this.sqlite
        .prepare("UPDATE sessions SET status = 'idle', updated_at = ? WHERE status = 'running'")
        .run(now);

      const activeRuns = this.sqlite
        .prepare(
          `SELECT id, current_node_id, node_states_json
           FROM workflow_runs
           WHERE status = 'running' OR (status = 'waiting_input' AND pending_question_prompt IS NOT NULL)`,
        )
        .all() as Array<{
        id: string;
        current_node_id: string | null;
        node_states_json: string;
      }>;
      const updateRunStmt = this.sqlite.prepare(
        `UPDATE workflow_runs
         SET status = 'paused',
             pending_question_prompt = NULL,
             node_states_json = ?,
             updated_at = ?
         WHERE id = ?`,
      );
      for (const row of activeRuns) {
        let nextNodeStatesJson = row.node_states_json;
        if (row.current_node_id) {
          try {
            const parsed = JSON.parse(row.node_states_json) as Record<
              string,
              { status?: string; [key: string]: unknown }
            >;
            const currentState = parsed[row.current_node_id];
            if (currentState && currentState.status === 'running') {
              parsed[row.current_node_id] = { ...currentState, status: 'waiting_input' };
              nextNodeStatesJson = JSON.stringify(parsed);
            }
          } catch {
            // Preserve existing JSON if malformed
          }
        }
        updateRunStmt.run(nextNodeStatesJson, now, row.id);
      }

      const runningButlerEntries = this.sqlite
        .prepare("SELECT id, steps_json FROM butler_entries WHERE status = 'running'")
        .all() as Array<{ id: string; steps_json: string }>;
      const updateButlerEntryStmt = this.sqlite.prepare(
        `UPDATE butler_entries
         SET status = 'interrupted',
             live_status = NULL,
             error_message = 'Daemon restarted while running',
             steps_json = ?,
             completed_at = COALESCE(completed_at, ?)
         WHERE id = ?`,
      );
      for (const row of runningButlerEntries) {
        let nextStepsJson = row.steps_json;
        try {
          const parsed = JSON.parse(row.steps_json) as Array<{
            status?: string;
            completedAt?: number;
            [key: string]: unknown;
          }>;
          if (Array.isArray(parsed)) {
            const updated = parsed.map((step) =>
              step && step.status === 'running'
                ? { ...step, status: 'error', completedAt: now }
                : step,
            );
            nextStepsJson = JSON.stringify(updated);
          }
        } catch {
          // Preserve malformed steps JSON as-is
        }
        updateButlerEntryStmt.run(nextStepsJson, now, row.id);
      }
    });
  }

  close(): void {
    this.sqlite.close();
  }
}
