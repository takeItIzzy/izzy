import {
  MAX_WORKFLOW_NESTING_DEPTH,
  isSubworkflowNode,
  type WorkflowGraph,
  type WorkflowTemplate,
} from '@izzy/shared';

export interface TemplateReferenceItem {
  readonly id: string;
  readonly name: string;
}

export type TemplateHierarchyValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code:
        | 'WORKFLOW_TEMPLATE_CYCLE'
        | 'WORKFLOW_MAX_DEPTH_EXCEEDED'
        | 'WORKFLOW_GRAPH_INVALID';
      readonly message: string;
    };

const CANDIDATE_TEMPLATE_KEY = '__candidate_template__';

function buildGraphMap(
  templates: readonly WorkflowTemplate[],
  candidateGraph: WorkflowGraph,
  sourceTemplateId?: string,
): { readonly key: string; readonly graphById: Map<string, WorkflowGraph> } {
  const graphById = new Map<string, WorkflowGraph>();
  for (const tpl of templates) {
    graphById.set(tpl.id, tpl.graph);
  }
  const key = sourceTemplateId ?? CANDIDATE_TEMPLATE_KEY;
  graphById.set(key, candidateGraph);
  return { key, graphById };
}

function getReferencedTemplateIds(graph: WorkflowGraph): string[] {
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (isSubworkflowNode(node)) {
      ids.add(node.subTemplateId);
    }
  }
  return [...ids];
}

/**
 * Finds all templates referencing `targetTemplateId` (or a specific named exit `exitId`).
 */
export function findReferencingTemplates(
  templates: readonly WorkflowTemplate[],
  targetTemplateId: string,
  exitId?: string,
): TemplateReferenceItem[] {
  const refs: TemplateReferenceItem[] = [];
  for (const tpl of templates) {
    if (tpl.id === targetTemplateId) continue;
    if (exitId === undefined) {
      if (tpl.graph.nodes.some((n) => isSubworkflowNode(n) && n.subTemplateId === targetTemplateId)) {
        refs.push({ id: tpl.id, name: tpl.name });
      }
      continue;
    }
    const matchingSubNodeIds = new Set(
      tpl.graph.nodes
        .filter((n) => isSubworkflowNode(n) && n.subTemplateId === targetTemplateId)
        .map((n) => n.id),
    );
    if (
      matchingSubNodeIds.size > 0 &&
      tpl.graph.edges.some(
        (e) => matchingSubNodeIds.has(e.from) && e.sourceExitId === exitId,
      )
    ) {
      refs.push({ id: tpl.id, name: tpl.name });
    }
  }
  return refs;
}

/**
 * Returns true if saving `candidateGraph` as `sourceTemplateId` creates a direct or indirect cycle.
 */
export function wouldCreateTemplateCycle(
  templates: readonly WorkflowTemplate[],
  sourceTemplateId: string,
  candidateGraph: WorkflowGraph,
): boolean {
  const { key, graphById } = buildGraphMap(templates, candidateGraph, sourceTemplateId);
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const hasCycleFrom = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    const graph = graphById.get(id);
    if (!graph) return false;
    visiting.add(id);
    for (const childId of getReferencedTemplateIds(graph)) {
      if (hasCycleFrom(childId)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  return hasCycleFrom(key);
}

/**
 * Computes maximum nesting height (leaf = 1, root -> leaf = 2, root -> mid -> leaf = 3)
 * across the candidate graph and any known ancestor templates referencing `sourceTemplateId`.
 */
export function computeTemplateMaxDepth(
  templates: readonly WorkflowTemplate[],
  candidateGraph: WorkflowGraph,
  sourceTemplateId?: string,
): number {
  const { key, graphById } = buildGraphMap(templates, candidateGraph, sourceTemplateId);
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const heightOf = (id: string): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) return Infinity;
    const graph = graphById.get(id);
    if (!graph) return 1;
    visiting.add(id);
    let maxChild = 0;
    for (const childId of getReferencedTemplateIds(graph)) {
      const childHeight = heightOf(childId);
      if (childHeight === Infinity) {
        visiting.delete(id);
        return Infinity;
      }
      if (childHeight > maxChild) maxChild = childHeight;
    }
    visiting.delete(id);
    const total = 1 + maxChild;
    memo.set(id, total);
    return total;
  };

  let maxHeight = heightOf(key);
  if (sourceTemplateId) {
    for (const id of graphById.keys()) {
      const h = heightOf(id);
      if (h > maxHeight) maxHeight = h;
    }
  }
  return maxHeight;
}

/**
 * Validates that every subworkflow node points to an existing template and every
 * `sourceExitId` matches a declared exit on the referenced template.
 */
export function validateSubworkflowExitBindings(
  templates: readonly WorkflowTemplate[],
  candidateGraph: WorkflowGraph,
): TemplateHierarchyValidationResult {
  const templateById = new Map(templates.map((t) => [t.id, t]));
  const nodeById = new Map(candidateGraph.nodes.map((n) => [n.id, n]));

  for (const node of candidateGraph.nodes) {
    if (!isSubworkflowNode(node)) continue;
    if (!templateById.has(node.subTemplateId)) {
      return {
        ok: false,
        code: 'WORKFLOW_GRAPH_INVALID',
        message: `Subworkflow node "${node.title}" references missing template "${node.subTemplateId}"`,
      };
    }
  }

  for (const edge of candidateGraph.edges) {
    if (edge.sourceExitId === undefined) continue;
    const fromNode = nodeById.get(edge.from);
    if (!fromNode || !isSubworkflowNode(fromNode)) {
      return {
        ok: false,
        code: 'WORKFLOW_GRAPH_INVALID',
        message: `Workflow edge "${edge.id}" cannot bind sourceExitId from non-subworkflow node "${edge.from}"`,
      };
    }
    const targetTpl = templateById.get(fromNode.subTemplateId);
    const exits = targetTpl?.graph.exits ?? [];
    if (!exits.some((exit) => exit.id === edge.sourceExitId)) {
      return {
        ok: false,
        code: 'WORKFLOW_GRAPH_INVALID',
        message: `Workflow edge "${edge.id}" references missing exit "${edge.sourceExitId}" on template "${fromNode.subTemplateId}"`,
      };
    }
  }

  return { ok: true };
}

/**
 * Combined pure hierarchy validator enforcing acyclicity, max nesting depth (3),
 * and valid subworkflow template / exit bindings.
 */
export function validateTemplateHierarchy(
  templates: readonly WorkflowTemplate[],
  candidateGraph: WorkflowGraph,
  sourceTemplateId?: string,
  baseDepth = 0,
): TemplateHierarchyValidationResult {
  if (
    sourceTemplateId &&
    wouldCreateTemplateCycle(templates, sourceTemplateId, candidateGraph)
  ) {
    return {
      ok: false,
      code: 'WORKFLOW_TEMPLATE_CYCLE',
      message: 'Subworkflow reference creates a cycle between workflow templates',
    };
  }

  const maxDepth = computeTemplateMaxDepth(templates, candidateGraph, sourceTemplateId);
  if (!Number.isFinite(maxDepth)) {
    return {
      ok: false,
      code: 'WORKFLOW_TEMPLATE_CYCLE',
      message: 'Subworkflow reference creates a cycle between workflow templates',
    };
  }
  if (baseDepth + maxDepth > MAX_WORKFLOW_NESTING_DEPTH) {
    return {
      ok: false,
      code: 'WORKFLOW_MAX_DEPTH_EXCEEDED',
      message: `Workflow nesting depth cannot exceed ${MAX_WORKFLOW_NESTING_DEPTH} levels`,
    };
  }

  return validateSubworkflowExitBindings(templates, candidateGraph);
}
