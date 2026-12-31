import type { ProviderId, Session, SessionKind, SessionStatus, ThinkingLevel } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface SessionRow {
  id: string;
  workspace_id: string;
  kind: SessionKind;
  title: string;
  provider: ProviderId;
  provider_locked: number;
  model_id: string;
  thinking_level: string;
  provider_session_id: string | null;
  parent_session_id: string | null;
  fork_from_turn_id: string | null;
  anchor_id: string | null;
  workflow_node_run_id: string | null;
  status: SessionStatus;
  turn_count: number;
  last_completed_turn_seq: number;
  last_read_turn_seq: number;
  opened_at: number;
  closed_at: number | null;
  created_at: number;
  updated_at: number;
}

const SELECT_COLS = `
  id, workspace_id, kind, title, provider, provider_locked, model_id,
  thinking_level, provider_session_id, parent_session_id, fork_from_turn_id,
  anchor_id, workflow_node_run_id, status, turn_count,
  last_completed_turn_seq, last_read_turn_seq, opened_at, closed_at, created_at, updated_at
`;

function mapSession(row: SessionRow): Session {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    title: row.title,
    provider: row.provider,
    providerLocked: row.provider_locked === 1,
    modelId: row.model_id,
    thinkingLevel: row.thinking_level,
    providerSessionId: row.provider_session_id ?? undefined,
    parentSessionId: row.parent_session_id ?? undefined,
    forkFromTurnId: row.fork_from_turn_id ?? undefined,
    anchorId: row.anchor_id ?? undefined,
    workflowNodeRunId: row.workflow_node_run_id ?? undefined,
    status: row.status,
    turnCount: row.turn_count,
    lastCompletedTurnSeq: row.last_completed_turn_seq,
    lastReadTurnSeq: row.last_read_turn_seq,
    openedAt: row.opened_at || row.created_at,
    closedAt: row.closed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SessionRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): Session[] {
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM sessions ORDER BY opened_at ASC, created_at ASC`)
      .all() as unknown as SessionRow[];
    return rows.map(mapSession);
  }

  listByWorkspace(workspaceId: string): Session[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM sessions WHERE workspace_id = ? ORDER BY opened_at ASC, created_at ASC`,
      )
      .all(workspaceId) as unknown as SessionRow[];
    return rows.map(mapSession);
  }

  listOpenPrimaryByWorkspace(workspaceId: string): Session[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM sessions
         WHERE workspace_id = ? AND kind = 'primary' AND closed_at IS NULL
         ORDER BY opened_at ASC, created_at ASC`,
      )
      .all(workspaceId) as unknown as SessionRow[];
    return rows.map(mapSession);
  }

  listOpenTabSessionsByWorkspace(workspaceId: string): Session[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM sessions
         WHERE workspace_id = ? AND kind IN ('primary', 'workflow_node') AND closed_at IS NULL
         ORDER BY opened_at ASC, created_at ASC`,
      )
      .all(workspaceId) as unknown as SessionRow[];
    return rows.map(mapSession);
  }

  hasAnyTurnsInWorkspace(workspaceId: string): boolean {
    const row = this.db.sqlite
      .prepare('SELECT 1 AS found FROM sessions WHERE workspace_id = ? AND turn_count > 0 LIMIT 1')
      .get(workspaceId) as { found: number } | undefined;
    return row !== undefined;
  }

  findById(id: string): Session | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM sessions WHERE id = ?`)
      .get(id) as unknown as SessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  findByIds(ids: readonly string[]): Map<string, Session> {
    const result = new Map<string, Session>();
    if (ids.length === 0) return result;
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM sessions WHERE id IN (${placeholders})`)
      .all(...unique) as unknown as SessionRow[];
    for (const row of rows) {
      result.set(row.id, mapSession(row));
    }
    return result;
  }

  findPrimaryByWorkspace(workspaceId: string): Session | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM sessions WHERE workspace_id = ? AND kind = 'primary' LIMIT 1`)
      .get(workspaceId) as unknown as SessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  insert(session: Session): Session {
    this.db.sqlite
      .prepare(
        `INSERT INTO sessions (${SELECT_COLS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.id,
        session.workspaceId,
        session.kind,
        session.title,
        session.provider,
        session.providerLocked ? 1 : 0,
        session.modelId,
        session.thinkingLevel,
        session.providerSessionId ?? null,
        session.parentSessionId ?? null,
        session.forkFromTurnId ?? null,
        session.anchorId ?? null,
        session.workflowNodeRunId ?? null,
        session.status,
        session.turnCount,
        session.lastCompletedTurnSeq ?? 0,
        session.lastReadTurnSeq ?? 0,
        session.openedAt,
        session.closedAt ?? null,
        session.createdAt,
        session.updatedAt,
      );
    return session;
  }

  updateModelSelection(
    id: string,
    provider: ProviderId,
    modelId: string,
    thinkingLevel: ThinkingLevel,
    updatedAt: number,
  ): Session | null {
    this.db.sqlite
      .prepare('UPDATE sessions SET provider = ?, model_id = ?, thinking_level = ?, updated_at = ? WHERE id = ?')
      .run(provider, modelId, thinkingLevel, updatedAt, id);
    return this.findById(id);
  }

  lockProviderAndIncrementTurn(id: string, title: string, updatedAt: number): Session | null {
    this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET provider_locked = 1, title = ?, turn_count = turn_count + 1, status = 'running', updated_at = ?
         WHERE id = ?`,
      )
      .run(title, updatedAt, id);
    return this.findById(id);
  }

  setTitle(id: string, title: string, updatedAt: number): Session | null {
    this.db.sqlite.prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(title, updatedAt, id);
    return this.findById(id);
  }

  setStatus(id: string, status: SessionStatus, updatedAt: number): Session | null {
    this.db.sqlite.prepare('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?').run(status, updatedAt, id);
    return this.findById(id);
  }

  markTurnCompleted(
    id: string,
    status: SessionStatus,
    completedTurnSeq: number,
    updatedAt: number,
  ): Session | null {
    this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET status = ?,
             last_completed_turn_seq = CASE
               WHEN kind = 'primary' OR (kind = 'workflow_node' AND closed_at IS NULL)
                 THEN MAX(last_completed_turn_seq, ?)
               ELSE last_completed_turn_seq
             END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(status, completedTurnSeq, updatedAt, id);
    return this.findById(id);
  }

  /**
   * Advances last_read_turn_seq without touching updated_at so HTTP ETags and
   * client turn LRU caches stay intact. Returns null when nothing changed.
   */
  markRead(id: string, upToTurnSeq: number): number | null {
    const res = this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET last_read_turn_seq = MIN(last_completed_turn_seq, MAX(last_read_turn_seq, ?))
         WHERE id = ?
           AND kind IN ('primary', 'workflow_node')
           AND last_read_turn_seq < MIN(last_completed_turn_seq, ?)`,
      )
      .run(upToTurnSeq, id, upToTurnSeq);
    if (res.changes === 0) return null;
    const row = this.db.sqlite
      .prepare('SELECT last_read_turn_seq FROM sessions WHERE id = ?')
      .get(id) as { last_read_turn_seq: number } | undefined;
    return row ? row.last_read_turn_seq : null;
  }

  /** Aligns all primary and workflow_node sessions in a workspace as read without touching updated_at. */
  markWorkspaceRead(workspaceId: string): void {
    this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET last_read_turn_seq = last_completed_turn_seq
         WHERE workspace_id = ?
           AND kind IN ('primary', 'workflow_node')
           AND last_read_turn_seq < last_completed_turn_seq`,
      )
      .run(workspaceId);
  }

  setProviderSessionId(id: string, providerSessionId: string, updatedAt: number): void {
    this.db.sqlite
      .prepare('UPDATE sessions SET provider_session_id = ?, updated_at = ? WHERE id = ?')
      .run(providerSessionId, updatedAt, id);
  }

  closeSessions(ids: readonly string[], closedAt: number, updatedAt: number): Session[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(', ');
    this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET closed_at = ?,
             last_read_turn_seq = MAX(last_read_turn_seq, last_completed_turn_seq),
             updated_at = ?
         WHERE id IN (${placeholders}) AND closed_at IS NULL`,
      )
      .run(closedAt, updatedAt, ...ids);
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM sessions WHERE id IN (${placeholders})`)
      .all(...ids) as unknown as SessionRow[];
    return rows.map(mapSession);
  }

  reopenSession(id: string, openedAt: number, updatedAt: number): Session | null {
    this.db.sqlite
      .prepare('UPDATE sessions SET closed_at = NULL, opened_at = ?, updated_at = ? WHERE id = ?')
      .run(openedAt, updatedAt, id);
    return this.findById(id);
  }

  adoptAsWorkflowNode(id: string, workflowNodeRunId: string, updatedAt: number): Session | null {
    this.db.sqlite
      .prepare(
        `UPDATE sessions
         SET kind = 'workflow_node', workflow_node_run_id = ?, closed_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(workflowNodeRunId, updatedAt, id);
    return this.findById(id);
  }
}
