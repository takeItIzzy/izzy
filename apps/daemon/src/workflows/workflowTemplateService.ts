import type {
  CreateWorkflowTemplateRequest,
  PatchWorkflowTemplateRequest,
  WorkflowGraph,
  WorkflowTemplate,
} from '@izzy/shared';
import type { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { validateWorkflowGraph } from './workflowGraphValidator';
import {
  findReferencingTemplates,
  validateTemplateHierarchy,
} from './workflowTemplateRefValidator';

export function cloneWorkflowGraph(graph: WorkflowGraph): WorkflowGraph {
  return {
    nodes: graph.nodes.map((node) => ({ ...node })),
    edges: graph.edges.map((edge) => ({ ...edge })),
    ...(graph.exits ? { exits: graph.exits.map((exit) => ({ ...exit })) } : {}),
  };
}

export class WorkflowTemplateService {
  constructor(
    private readonly templateRepo: WorkflowTemplateRepo,
    private readonly eventBus: EventBus,
  ) {}

  listTemplates(): WorkflowTemplate[] {
    return this.templateRepo.listAll();
  }

  getTemplateOrThrow(id: string): WorkflowTemplate {
    const tpl = this.templateRepo.findById(id);
    if (!tpl) {
      throw new AppError(404, 'NOT_FOUND', `Workflow template not found: ${id}`);
    }
    return tpl;
  }

  createTemplate(input: CreateWorkflowTemplateRequest): WorkflowTemplate {
    const validation = validateWorkflowGraph(input.graph);
    if (!validation.ok) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', validation.message);
    }
    const hierarchy = validateTemplateHierarchy(this.templateRepo.listAll(), input.graph);
    if (!hierarchy.ok) {
      throw new AppError(400, hierarchy.code, hierarchy.message);
    }
    const template = this.templateRepo.insert({
      name: input.name.trim(),
      description: input.description ?? '',
      graph: cloneWorkflowGraph(input.graph),
      now: Date.now(),
    });
    this.eventBus.publish({ type: 'workflow_template_upserted', template });
    return template;
  }

  updateTemplate(id: string, patch: PatchWorkflowTemplateRequest): WorkflowTemplate {
    const existing = this.getTemplateOrThrow(id);
    if (patch.graph) {
      const validation = validateWorkflowGraph(patch.graph);
      if (!validation.ok) {
        throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', validation.message);
      }
      const allTemplates = this.templateRepo.listAll();
      const hierarchy = validateTemplateHierarchy(allTemplates, patch.graph, id);
      if (!hierarchy.ok) {
        throw new AppError(400, hierarchy.code, hierarchy.message);
      }
      const nextExitIds = new Set((patch.graph.exits ?? []).map((ex) => ex.id));
      for (const prevExit of existing.graph.exits ?? []) {
        if (!nextExitIds.has(prevExit.id)) {
          const refs = findReferencingTemplates(allTemplates, id, prevExit.id);
          if (refs.length > 0) {
            throw new AppError(
              409,
              'WORKFLOW_EXIT_IN_USE',
              `Cannot remove exit "${prevExit.label}" (${prevExit.id}) because it is referenced by: ${refs.map((r) => r.name).join(', ')}`,
              { referencedBy: refs },
            );
          }
        }
      }
    }
    const updated = this.templateRepo.update(id, {
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.graph ? { graph: cloneWorkflowGraph(patch.graph) } : {}),
      updatedAt: Date.now(),
    })!;
    this.eventBus.publish({ type: 'workflow_template_upserted', template: updated });
    return updated;
  }

  duplicateTemplate(id: string): WorkflowTemplate {
    const existing = this.getTemplateOrThrow(id);
    return this.createTemplate({
      name: `${existing.name} 副本`.slice(0, 80),
      description: existing.description,
      graph: cloneWorkflowGraph(existing.graph),
    });
  }

  deleteTemplate(id: string): void {
    this.getTemplateOrThrow(id);
    const refs = findReferencingTemplates(this.templateRepo.listAll(), id);
    if (refs.length > 0) {
      throw new AppError(
        409,
        'WORKFLOW_TEMPLATE_IN_USE',
        `Cannot delete template "${id}" because it is referenced by: ${refs.map((r) => r.name).join(', ')}`,
        { referencedBy: refs },
      );
    }
    const deleted = this.templateRepo.delete(id);
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', `Workflow template not found: ${id}`);
    }
    this.eventBus.publish({ type: 'workflow_template_deleted', templateId: id });
  }
}
