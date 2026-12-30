import { MAX_WORKFLOW_NESTING_DEPTH, isSubworkflowNode, type WorkflowTemplate } from '@izzy/shared';

export interface TemplateRefItem {
  readonly id: string;
  readonly name: string;
}

export function findReferencingTemplates(
  templatesById: Readonly<Record<string, WorkflowTemplate>>,
  targetTemplateId: string,
  exitId?: string,
): TemplateRefItem[] {
  const refs: TemplateRefItem[] = [];
  for (const tpl of Object.values(templatesById)) {
    if (tpl.id === targetTemplateId) continue;
    const subNodeIds = new Set(
      tpl.graph.nodes
        .filter((n) => isSubworkflowNode(n) && n.subTemplateId === targetTemplateId)
        .map((n) => n.id),
    );
    if (subNodeIds.size === 0) continue;
    if (!exitId) {
      refs.push({ id: tpl.id, name: tpl.name });
      continue;
    }
    if (tpl.graph.edges.some((e) => subNodeIds.has(e.from) && e.sourceExitId === exitId)) {
      refs.push({ id: tpl.id, name: tpl.name });
    }
  }
  return refs;
}

export function computeTemplateMaxDepth(
  templatesById: Readonly<Record<string, WorkflowTemplate>>,
  templateId: string,
  visiting: Set<string> = new Set(),
): number {
  if (visiting.has(templateId)) return Number.POSITIVE_INFINITY;
  const tpl = templatesById[templateId];
  if (!tpl) return 1;
  visiting.add(templateId);
  let maxChild = 0;
  for (const node of tpl.graph.nodes) {
    if (!isSubworkflowNode(node)) continue;
    const childDepth = computeTemplateMaxDepth(templatesById, node.subTemplateId, visiting);
    if (childDepth > maxChild) maxChild = childDepth;
    if (!Number.isFinite(maxChild)) break;
  }
  visiting.delete(templateId);
  return 1 + maxChild;
}

function canReachTemplate(
  templatesById: Readonly<Record<string, WorkflowTemplate>>,
  startId: string,
  goalId: string,
  visited: Set<string> = new Set(),
): boolean {
  if (startId === goalId) return true;
  if (visited.has(startId)) return false;
  visited.add(startId);
  const tpl = templatesById[startId];
  if (!tpl) return false;
  for (const node of tpl.graph.nodes) {
    if (
      isSubworkflowNode(node) &&
      canReachTemplate(templatesById, node.subTemplateId, goalId, visited)
    ) {
      return true;
    }
  }
  return false;
}

function computeIncomingAncestorDepth(
  templatesById: Readonly<Record<string, WorkflowTemplate>>,
  templateId: string,
  visited: Set<string> = new Set(),
): number {
  if (visited.has(templateId)) return Number.POSITIVE_INFINITY;
  visited.add(templateId);
  let maxParent = 0;
  for (const tpl of Object.values(templatesById)) {
    if (tpl.id === templateId) continue;
    const references = tpl.graph.nodes.some(
      (n) => isSubworkflowNode(n) && n.subTemplateId === templateId,
    );
    if (!references) continue;
    const d = 1 + computeIncomingAncestorDepth(templatesById, tpl.id, visited);
    if (d > maxParent) maxParent = d;
    if (!Number.isFinite(maxParent)) break;
  }
  visited.delete(templateId);
  return maxParent;
}

export function isSubworkflowCandidateInvalid(
  templatesById: Readonly<Record<string, WorkflowTemplate>>,
  parentTemplateId: string,
  candidateTemplateId: string,
): 'self_or_cycle' | 'max_depth' | null {
  if (canReachTemplate(templatesById, candidateTemplateId, parentTemplateId)) {
    return 'self_or_cycle';
  }
  const ancestorDepth = computeIncomingAncestorDepth(templatesById, parentTemplateId);
  const candidateDepth = computeTemplateMaxDepth(templatesById, candidateTemplateId);
  if (ancestorDepth + 1 + candidateDepth > MAX_WORKFLOW_NESTING_DEPTH) {
    return 'max_depth';
  }
  return null;
}
