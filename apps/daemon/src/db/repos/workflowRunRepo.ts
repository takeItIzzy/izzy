import {
  normalizeWorkflowGraph,
  type WorkflowGraph,
  type WorkflowNodeRunState,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowTransitionRecord,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';
import { newShortId } from './id';

interface WorkflowRunRow {
  id: string;
  workspace_id: string;
  template_id: string | null;
  seed_session_id: string | null;
  parent_run_id: string | null;
  parent_node_id: string | null;
  parent_session_id: string | null;
  depth: number;
  round_in_parent: number | null;
  completed_exit_id: string | null;
  name: string;
  goal: string;
  status: WorkflowRunStatus;
  current_node_id: string | null;
  graph_json: string;
  edge_traversals_json: string;
  last_traversed_edge_id: string | null;
  recent_transitions_json: string;
  node_states_json: string;
  limit_edge_id: string | null;
  error_message: string | null;
  pending_question_prompt: string | null;
  tab_open: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

export type InsertWorkflowRunInput = Omit<
  WorkflowRun,
  'id' | 'parentRunId' | 'parentNodeId' | 'parentSessionId' | 'depth' | 'roundInParent' | 'completedExitId'
> & {
  readonly id?: string;
  readonly parentRunId?: string | null;
  readonly parentNodeId?: string | null;
  readonly parentSessionId?: string | null;
  readonly depth?: number;
  readonly roundInParent?: number | null;
  readonly completedExitId?: string | null;
  readonly recentTransitions?: readonly WorkflowTransitionRecord[];
};

const SELECT_COLS = `
  id, workspace_id, template_id, seed_session_id,
  parent_run_id, parent_node_id, parent_session_id, depth, round_in_parent, completed_exit_id,
  name, goal, status, current_node_id, graph_json, edge_traversals_json, last_traversed_edge_id,
  recent_transitions_json, node_states_json, limit_edge_id, error_message, pending_question_prompt,
  tab_open, created_at, updated_at, completed_at
`;

function parseRecentTransitions(raw: string | null | undefined): WorkflowTransitionRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WorkflowTransitionRecord[]) : [];
  } catch {
    return [];
  }
}

function mapRun(row: WorkflowRunRow): WorkflowRun {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    templateId: row.template_id,
    seedSessionId: row.seed_session_id,
    parentRunId: row.parent_run_id ?? null,
    parentNodeId: row.parent_node_id ?? null,
    parentSessionId: row.parent_session_id ?? null,
    depth: row.depth ?? 0,
    roundInParent: row.round_in_parent ?? null,
    completedExitId: row.completed_exit_id ?? null,
    name: row.name,
    goal: row.goal,
    status: row.status,
    currentNodeId: row.current_node_id,
    graph: normalizeWorkflowGraph(JSON.parse(row.graph_json) as WorkflowGraph),
    edgeTraversals: JSON.parse(row.edge_traversals_json) as Record<string, number>,
    lastTraversedEdgeId: row.last_traversed_edge_id,
    recentTransitions: parseRecentTransitions(row.recent_transitions_json),
    nodeStates: JSON.parse(row.node_states_json) as Record<string, WorkflowNodeRunState>,
    limitEdgeId: row.limit_edge_id,
    errorMessage: row.error_message,
    pendingQuestionPrompt: row.pending_question_prompt,
    tabOpen: row.tab_open === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export class WorkflowRunRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): WorkflowRun[] {
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workflow_runs ORDER BY updated_at DESC, id ASC`)
      .all() as unknown as WorkflowRunRow[];
    return rows.map(mapRun);
  }

  listByWorkspace(workspaceId: string): WorkflowRun[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM workflow_runs
         WHERE workspace_id = ?
         ORDER BY updated_at DESC, id ASC`,
      )
      .all(workspaceId) as unknown as WorkflowRunRow[];
    return rows.map(mapRun);
  }

  listByParentRunId(parentRunId: string): WorkflowRun[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM workflow_runs
         WHERE parent_run_id = ?
         ORDER BY updated_at DESC, id ASC`,
      )
      .all(parentRunId) as unknown as WorkflowRunRow[];
    return rows.map(mapRun);
  }

  listByParentSessionId(parentSessionId: string): WorkflowRun[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM workflow_runs
         WHERE parent_session_id = ?
         ORDER BY updated_at DESC, id ASC`,
      )
      .all(parentSessionId) as unknown as WorkflowRunRow[];
    return rows.map(mapRun);
  }

  listDescendants(rootRunId: string): WorkflowRun[] {
    const rows = this.db.sqlite
      .prepare(
        `WITH RECURSIVE tree AS (
           SELECT id FROM workflow_runs WHERE parent_run_id = ?
           UNION ALL
           SELECT r.id
           FROM workflow_runs r
           JOIN tree t ON r.parent_run_id = t.id
         )
         SELECT ${SELECT_COLS}
         FROM workflow_runs
         WHERE id IN (SELECT id FROM tree)
         ORDER BY depth ASC, updated_at DESC, id ASC`,
      )
      .all(rootRunId) as unknown as WorkflowRunRow[];
    return rows.map(mapRun);
  }

  findById(id: string): WorkflowRun | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workflow_runs WHERE id = ?`)
      .get(id) as unknown as WorkflowRunRow | undefined;
    return row ? mapRun(row) : null;
  }

  findByIds(ids: readonly string[]): Map<string, WorkflowRun> {
    const result = new Map<string, WorkflowRun>();
    if (ids.length === 0) return result;
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workflow_runs WHERE id IN (${placeholders})`)
      .all(...unique) as unknown as WorkflowRunRow[];
    for (const row of rows) {
      result.set(row.id, mapRun(row));
    }
    return result;
  }

  findLatestByWorkspace(workspaceId: string): WorkflowRun | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM workflow_runs
         WHERE workspace_id = ? AND parent_run_id IS NULL
         ORDER BY updated_at DESC, id ASC
         LIMIT 1`,
      )
      .get(workspaceId) as unknown as WorkflowRunRow | undefined;
    return row ? mapRun(row) : null;
  }

  findBySessionId(sessionId: string): { run: WorkflowRun; nodeId: string } | null {
    const sesRow = this.db.sqlite
      .prepare('SELECT workflow_node_run_id FROM sessions WHERE id = ?')
      .get(sessionId) as { workflow_node_run_id: string | null } | undefined;
    const link = sesRow?.workflow_node_run_id;
    if (!link) return null;
    const sep = link.indexOf(':');
    if (sep <= 0 || sep >= link.length - 1) return null;
    const runId = link.slice(0, sep);
    const nodeId = link.slice(sep + 1);
    const run = this.findById(runId);
    return run ? { run, nodeId } : null;
  }

  countByWorkspaceAndTemplate(workspaceId: string, templateId: string): number {
    const row = this.db.sqlite
      .prepare(
        'SELECT COUNT(*) AS total FROM workflow_runs WHERE workspace_id = ? AND template_id = ?',
      )
      .get(workspaceId, templateId) as { total: number };
    return row.total;
  }

  insert(run: InsertWorkflowRunInput): WorkflowRun {
    const record: WorkflowRun = {
      ...run,
      id: run.id ?? newShortId('wfr'),
      parentRunId: run.parentRunId ?? null,
      parentNodeId: run.parentNodeId ?? null,
      parentSessionId: run.parentSessionId ?? null,
      depth: run.depth ?? 0,
      roundInParent: run.roundInParent ?? null,
      completedExitId: run.completedExitId ?? null,
      recentTransitions: run.recentTransitions ? [...run.recentTransitions] : [],
    };
    this.db.sqlite
      .prepare(
        `INSERT INTO workflow_runs (${SELECT_COLS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.workspaceId,
        record.templateId,
        record.seedSessionId,
        record.parentRunId,
        record.parentNodeId,
        record.parentSessionId,
        record.depth,
        record.roundInParent,
        record.completedExitId,
        record.name,
        record.goal,
        record.status,
        record.currentNodeId,
        JSON.stringify(record.graph),
        JSON.stringify(record.edgeTraversals),
        record.lastTraversedEdgeId,
        JSON.stringify(record.recentTransitions ?? []),
        JSON.stringify(record.nodeStates),
        record.limitEdgeId,
        record.errorMessage,
        record.pendingQuestionPrompt,
        record.tabOpen ? 1 : 0,
        record.createdAt,
        record.updatedAt,
        record.completedAt,
      );
    return record;
  }

  update(run: WorkflowRun): WorkflowRun {
    this.db.sqlite
      .prepare(
        `UPDATE workflow_runs
         SET template_id = ?,
             seed_session_id = ?,
             parent_run_id = ?,
             parent_node_id = ?,
             parent_session_id = ?,
             depth = ?,
             round_in_parent = ?,
             completed_exit_id = ?,
             name = ?,
             goal = ?,
             status = ?,
             current_node_id = ?,
             graph_json = ?,
             edge_traversals_json = ?,
             last_traversed_edge_id = ?,
             recent_transitions_json = ?,
             node_states_json = ?,
             limit_edge_id = ?,
             error_message = ?,
             pending_question_prompt = ?,
             tab_open = ?,
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`,
      )
      .run(
        run.templateId,
        run.seedSessionId,
        run.parentRunId,
        run.parentNodeId,
        run.parentSessionId,
        run.depth,
        run.roundInParent,
        run.completedExitId,
        run.name,
        run.goal,
        run.status,
        run.currentNodeId,
        JSON.stringify(run.graph),
        JSON.stringify(run.edgeTraversals),
        run.lastTraversedEdgeId,
        JSON.stringify(run.recentTransitions ?? []),
        JSON.stringify(run.nodeStates),
        run.limitEdgeId,
        run.errorMessage,
        run.pendingQuestionPrompt,
        run.tabOpen ? 1 : 0,
        run.updatedAt,
        run.completedAt,
        run.id,
      );
    return run;
  }

  updateBatch(runs: readonly WorkflowRun[]): void {
    if (runs.length === 0) return;
    this.db.runInTransaction(() => {
      const stmt = this.db.sqlite.prepare(
        `UPDATE workflow_runs
         SET template_id = ?,
             seed_session_id = ?,
             parent_run_id = ?,
             parent_node_id = ?,
             parent_session_id = ?,
             depth = ?,
             round_in_parent = ?,
             completed_exit_id = ?,
             name = ?,
             goal = ?,
             status = ?,
             current_node_id = ?,
             graph_json = ?,
             edge_traversals_json = ?,
             last_traversed_edge_id = ?,
             recent_transitions_json = ?,
             node_states_json = ?,
             limit_edge_id = ?,
             error_message = ?,
             pending_question_prompt = ?,
             tab_open = ?,
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`,
      );
      for (const run of runs) {
        stmt.run(
          run.templateId,
          run.seedSessionId,
          run.parentRunId,
          run.parentNodeId,
          run.parentSessionId,
          run.depth,
          run.roundInParent,
          run.completedExitId,
          run.name,
          run.goal,
          run.status,
          run.currentNodeId,
          JSON.stringify(run.graph),
          JSON.stringify(run.edgeTraversals),
          run.lastTraversedEdgeId,
          JSON.stringify(run.recentTransitions ?? []),
          JSON.stringify(run.nodeStates),
          run.limitEdgeId,
          run.errorMessage,
          run.pendingQuestionPrompt,
          run.tabOpen ? 1 : 0,
          run.updatedAt,
          run.completedAt,
          run.id,
        );
      }
    });
  }

  delete(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM workflow_runs WHERE id = ?').run(id);
    return res.changes > 0;
  }
}
