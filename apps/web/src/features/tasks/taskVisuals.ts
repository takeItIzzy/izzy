import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  type TaskPriority,
  type TaskRefAction,
  type TaskStatus,
} from '@izzy/shared';

export const TASK_STATUS_DOT_CLASS: Record<TaskStatus, string> = {
  todo: 'bg-muted-foreground',
  in_progress: 'bg-primary',
  review: 'bg-warning',
  done: 'bg-success',
};

export const TASK_STATUS_TEXT_CLASS: Record<TaskStatus, string> = {
  todo: 'text-muted-foreground',
  in_progress: 'text-primary-text',
  review: 'text-warning',
  done: 'text-success',
};

export const TASK_PRIORITY_BADGE_CLASS: Record<Exclude<TaskPriority, 'none'>, string> = {
  low: 'bg-info-soft text-info',
  medium: 'bg-warning-soft text-warning',
  high: 'bg-destructive-soft text-destructive',
};

export const TASK_PRIORITY_PILL_ACTIVE_CLASS: Record<Exclude<TaskPriority, 'none'>, string> = {
  low: 'border-info/40 bg-info-soft text-info',
  medium: 'border-warning/40 bg-warning-soft text-warning',
  high: 'border-destructive/40 bg-destructive-soft text-destructive',
};

export const TASK_REF_ACTION_LABELS: Record<TaskRefAction, string> = {
  created: '已创建',
  updated: '已更新',
};

export const SELECTABLE_TASK_PRIORITIES: readonly Exclude<TaskPriority, 'none'>[] = [
  'low',
  'medium',
  'high',
];

export function getTaskStatusLabel(status: TaskStatus): string {
  return TASK_STATUS_LABELS[status];
}

export function getTaskPriorityLabel(priority: TaskPriority): string {
  return TASK_PRIORITY_LABELS[priority];
}

export function todayIsoLocal(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatShortDate(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day}`;
}
