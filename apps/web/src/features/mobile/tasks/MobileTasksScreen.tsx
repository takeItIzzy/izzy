import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TASK_STATUS_ORDER, type Task, type TaskStatus } from '@izzy/shared';
import { Archive, ArrowRightLeft, Calendar, Plus, Search, X } from 'lucide-react';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  TASK_PRIORITY_BADGE_CLASS,
  TASK_STATUS_DOT_CLASS,
} from '@/features/tasks/taskVisuals';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import { MobileTaskDetailSheet } from './MobileTaskDetailSheet';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface MobileTasksScreenProps {
  readonly onOpenWorkspace: (wsId: string) => void;
  readonly onOpenSession: (wsId: string, sessionId: string) => void;
  readonly onOpenArtifact: (workspaceId: string, artifactId: string) => void;
  readonly externalTaskId?: string | null;
  readonly onExternalTaskConsumed?: () => void;
}

export function MobileTasksScreen({
  onOpenWorkspace,
  onOpenSession,
  onOpenArtifact,
  externalTaskId,
  onExternalTaskConsumed,
}: MobileTasksScreenProps) {
  const [statusTab, setStatusTab] = useState<TaskStatus>('todo');
  const [dirFilter, setDirFilter] = useState<string>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [prevExternalTaskId, setPrevExternalTaskId] = useState<string | null>(null);
  const [statusMenuTaskId, setStatusMenuTaskId] = useState<string | null>(null);
  const snapRef = useRef<HTMLDivElement>(null);
  const statusTabRef = useRef<TaskStatus>(statusTab);

  useIsomorphicLayoutEffect(() => {
    statusTabRef.current = statusTab;
  }, [statusTab]);

  useIsomorphicLayoutEffect(() => {
    if (showArchived) return;
    const el = snapRef.current;
    if (!el) return;

    const syncScrollToActiveTab = () => {
      if (el.clientWidth <= 0) return;
      const idx = TASK_STATUS_ORDER.indexOf(statusTabRef.current);
      const targetLeft = idx * el.clientWidth;
      if (Math.abs(el.scrollLeft - targetLeft) > 1) {
        el.scrollLeft = targetLeft;
      }
    };

    syncScrollToActiveTab();

    if (typeof ResizeObserver === 'undefined') return;
    let lastWidth = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return;
      lastWidth = el.clientWidth;
      syncScrollToActiveTab();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [showArchived]);

  const taskOrder = useWorkbenchStore((s) => s.taskOrder);
  const tasksById = useWorkbenchStore((s) => s.tasksById);

  if (externalTaskId && externalTaskId !== prevExternalTaskId) {
    setPrevExternalTaskId(externalTaskId);
    const task = tasksById[externalTaskId];
    if (task) {
      setShowArchived(Boolean(task.archivedAt));
      setStatusTab(task.status);
      setSelectedTaskId(task.id);
    }
  } else if (!externalTaskId && prevExternalTaskId !== null) {
    setPrevExternalTaskId(null);
  }

  useEffect(() => {
    if (externalTaskId) {
      onExternalTaskConsumed?.();
    }
  }, [externalTaskId, onExternalTaskConsumed]);
  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const createTask = useWorkbenchStore((s) => s.createTask);
  const moveTask = useWorkbenchStore((s) => s.moveTask);
  const archiveCompletedTasks = useWorkbenchStore((s) => s.archiveCompletedTasks);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return taskOrder
      .map((id) => tasksById[id])
      .filter((task): task is Task => {
        if (!task) return false;
        const isArchived = task.archivedAt !== undefined && task.archivedAt !== null;
        if (showArchived !== isArchived) return false;
        if (dirFilter !== 'all') {
          const matchesDir = task.workspaceIds.some(
            (wid) => workspacesById[wid]?.directoryId === dirFilter,
          );
          if (!matchesDir) return false;
        }
        if (
          q &&
          !task.title.toLowerCase().includes(q) &&
          !task.description.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [dirFilter, searchQuery, showArchived, taskOrder, tasksById, workspacesById]);

  const countsByStatus = useMemo(() => {
    const map: Record<TaskStatus, number> = { todo: 0, in_progress: 0, review: 0, done: 0 };
    for (const t of filteredTasks) map[t.status] += 1;
    return map;
  }, [filteredTasks]);

  const handleSelectStatusTab = (next: TaskStatus) => {
    setStatusTab(next);
    const el = snapRef.current;
    if (!el) return;
    const idx = TASK_STATUS_ORDER.indexOf(next);
    el.scrollTo({ left: idx * el.clientWidth, behavior: 'smooth' });
  };

  const handleSnapScroll = () => {
    const el = snapRef.current;
    if (!el || el.clientWidth <= 0) return;
    const idx = Math.max(
      0,
      Math.min(TASK_STATUS_ORDER.length - 1, Math.round(el.scrollLeft / el.clientWidth)),
    );
    const next = TASK_STATUS_ORDER[idx]!;
    if (next !== statusTab) setStatusTab(next);
  };

  const renderCard = (task: Task) => (
    <div
      key={task.id}
      className="flex flex-col gap-2 rounded-2xl border border-border/75 bg-card p-3 shadow-card"
    >
      <div className="flex items-start justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => setSelectedTaskId(task.id)}
          className="h-auto min-w-0 flex-1 justify-start p-0 text-left text-[13.5px] leading-snug font-medium whitespace-normal text-foreground hover:bg-transparent active:translate-y-0"
        >
          {task.title}
        </Button>
        <Popover
          open={statusMenuTaskId === task.id}
          onOpenChange={(open) => setStatusMenuTaskId(open ? task.id : null)}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="切换状态"
              className="size-8 shrink-0 text-muted-foreground"
            >
              <ArrowRightLeft className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-36 gap-0.5 p-1">
            {TASK_STATUS_ORDER.map((st) => (
              <Button
                key={st}
                type="button"
                variant={task.status === st ? 'soft' : 'ghost'}
                size="xs"
                onClick={() => {
                  void moveTask(task.id, st);
                  setStatusMenuTaskId(null);
                }}
                className="h-8 w-full justify-start gap-2 rounded-lg px-2 text-[12px]"
              >
                <span className={cn('size-1.5 rounded-full', TASK_STATUS_DOT_CLASS[st])} />
                <span>{getTaskStatusLabel(st)}</span>
              </Button>
            ))}
          </PopoverContent>
        </Popover>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {task.priority !== 'none' ? (
          <Badge
            variant="secondary"
            className={cn('h-5 px-1.5 text-[10.5px]', TASK_PRIORITY_BADGE_CLASS[task.priority])}
          >
            {getTaskPriorityLabel(task.priority)}
          </Badge>
        ) : null}
        {task.dueDate ? (
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
            <Calendar className="size-3" />
            {task.dueDate}
          </span>
        ) : null}
      </div>
    </div>
  );

  const total = Math.max(1, filteredTasks.length);
  const donePct =
    filteredTasks.length > 0 ? Math.round((countsByStatus.done / filteredTasks.length) * 100) : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-3.5">
        {searchOpen ? (
          <div className="flex flex-1 items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索任务"
                aria-label="搜索任务"
                className="h-9 rounded-xl bg-card pl-8 text-[16px]"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-circle"
              aria-label="关闭搜索"
              onClick={() => {
                setSearchQuery('');
                setSearchOpen(false);
              }}
              className="size-9"
            >
              <X className="size-4" />
            </Button>
          </div>
        ) : (
          <>
            <h1 className="text-[17px] font-semibold tracking-tight text-foreground">任务</h1>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-circle"
                aria-label="搜索"
                onClick={() => setSearchOpen(true)}
                className="size-9 text-secondary-foreground"
              >
                <Search className="size-4" />
              </Button>
              <Button
                type="button"
                variant={showArchived ? 'soft' : 'ghost'}
                size="icon-circle"
                aria-label="已归档"
                onClick={() => setShowArchived((v) => !v)}
                className="size-9 text-secondary-foreground"
              >
                <Archive className="size-4" />
              </Button>
              <Button
                type="button"
                variant="surface"
                size="icon-circle"
                aria-label="新建任务"
                onClick={() => {
                  void createTask(
                    { title: '新任务', status: statusTab },
                    { openDrawer: false },
                  ).then((created) => {
                    if (created) setSelectedTaskId(created.id);
                  });
                }}
                className="size-9 border-0 [background:var(--ds-mobile-glass-bg-elevated)] [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl"
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </>
        )}
      </header>

      <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-3.5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <Button
          type="button"
          variant={dirFilter === 'all' ? 'surface' : 'ghost'}
          size="xs"
          onClick={() => setDirFilter('all')}
          className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
        >
          全部目录
        </Button>
        {directoryOrder.map((dirId) => {
          const dir = directoriesById[dirId];
          if (!dir) return null;
          return (
            <Button
              key={dir.id}
              type="button"
              variant={dirFilter === dir.id ? 'surface' : 'ghost'}
              size="xs"
              onClick={() => setDirFilter(dir.id)}
              className="h-7 shrink-0 rounded-lg px-2.5 text-[11.5px]"
            >
              {dir.name}
            </Button>
          );
        })}
      </div>

      {showArchived ? (
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-3.5 pb-28">
          {filteredTasks.length > 0 ? (
            filteredTasks.map(renderCard)
          ) : (
            <div className="py-12 text-center text-[12.5px] text-muted-foreground">
              暂无已归档任务
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 px-3.5 pb-2">
            <MobileLiquidGlassCard tone="glass" className="mb-2.5 px-3.5 py-3">
              <div className="flex flex-col">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-[12px] font-medium text-secondary-foreground">
                      已完成
                    </span>
                    <span className="font-mono text-[17px] leading-none font-semibold tracking-tight text-foreground tabular-nums">
                      {countsByStatus.done}
                    </span>
                    <span className="font-mono text-[11.5px] text-muted-foreground tabular-nums">
                      / {filteredTasks.length}
                    </span>
                  </div>
                  <span className="font-mono text-[12px] font-semibold text-primary-text tabular-nums">
                    {donePct}%
                  </span>
                </div>
                <div className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-secondary">
                  <span
                    className="h-full bg-muted-foreground/35 motion-safe:transition-[width] motion-safe:duration-300"
                    style={{ width: `${(countsByStatus.todo / total) * 100}%` }}
                  />
                  <span
                    className="h-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
                    style={{ width: `${(countsByStatus.in_progress / total) * 100}%` }}
                  />
                  <span
                    className="h-full bg-warning motion-safe:transition-[width] motion-safe:duration-300"
                    style={{ width: `${(countsByStatus.review / total) * 100}%` }}
                  />
                  <span
                    className="h-full bg-success motion-safe:transition-[width] motion-safe:duration-300"
                    style={{ width: `${(countsByStatus.done / total) * 100}%` }}
                  />
                </div>
              </div>
            </MobileLiquidGlassCard>

            <SegmentedTabsGroup
              size="default"
              activeIndex={TASK_STATUS_ORDER.indexOf(statusTab)}
              tabCount={TASK_STATUS_ORDER.length}
              className="w-full"
              role="tablist"
              aria-label="任务状态"
            >
              {TASK_STATUS_ORDER.map((st) => (
                <SegmentedTabButton
                  key={st}
                  role="tab"
                  aria-selected={statusTab === st}
                  sliding
                  active={statusTab === st}
                  onClick={() => handleSelectStatusTab(st)}
                  className="flex-1 text-[11.5px]"
                >
                  {getTaskStatusLabel(st)}{' '}
                  <span
                    className={cn(
                      'font-mono text-[10px] tabular-nums',
                      statusTab === st ? 'text-secondary-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {countsByStatus[st]}
                  </span>
                </SegmentedTabButton>
              ))}
            </SegmentedTabsGroup>
          </div>

          <div
            ref={snapRef}
            data-mobile-tasks-snap="true"
            onScroll={handleSnapScroll}
            className="flex min-h-0 flex-1 overflow-x-auto overscroll-x-contain [scroll-snap-type:x_mandatory] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {TASK_STATUS_ORDER.map((st) => {
              const colTasks = filteredTasks.filter((t) => t.status === st);
              return (
                <div
                  key={st}
                  data-task-status-panel={st}
                  className="flex w-full shrink-0 flex-col gap-2 overflow-y-auto overscroll-y-contain px-3.5 pt-1 pb-28 [scroll-snap-align:start]"
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[12px] font-medium text-muted-foreground">
                      {getTaskStatusLabel(st)} · {colTasks.length}
                    </span>
                    {st === 'done' && colTasks.length > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => void archiveCompletedTasks()}
                        className="h-7 gap-1 rounded-lg px-2 text-[11.5px] text-muted-foreground"
                      >
                        <Archive className="size-3.5" />
                        <span>归档已完成</span>
                      </Button>
                    ) : null}
                  </div>
                  {colTasks.length > 0 ? (
                    colTasks.map(renderCard)
                  ) : (
                    <div className="py-10 text-center text-[12.5px] text-muted-foreground">
                      暂无任务
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <MobileTaskDetailSheet
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onOpenWorkspace={onOpenWorkspace}
        onOpenSession={onOpenSession}
        onOpenArtifact={onOpenArtifact}
      />
    </div>
  );
}
