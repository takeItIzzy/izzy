CREATE TABLE IF NOT EXISTS directories (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  path            TEXT NOT NULL UNIQUE,
  kind            TEXT NOT NULL CHECK (kind IN ('git', 'dir')),
  repo_root       TEXT,
  default_ref     TEXT,
  collapsed       INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id                   TEXT PRIMARY KEY,
  directory_id         TEXT REFERENCES directories(id) ON DELETE SET NULL,
  primary_session_id   TEXT NOT NULL,
  active_session_id    TEXT,
  title                TEXT NOT NULL,
  kind                 TEXT NOT NULL CHECK (kind IN ('git', 'dir', 'scratch')),
  status               TEXT NOT NULL CHECK (status IN ('active', 'archived')),
  source_path          TEXT NOT NULL,
  repo_root            TEXT,
  default_ref          TEXT,
  worktree_path        TEXT,
  worktree_state       TEXT NOT NULL CHECK (worktree_state IN ('none', 'active', 'cleaned', 'evicted')),
  head_commit_sha      TEXT,
  dirty_files_count    INTEGER NOT NULL DEFAULT 0,
  unreferenced_commits INTEGER NOT NULL DEFAULT 0,
  last_used_at         INTEGER NOT NULL,
  created_at           INTEGER NOT NULL,
  archived_at          INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  id                   TEXT PRIMARY KEY,
  workspace_id         TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL CHECK (kind IN ('primary', 'side', 'workflow_node')),
  title                TEXT NOT NULL,
  provider             TEXT NOT NULL CHECK (provider IN ('codex', 'antigravity')),
  provider_locked      INTEGER NOT NULL DEFAULT 0,
  model_id             TEXT NOT NULL,
  thinking_level       TEXT NOT NULL,
  provider_session_id  TEXT,
  parent_session_id    TEXT,
  fork_from_turn_id    TEXT,
  anchor_id            TEXT,
  workflow_node_run_id TEXT,
  status               TEXT NOT NULL CHECK (status IN ('idle', 'running', 'error')),
  turn_count           INTEGER NOT NULL DEFAULT 0,
  last_completed_turn_seq INTEGER NOT NULL DEFAULT 0,
  last_read_turn_seq      INTEGER NOT NULL DEFAULT 0,
  opened_at            INTEGER NOT NULL DEFAULT 0,
  closed_at            INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS turns (
  id                TEXT PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  user_text         TEXT NOT NULL,
  attachments_json  TEXT NOT NULL DEFAULT '[]',
  user_messages_json TEXT,
  annotations_json  TEXT,
  web_annotations_json TEXT,
  quotes_json       TEXT,
  origin_session_id TEXT,
  origin_json       TEXT,
  provider          TEXT NOT NULL,
  model_id          TEXT NOT NULL,
  thinking_level    TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('running', 'completed', 'interrupted', 'failed')),
  git_head_after    TEXT,
  created_at        INTEGER NOT NULL,
  completed_at      INTEGER,
  UNIQUE (session_id, seq)
);

CREATE TABLE IF NOT EXISTS turn_items (
  id                TEXT PRIMARY KEY,
  turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  type              TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input', 'task_ref', 'workflow_run_ref', 'session_ref')),
  payload_json      TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (turn_id, seq)
);

CREATE TABLE IF NOT EXISTS artifacts (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id        TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  turn_id           TEXT REFERENCES turns(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('markdown', 'html', 'image', 'video')),
  title             TEXT NOT NULL,
  source_path       TEXT,
  snapshot_path     TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  latest_version_id TEXT,
  canvas_x          REAL,
  canvas_y          REAL,
  canvas_w          REAL,
  canvas_h          REAL,
  canvas_z          INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS artifact_versions (
  id                TEXT PRIMARY KEY,
  artifact_id       TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version_num       INTEGER NOT NULL,
  snapshot_path     TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  source_mtime_ms   REAL,
  bundle_root       TEXT,
  bundle_entry_rel  TEXT,
  bundle_deps_json  TEXT,
  created_at        INTEGER NOT NULL,
  UNIQUE (artifact_id, version_num)
);

CREATE TABLE IF NOT EXISTS turn_artifact_versions (
  turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  artifact_id       TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
  version_id        TEXT NOT NULL REFERENCES artifact_versions(id) ON DELETE CASCADE,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at        INTEGER NOT NULL,
  PRIMARY KEY (turn_id, artifact_id)
);

CREATE TABLE IF NOT EXISTS attachments (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  turn_id           TEXT REFERENCES turns(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('image', 'file')),
  name              TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  size_bytes        INTEGER NOT NULL,
  local_path        TEXT NOT NULL,
  created_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_models_cache (
  provider          TEXT PRIMARY KEY,
  models_json       TEXT NOT NULL,
  health_json       TEXT NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_queues (
  session_id        TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  batches_json      TEXT NOT NULL DEFAULT '[]',
  paused            INTEGER NOT NULL DEFAULT 0,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS annotations (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id        TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  item_id           TEXT NOT NULL,
  quote             TEXT NOT NULL,
  prefix            TEXT NOT NULL DEFAULT '',
  suffix            TEXT NOT NULL DEFAULT '',
  start_offset      INTEGER NOT NULL,
  end_offset        INTEGER NOT NULL,
  comment           TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL CHECK (status IN ('pending', 'queued', 'submitted')),
  queued_message_id TEXT,
  submitted_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'review', 'done')),
  priority     TEXT NOT NULL DEFAULT 'none' CHECK (priority IN ('none', 'low', 'medium', 'high')),
  due_date     TEXT,
  sort_order   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  archived_at  INTEGER
);

CREATE TABLE IF NOT EXISTS task_workspaces (
  task_id      TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  linked_at    INTEGER NOT NULL,
  PRIMARY KEY (task_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS workflow_templates (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  graph_json  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id                      TEXT PRIMARY KEY,
  workspace_id            TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  template_id             TEXT REFERENCES workflow_templates(id) ON DELETE SET NULL,
  seed_session_id         TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  parent_run_id           TEXT REFERENCES workflow_runs(id) ON DELETE CASCADE,
  parent_node_id          TEXT,
  parent_session_id       TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  depth                   INTEGER NOT NULL DEFAULT 0,
  round_in_parent         INTEGER,
  completed_exit_id       TEXT,
  name                    TEXT NOT NULL,
  goal                    TEXT NOT NULL DEFAULT '',
  status                  TEXT NOT NULL CHECK (status IN (
                            'draft','running','waiting_input','paused',
                            'paused_limit','error','stopped_without_handoff','completed'
                          )),
  current_node_id         TEXT,
  graph_json              TEXT NOT NULL,
  edge_traversals_json    TEXT NOT NULL DEFAULT '{}',
  last_traversed_edge_id  TEXT,
  recent_transitions_json TEXT NOT NULL DEFAULT '[]',
  node_states_json        TEXT NOT NULL DEFAULT '{}',
  limit_edge_id           TEXT,
  error_message           TEXT,
  pending_question_prompt TEXT,
  tab_open                INTEGER NOT NULL DEFAULT 1,
  created_at              INTEGER NOT NULL,
  updated_at              INTEGER NOT NULL,
  completed_at            INTEGER
);

CREATE INDEX IF NOT EXISTS idx_workspaces_status_last_used   ON workspaces(status, last_used_at DESC);
CREATE INDEX IF NOT EXISTS idx_workspaces_active_wt_lru      ON workspaces(worktree_state, last_used_at ASC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_workspaces_directory          ON workspaces(directory_id, status);
CREATE INDEX IF NOT EXISTS idx_sessions_workspace            ON sessions(workspace_id, kind);
CREATE INDEX IF NOT EXISTS idx_sessions_workspace_kind_upd   ON sessions(workspace_id, kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_turns_session_seq             ON turns(session_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_turns_created_at              ON turns(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_turn_items_turn_seq           ON turn_items(turn_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_artifacts_workspace_updated   ON artifacts(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_session_updated     ON artifacts(session_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifacts_workspace_source    ON artifacts(workspace_id, source_path) WHERE source_path IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_artifact_versions_artifact      ON artifact_versions(artifact_id, version_num DESC);
CREATE INDEX IF NOT EXISTS idx_turn_artifact_versions_workspace ON turn_artifact_versions(workspace_id, turn_id);
CREATE INDEX IF NOT EXISTS idx_attachments_workspace         ON attachments(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_annotations_session_status    ON annotations(session_id, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_annotations_turn              ON annotations(turn_id);
CREATE INDEX IF NOT EXISTS idx_annotations_queued_msg        ON annotations(queued_message_id) WHERE queued_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_active_status_sort      ON tasks(status, sort_order ASC, updated_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_active_done_updated     ON tasks(updated_at DESC) WHERE archived_at IS NULL AND status = 'done';
CREATE INDEX IF NOT EXISTS idx_tasks_archived                ON tasks(archived_at DESC) WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_task_workspaces_workspace     ON task_workspaces(workspace_id, task_id);
CREATE INDEX IF NOT EXISTS idx_workflow_templates_updated    ON workflow_templates(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_workspace_upd   ON workflow_runs(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_active_status   ON workflow_runs(status) WHERE status IN ('running', 'waiting_input');
CREATE INDEX IF NOT EXISTS idx_sessions_workflow_node_run    ON sessions(workflow_node_run_id) WHERE workflow_node_run_id IS NOT NULL;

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
CREATE INDEX IF NOT EXISTS idx_butler_watches_updated
  ON butler_watches(updated_at DESC);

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
