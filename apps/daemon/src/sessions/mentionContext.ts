import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  extractMentionIds,
  formatMentionsAsPlainText,
  type InlineMentionRef,
  type Task,
} from '@izzy/shared';
import type { TaskRepo } from '../db/repos/taskRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { TaskService } from '../services/taskService';

export interface ResolvedPromptMentions {
  readonly resolveInlineLabel: (ref: InlineMentionRef) => string | undefined;
  readonly contextBlocks: readonly string[];
}

export interface MentionContextResolver {
  resolveForPrompt(texts: readonly string[]): ResolvedPromptMentions;
  formatTitleText(text: string): string;
  linkTurnMentionsToWorkspace(workspaceId: string, texts: readonly string[]): void;
}

export interface TaskMentionResolverDeps {
  readonly taskRepo: TaskRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly taskService: TaskService;
}

const EMPTY_RESOLVED: ResolvedPromptMentions = {
  resolveInlineLabel: () => undefined,
  contextBlocks: [],
};

function collectTaskIds(texts: readonly string[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const text of texts) {
    for (const id of extractMentionIds(text, 'task')) {
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function formatTaskContextEntry(task: Task, workspaceRepo: WorkspaceRepo): string {
  const lines: string[] = [
    `- [${task.id}] ${task.title}`,
    `  Status: ${TASK_STATUS_LABELS[task.status]} (${task.status}) | Priority: ${TASK_PRIORITY_LABELS[task.priority]} (${task.priority})${task.dueDate ? ` | Due: ${task.dueDate}` : ''}`,
  ];
  if (task.workspaceIds.length > 0) {
    const wsLabels = task.workspaceIds.map((wsId) => {
      const ws = workspaceRepo.findById(wsId);
      return ws ? `${ws.title} (${ws.id})` : wsId;
    });
    lines.push(`  Linked Workspaces: ${wsLabels.join(', ')}`);
  }
  const desc = task.description.trim();
  if (desc) {
    lines.push('  Background:');
    for (const line of desc.split('\n')) {
      lines.push(`    ${line}`);
    }
  }
  return lines.join('\n');
}

export function createTaskMentionContextResolver(
  deps: TaskMentionResolverDeps,
): MentionContextResolver {
  return {
    resolveForPrompt(texts) {
      const taskIds = collectTaskIds(texts);
      if (taskIds.length === 0) return EMPTY_RESOLVED;
      const taskMap = deps.taskRepo.findByIds(taskIds);
      const orderedTasks = taskIds
        .map((id) => taskMap.get(id))
        .filter((t): t is Task => Boolean(t));
      if (orderedTasks.length === 0) return EMPTY_RESOLVED;

      const block = [
        '[Referenced Izzy Tasks]',
        ...orderedTasks.map((task) => formatTaskContextEntry(task, deps.workspaceRepo)),
      ].join('\n');

      return {
        resolveInlineLabel: (ref) => {
          if (ref.kind !== 'task') return undefined;
          const task = taskMap.get(ref.id);
          return task ? `「${task.title}」(${task.id})` : undefined;
        },
        contextBlocks: [block],
      };
    },

    formatTitleText(text) {
      const taskIds = extractMentionIds(text, 'task');
      if (taskIds.length === 0) return text;
      const taskMap = deps.taskRepo.findByIds(taskIds);
      return formatMentionsAsPlainText(text, (ref) => {
        if (ref.kind !== 'task') return undefined;
        return taskMap.get(ref.id)?.title;
      });
    },

    linkTurnMentionsToWorkspace(workspaceId, texts) {
      const taskIds = collectTaskIds(texts);
      if (taskIds.length === 0) return;
      const taskMap = deps.taskRepo.findByIds(taskIds);
      for (const id of taskIds) {
        const task = taskMap.get(id);
        if (!task || task.workspaceIds.includes(workspaceId)) continue;
        try {
          deps.taskService.linkWorkspace(task.id, workspaceId);
        } catch {
          /* ignore concurrent task or workspace removal */
        }
      }
    },
  };
}

export function createCompositeMentionContextResolver(
  resolvers: readonly MentionContextResolver[],
): MentionContextResolver {
  return {
    resolveForPrompt(texts) {
      const resolved = resolvers.map((r) => r.resolveForPrompt(texts));
      const contextBlocks = resolved.flatMap((item) => item.contextBlocks);
      if (contextBlocks.length === 0) return EMPTY_RESOLVED;
      return {
        resolveInlineLabel: (ref) => {
          for (const item of resolved) {
            const label = item.resolveInlineLabel(ref);
            if (label !== undefined) return label;
          }
          return undefined;
        },
        contextBlocks,
      };
    },

    formatTitleText(text) {
      return resolvers.reduce((acc, resolver) => resolver.formatTitleText(acc), text);
    },

    linkTurnMentionsToWorkspace(workspaceId, texts) {
      for (const resolver of resolvers) {
        resolver.linkTurnMentionsToWorkspace(workspaceId, texts);
      }
    },
  };
}
