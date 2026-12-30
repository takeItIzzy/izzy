import {
  extractMentionIds,
  formatMentionsAsPlainText,
  isAgentWorkflowNode,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import type { MentionContextResolver, ResolvedPromptMentions } from '../sessions/mentionContext';

export interface WorkflowMentionResolverDeps {
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
}

const EMPTY_RESOLVED: ResolvedPromptMentions = {
  resolveInlineLabel: () => undefined,
  contextBlocks: [],
};

function collectIds(texts: readonly string[], kind: 'workflow' | 'workflow_run'): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const text of texts) {
    for (const id of extractMentionIds(text, kind)) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function formatTemplateEntry(tpl: WorkflowTemplate): string {
  const chain = tpl.graph.nodes
    .map((n) => `${n.title} (${isAgentWorkflowNode(n) ? n.mode : 'subworkflow'})`)
    .join(' -> ');
  const boundedEdges = tpl.graph.edges.filter((e) => e.maxTraversals !== null);
  const lines = [`- [${tpl.id}] ${tpl.name}`];
  if (tpl.description.trim()) {
    lines.push(`  Description: ${tpl.description.trim()}`);
  }
  lines.push(`  Chain: ${chain}`);
  if (boundedEdges.length > 0) {
    const limits = boundedEdges
      .map((e) => `${e.label || e.id} (max ${e.maxTraversals}, ${e.onLimitReached})`)
      .join('; ');
    lines.push(`  Limits: ${limits}`);
  }
  return lines.join('\n');
}

function formatRunEntry(run: WorkflowRun): string {
  const currentTitle = run.currentNodeId
    ? (run.graph.nodes.find((n) => n.id === run.currentNodeId)?.title ?? run.currentNodeId)
    : 'none';
  const lines = [
    `- [${run.id}] ${run.name}`,
    `  Status: ${run.status} | Current Node: ${currentTitle}`,
  ];
  if (run.goal.trim()) {
    lines.push(`  Goal: ${run.goal.trim()}`);
  }
  const completed = run.graph.nodes
    .map((n) => ({ node: n, state: run.nodeStates[n.id] }))
    .filter((entry) => entry.state?.status === 'done' && entry.state.summary.trim());
  if (completed.length > 0) {
    lines.push('  Completed Summaries:');
    for (const { node, state } of completed) {
      lines.push(`    - ${node.title}: ${state!.summary.trim().replace(/\s+/g, ' ').slice(0, 200)}`);
    }
  }
  return lines.join('\n');
}

export function createWorkflowMentionContextResolver(
  deps: WorkflowMentionResolverDeps,
): MentionContextResolver {
  return {
    resolveForPrompt(texts) {
      const tplIds = collectIds(texts, 'workflow');
      const runIds = collectIds(texts, 'workflow_run');
      if (tplIds.length === 0 && runIds.length === 0) return EMPTY_RESOLVED;

      const tplMap = deps.workflowTemplateRepo.findByIds(tplIds);
      const runMap = deps.workflowRunRepo.findByIds(runIds);
      const orderedTpls = tplIds
        .map((id) => tplMap.get(id))
        .filter((t): t is WorkflowTemplate => Boolean(t));
      const orderedRuns = runIds
        .map((id) => runMap.get(id))
        .filter((r): r is WorkflowRun => Boolean(r));

      const contextBlocks: string[] = [];
      if (orderedTpls.length > 0) {
        contextBlocks.push(
          ['[Referenced Izzy Workflow Templates]', ...orderedTpls.map(formatTemplateEntry)].join('\n'),
        );
      }
      if (orderedRuns.length > 0) {
        contextBlocks.push(
          ['[Referenced Izzy Workflow Runs]', ...orderedRuns.map(formatRunEntry)].join('\n'),
        );
      }

      if (contextBlocks.length === 0) return EMPTY_RESOLVED;

      return {
        resolveInlineLabel: (ref) => {
          if (ref.kind === 'workflow') {
            const tpl = tplMap.get(ref.id);
            return tpl ? `「${tpl.name}」(${tpl.id})` : undefined;
          }
          if (ref.kind === 'workflow_run') {
            const run = runMap.get(ref.id);
            return run ? `「${run.name}」(${run.id})` : undefined;
          }
          return undefined;
        },
        contextBlocks,
      };
    },

    formatTitleText(text) {
      const tplIds = extractMentionIds(text, 'workflow');
      const runIds = extractMentionIds(text, 'workflow_run');
      if (tplIds.length === 0 && runIds.length === 0) return text;
      const tplMap = deps.workflowTemplateRepo.findByIds(tplIds);
      const runMap = deps.workflowRunRepo.findByIds(runIds);
      return formatMentionsAsPlainText(text, (ref) => {
        if (ref.kind === 'workflow') return tplMap.get(ref.id)?.name;
        if (ref.kind === 'workflow_run') return runMap.get(ref.id)?.name;
        return undefined;
      });
    },

    linkTurnMentionsToWorkspace() {
      // Workflows are already scoped globally or to their workspace; no extra link step required.
    },
  };
}
