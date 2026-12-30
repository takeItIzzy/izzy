import {
  normalizeWorkflowGraph,
  type WorkflowGraph,
  type WorkflowTemplate,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';
import { newShortId } from './id';

interface WorkflowTemplateRow {
  id: string;
  name: string;
  description: string;
  graph_json: string;
  created_at: number;
  updated_at: number;
}

export interface CreateWorkflowTemplateRecordInput {
  readonly id?: string;
  readonly name: string;
  readonly description: string;
  readonly graph: WorkflowGraph;
  readonly now: number;
}

export interface UpdateWorkflowTemplateRecordPatch {
  readonly name?: string;
  readonly description?: string;
  readonly graph?: WorkflowGraph;
  readonly updatedAt: number;
}

function mapTemplate(row: WorkflowTemplateRow): WorkflowTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    graph: normalizeWorkflowGraph(JSON.parse(row.graph_json) as WorkflowGraph),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class WorkflowTemplateRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): WorkflowTemplate[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, name, description, graph_json, created_at, updated_at
         FROM workflow_templates
         ORDER BY updated_at DESC, id ASC`,
      )
      .all() as unknown as WorkflowTemplateRow[];
    return rows.map(mapTemplate);
  }

  findById(id: string): WorkflowTemplate | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, name, description, graph_json, created_at, updated_at
         FROM workflow_templates
         WHERE id = ?`,
      )
      .get(id) as unknown as WorkflowTemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  findByIds(ids: readonly string[]): Map<string, WorkflowTemplate> {
    const result = new Map<string, WorkflowTemplate>();
    if (ids.length === 0) return result;
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, name, description, graph_json, created_at, updated_at
         FROM workflow_templates
         WHERE id IN (${placeholders})`,
      )
      .all(...unique) as unknown as WorkflowTemplateRow[];
    for (const row of rows) {
      result.set(row.id, mapTemplate(row));
    }
    return result;
  }

  count(): number {
    const row = this.db.sqlite
      .prepare('SELECT COUNT(*) AS total FROM workflow_templates')
      .get() as { total: number };
    return row.total;
  }

  insert(input: CreateWorkflowTemplateRecordInput): WorkflowTemplate {
    const id = input.id ?? newShortId('wf');
    this.db.sqlite
      .prepare(
        `INSERT INTO workflow_templates (id, name, description, graph_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.name, input.description, JSON.stringify(input.graph), input.now, input.now);
    return {
      id,
      name: input.name,
      description: input.description,
      graph: input.graph,
      createdAt: input.now,
      updatedAt: input.now,
    };
  }

  update(id: string, patch: UpdateWorkflowTemplateRecordPatch): WorkflowTemplate | null {
    const existing = this.findById(id);
    if (!existing) return null;
    const next: WorkflowTemplate = {
      ...existing,
      name: patch.name ?? existing.name,
      description: patch.description ?? existing.description,
      graph: patch.graph ?? existing.graph,
      updatedAt: patch.updatedAt,
    };
    this.db.sqlite
      .prepare(
        `UPDATE workflow_templates
         SET name = ?, description = ?, graph_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(next.name, next.description, JSON.stringify(next.graph), next.updatedAt, id);
    return next;
  }

  delete(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM workflow_templates WHERE id = ?').run(id);
    return res.changes > 0;
  }
}
