import { useMemo } from 'react';
import type { TaskStatus } from '@izzy/shared';
import type { MentionCandidateItem, MentionSource } from '@/features/chat/mention/mentionTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  getTaskPriorityLabel,
  TASK_PRIORITY_BADGE_CLASS,
  TASK_STATUS_DOT_CLASS,
} from './taskVisuals';

const MENTION_STATUS_RANK: Record<TaskStatus, number> = {
  in_progress: 0,
  todo: 1,
  review: 2,
  done: 3,
};

/**
 * Provides lazy, on-demand task candidates for the composer `@` mention popover.
 */
export function useTaskMentionSource(): MentionSource {
  return useMemo(
    () => ({
      kind: 'task',
      label: '引用任务',
      getCandidates: (rawQuery: string): readonly MentionCandidateItem[] => {
        const { tasksById, taskOrder, workspacesById } = useWorkbenchStore.getState();
        const query = rawQuery.trim().toLowerCase();

        const matched = [];
        for (const id of taskOrder) {
          const task = tasksById[id];
          if (!task || task.archivedAt !== null) continue;
          if (query) {
            const hit =
              task.title.toLowerCase().includes(query) ||
              task.description.toLowerCase().includes(query) ||
              task.id.toLowerCase().includes(query);
            if (!hit) continue;
          }
          matched.push(task);
        }

        matched.sort((a, b) => {
          const rankDiff = MENTION_STATUS_RANK[a.status] - MENTION_STATUS_RANK[b.status];
          if (rankDiff !== 0) return rankDiff;
          if (a.status === 'done') return b.updatedAt - a.updatedAt;
          return a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt;
        });

        return matched.map((task): MentionCandidateItem => {
          const firstWs = task.workspaceIds.map((wsId) => workspacesById[wsId]).find(Boolean);
          const metaLabel =
            task.workspaceIds.length > 1 ? `${task.workspaceIds.length} 工作区` : firstWs?.title;
          return {
            kind: 'task',
            id: task.id,
            title: task.title,
            description: task.description.replace(/\s+/g, ' ').trim(),
            statusDotClass: TASK_STATUS_DOT_CLASS[task.status],
            muted: task.status === 'done',
            ...(task.priority !== 'none'
              ? {
                  badgeLabel: getTaskPriorityLabel(task.priority),
                  badgeClassName: TASK_PRIORITY_BADGE_CLASS[task.priority],
                }
              : {}),
            ...(metaLabel ? { metaLabel } : {}),
          };
        });
      },
    }),
    [],
  );
}
