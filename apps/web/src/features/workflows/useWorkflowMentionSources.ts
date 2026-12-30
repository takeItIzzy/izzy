import { useMemo } from 'react';
import type { MentionCandidateItem, MentionSource } from '@/features/chat/mention/mentionTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function useWorkflowTemplateMentionSource(): MentionSource {
  return useMemo(
    () => ({
      kind: 'workflow',
      label: '工作流模板',
      getCandidates: (rawQuery: string): readonly MentionCandidateItem[] => {
        const { workflowsById, workflowOrder } = useWorkbenchStore.getState();
        const q = rawQuery.trim().toLowerCase();
        const out: MentionCandidateItem[] = [];
        for (const id of workflowOrder) {
          const tpl = workflowsById[id];
          if (!tpl) continue;
          if (
            q &&
            !tpl.name.toLowerCase().includes(q) &&
            !tpl.description.toLowerCase().includes(q) &&
            !tpl.id.toLowerCase().includes(q)
          ) {
            continue;
          }
          out.push({
            kind: 'workflow',
            id: tpl.id,
            title: tpl.name,
            description: `${tpl.graph.nodes.length} 节点 · ${tpl.description}`,
            statusDotClass: 'bg-workflow',
            badgeLabel: '模板',
            badgeClassName: 'bg-secondary text-secondary-foreground',
          });
        }
        return out;
      },
    }),
    [],
  );
}

export function useWorkflowRunMentionSource(): MentionSource {
  return useMemo(
    () => ({
      kind: 'workflow_run',
      label: '当前工作区工作流实例',
      getCandidates: (rawQuery: string): readonly MentionCandidateItem[] => {
        const { activeWorkspaceId, workflowRunsById, workflowRunIdsByWorkspace } =
          useWorkbenchStore.getState();
        if (!activeWorkspaceId) return [];
        const q = rawQuery.trim().toLowerCase();
        const runIds = workflowRunIdsByWorkspace[activeWorkspaceId] ?? [];
        const out: MentionCandidateItem[] = [];
        for (const id of runIds) {
          const run = workflowRunsById[id];
          if (!run) continue;
          if (
            q &&
            !run.name.toLowerCase().includes(q) &&
            !run.goal.toLowerCase().includes(q) &&
            !run.id.toLowerCase().includes(q)
          ) {
            continue;
          }
          out.push({
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            description: run.goal || '当前工作区工作流实例',
            statusDotClass: run.status === 'running' ? 'bg-primary animate-pulse' : 'bg-warning',
            badgeLabel: '实例',
            badgeClassName: 'bg-secondary text-secondary-foreground',
          });
        }
        return out;
      },
    }),
    [],
  );
}
