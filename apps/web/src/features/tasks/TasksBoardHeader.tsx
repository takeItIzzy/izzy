import { Archive, PanelLeftOpen, Plus, Search, X } from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function TasksBoardHeader() {
  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const taskDirectoryFilter = useWorkbenchStore((s) => s.taskDirectoryFilter);
  const setTaskDirectoryFilter = useWorkbenchStore((s) => s.setTaskDirectoryFilter);
  const taskSearchQuery = useWorkbenchStore((s) => s.taskSearchQuery);
  const setTaskSearchQuery = useWorkbenchStore((s) => s.setTaskSearchQuery);
  const showArchivedTasks = useWorkbenchStore((s) => s.showArchivedTasks);
  const setShowArchivedTasks = useWorkbenchStore((s) => s.setShowArchivedTasks);
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const taskOrder = useWorkbenchStore((s) => s.taskOrder);
  const createTask = useWorkbenchStore((s) => s.createTask);

  let archivedCount = 0;
  for (const id of taskOrder) {
    if (tasksById[id]?.archivedAt !== null && tasksById[id]?.archivedAt !== undefined) {
      archivedCount += 1;
    }
  }

  const isDesktop = getDesktopBridge() !== null;

  return (
    <header
      className={cn(
        'flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4',
        isDesktop &&
          'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
        isDesktop && !sidebarOpen && 'pl-[74px]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
        {!sidebarOpen ? (
          <Button
            variant="ghost"
            size="icon-sm"
            title="展开侧边栏"
            aria-label="展开侧边栏"
            onClick={toggleSidebar}
            className="desktop-no-drag shrink-0 text-secondary-foreground hover:text-foreground"
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        ) : null}

        <h1 className="shrink-0 text-[13.5px] font-semibold text-foreground">任务</h1>

        <div className="desktop-no-drag flex min-w-0 flex-1 items-center gap-2">
          <Select value={taskDirectoryFilter} onValueChange={setTaskDirectoryFilter}>
            <SelectTrigger size="sm" aria-label="按目录筛选" className="w-36 shrink-0">
              <SelectValue placeholder="全部目录" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部目录</SelectItem>
              {directoryOrder.length > 0 ? <SelectSeparator /> : null}
              {directoryOrder.map((dirId) => {
                const dir = directoriesById[dirId];
                if (!dir) return null;
                return (
                  <SelectItem key={dir.id} value={dir.id}>
                    {dir.name}
                  </SelectItem>
                );
              })}
              <SelectSeparator />
              <SelectItem value="__scratch__">临时项目</SelectItem>
              <SelectItem value="__unassigned__">未分组</SelectItem>
            </SelectContent>
          </Select>

          <div className="relative min-w-0 max-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              size="sm"
              value={taskSearchQuery}
              onChange={(e) => setTaskSearchQuery(e.target.value)}
              placeholder="搜索任务..."
              aria-label="搜索任务"
              className="pr-7 pl-8"
            />
            {taskSearchQuery ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="清除搜索"
                onClick={() => setTaskSearchQuery('')}
                className="absolute top-1/2 right-1 size-5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" />
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="desktop-no-drag flex shrink-0 items-center gap-2">
        <Button
          type="button"
          variant={showArchivedTasks ? 'soft' : 'outline'}
          size="sm"
          aria-pressed={showArchivedTasks}
          onClick={() => setShowArchivedTasks(!showArchivedTasks)}
          className={cn('gap-1.5 text-xs', showArchivedTasks && 'border-primary/20')}
        >
          <Archive className="size-3.5" />
          <span>已归档</span>
          {archivedCount > 0 ? (
            <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-secondary px-1 font-mono text-[10px] text-muted-foreground">
              {archivedCount}
            </span>
          ) : null}
        </Button>

        <Button
          type="button"
          size="sm"
          onClick={() => void createTask({ status: 'todo' }, { openDrawer: true })}
          className="gap-1.5 text-xs"
        >
          <Plus className="size-3.5" />
          <span>新建任务</span>
        </Button>
      </div>
    </header>
  );
}
