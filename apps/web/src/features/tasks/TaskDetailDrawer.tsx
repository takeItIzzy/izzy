import { useEffect, useMemo, useRef, useState } from 'react';
import {
  TASK_STATUS_ORDER,
  type ArtifactMeta,
  type TaskPriority,
  type TaskStatus,
} from '@izzy/shared';
import { Archive, ArchiveRestore, Trash2, X } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { DatePickerButton } from '@/components/patterns/DatePickerButton';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { StackedDrawerStage } from '@/components/patterns/StackedDrawerStage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { ArtifactStackedPreviewSheet } from '@/features/artifacts/ArtifactStackedPreviewSheet';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { TaskArtifactList } from './TaskArtifactList';
import { getTaskLinkedWorkspaces, getTaskProjectedArtifacts } from './taskSelectors';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  SELECTABLE_TASK_PRIORITIES,
  TASK_PRIORITY_PILL_ACTIVE_CLASS,
  TASK_STATUS_DOT_CLASS,
} from './taskVisuals';
import { TaskWorkspaceTree } from './TaskWorkspaceTree';

export function TaskDetailDrawer() {
  const { isDesktop, needsTrafficLightInset } = useRightDrawerShell();
  const theme = useWorkbenchStore((s) => s.theme);
  const activeTaskId = useWorkbenchStore((s) => s.activeTaskId);
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const artifactIdsByWorkspace = useWorkbenchStore((s) => s.artifactIdsByWorkspace);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const stackedArtifactId = useWorkbenchStore((s) => s.stackedArtifactId);
  const closeTaskDrawer = useWorkbenchStore((s) => s.closeTaskDrawer);
  const openStackedArtifact = useWorkbenchStore((s) => s.openStackedArtifact);
  const closeStackedArtifact = useWorkbenchStore((s) => s.closeStackedArtifact);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const archiveTask = useWorkbenchStore((s) => s.archiveTask);
  const unarchiveTask = useWorkbenchStore((s) => s.unarchiveTask);
  const requestDeleteTask = useWorkbenchStore((s) => s.requestDeleteTask);
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const jumpToSessionFromTask = useWorkbenchStore((s) => s.jumpToSessionFromTask);

  const liveTask = activeTaskId ? (tasksById[activeTaskId] ?? null) : null;
  const [lastTask, setLastTask] = useState(liveTask);
  if (liveTask && liveTask !== lastTask) {
    setLastTask(liveTask);
  }
  const task = liveTask ?? (rightDrawerMode === 'closed' ? lastTask : null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);

  const [prevTaskId, setPrevTaskId] = useState<string | null>(activeTaskId);
  const [lastStacked, setLastStacked] = useState<{
    artifact: ArtifactMeta;
    workspaceTitle?: string;
  } | null>(null);
  const switchedTask = activeTaskId !== prevTaskId;
  if (switchedTask) {
    setPrevTaskId(activeTaskId);
    setEditingDesc(false);
    setLastStacked(null);
    if (task && task.title === '新任务') {
      setTitleDraft(task.title);
      setEditingTitle(true);
    } else {
      setEditingTitle(false);
    }
  }

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle, activeTaskId]);

  const linkedWorkspaceCount = useMemo(
    () => (task ? getTaskLinkedWorkspaces(task, workspacesById).length : 0),
    [task, workspacesById],
  );

  const projectedArtifacts = useMemo(() => {
    if (!task) return [];
    return getTaskProjectedArtifacts(task, workspacesById, artifactIdsByWorkspace, artifactsById);
  }, [task, workspacesById, artifactIdsByWorkspace, artifactsById]);

  const orderedArtifacts = useMemo(
    () => projectedArtifacts.map((p) => p.artifact),
    [projectedArtifacts],
  );

  const stackedProjected = stackedArtifactId
    ? (projectedArtifacts.find((p) => p.artifact.id === stackedArtifactId) ?? null)
    : null;
  const stackedArtifact =
    stackedProjected?.artifact ??
    (stackedArtifactId ? (artifactsById[stackedArtifactId] ?? null) : null);

  if (
    !switchedTask &&
    stackedArtifact &&
    (lastStacked?.artifact !== stackedArtifact ||
      lastStacked?.workspaceTitle !== stackedProjected?.workspaceTitle)
  ) {
    setLastStacked({
      artifact: stackedArtifact,
      workspaceTitle: stackedProjected?.workspaceTitle,
    });
  }
  const renderedStacked = stackedArtifact
    ? { artifact: stackedArtifact, workspaceTitle: stackedProjected?.workspaceTitle }
    : switchedTask
      ? null
      : lastStacked;

  const commitTitle = () => {
    if (task) {
      const next = titleDraft.trim();
      if (next && next !== task.title) {
        void updateTask(task.id, { title: next });
      }
    }
    setEditingTitle(false);
  };

  const commitDescription = () => {
    if (task && descDraft !== task.description) {
      void updateTask(task.id, { description: descDraft });
    }
    setEditingDesc(false);
  };

  const baseContent = task ? (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-task-detail-drawer={task.id}>
      <div
        className={cn(
          'flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2',
          isDesktop &&
            'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          needsTrafficLightInset && 'pl-[74px]',
        )}
      >
        <div className="flex min-w-0 items-center gap-1">
          <RightDrawerExpandButton
            className={stackedArtifact ? 'pointer-events-none opacity-0' : undefined}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() =>
              void (task.archivedAt === null ? archiveTask(task.id) : unarchiveTask(task.id))
            }
            className="gap-1 text-xs text-secondary-foreground hover:text-foreground"
          >
            {task.archivedAt === null ? (
              <>
                <Archive className="size-3.5" />
                <span>归档</span>
              </>
            ) : (
              <>
                <ArchiveRestore className="size-3.5" />
                <span>取消归档</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="删除任务"
            title="删除任务"
            onClick={() => requestDeleteTask(task.id)}
            className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭任务详情"
            onClick={closeTaskDrawer}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        <div className="border-b border-border px-4 py-3">
          {editingTitle ? (
            <Input
              ref={titleInputRef}
              type="text"
              aria-label="任务标题"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitTitle();
                } else if (e.key === 'Escape') {
                  setEditingTitle(false);
                }
              }}
              className="h-9 px-2.5 text-[15px] font-semibold"
            />
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setTitleDraft(task.title);
                setEditingTitle(true);
              }}
              className="h-auto w-full justify-start rounded-lg px-1.5 py-1 text-left whitespace-normal hover:bg-accent"
            >
              <h2 className="text-[15px] leading-snug font-semibold text-foreground">
                {task.title}
              </h2>
            </Button>
          )}
        </div>

        <div className="grid grid-cols-[56px_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 border-b border-border px-4 py-3 text-[12px]">
          <span className="pt-1 text-muted-foreground">状态</span>
          <RadioGroup
            value={task.status}
            onValueChange={(value) => {
              if (value !== task.status) {
                void updateTask(task.id, { status: value as TaskStatus });
              }
            }}
            aria-label="任务状态"
            className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5"
          >
            {TASK_STATUS_ORDER.map((status) => {
              const id = `task-status-${task.id}-${status}`;
              return (
                <label
                  key={status}
                  htmlFor={id}
                  className="inline-flex cursor-pointer items-center gap-1.5 py-0.5 text-[12px] text-foreground select-none"
                >
                  <RadioGroupItem value={status} id={id} />
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 rounded-full', TASK_STATUS_DOT_CLASS[status])}
                  />
                  <span>{getTaskStatusLabel(status)}</span>
                </label>
              );
            })}
          </RadioGroup>

          <span className="pt-1 text-muted-foreground">优先级</span>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="优先级">
            {SELECTABLE_TASK_PRIORITIES.map((priority) => {
              const active = task.priority === priority;
              const nextPriority: TaskPriority = active ? 'none' : priority;
              return (
                <Button
                  key={priority}
                  type="button"
                  variant="outline"
                  size="xs"
                  aria-pressed={active}
                  onClick={() => void updateTask(task.id, { priority: nextPriority })}
                  className={cn(
                    'h-6 rounded-full px-2.5 text-[11.5px]',
                    active
                      ? TASK_PRIORITY_PILL_ACTIVE_CLASS[priority]
                      : 'border-border bg-transparent text-secondary-foreground hover:text-foreground',
                  )}
                >
                  {getTaskPriorityLabel(priority)}
                </Button>
              );
            })}
          </div>

          <span className="pt-1 text-muted-foreground">截止日期</span>
          <DatePickerButton
            value={task.dueDate}
            onChange={(dueDate) => void updateTask(task.id, { dueDate })}
            size="sm"
            align="start"
            ariaLabel="截止日期"
            clearAriaLabel="清除截止日期"
          />
        </div>

        <section className="flex flex-col gap-2 border-b border-border px-4 py-3">
          <span className="text-[11.5px] font-medium text-muted-foreground">描述</span>
          {editingDesc ? (
            <Textarea
              autoFocus
              aria-label="任务描述"
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              onBlur={commitDescription}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  commitDescription();
                } else if (e.key === 'Escape') {
                  setEditingDesc(false);
                }
              }}
              className="min-h-[96px] text-[12.5px] leading-relaxed"
            />
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                setDescDraft(task.description);
                setEditingDesc(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setDescDraft(task.description);
                  setEditingDesc(true);
                }
              }}
              className="min-h-[44px] cursor-text rounded-lg px-1.5 py-1 transition-colors outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {task.description.trim() ? (
                <MarkdownProse
                  content={task.description}
                  theme={theme}
                  onOpenUrl={openUrlInBrowser}
                  onOpenExternalUrl={openExternalUrl}
                />
              ) : (
                <span className="text-[12px] text-muted-foreground">添加描述...</span>
              )}
            </div>
          )}
        </section>

        <TaskWorkspaceTree task={task} />
        <TaskArtifactList
          projectedArtifacts={projectedArtifacts}
          linkedWorkspaceCount={linkedWorkspaceCount}
          isVisible={rightDrawerMode === 'task'}
          onOpenArtifact={openStackedArtifact}
        />
      </div>
    </div>
  ) : (
    <div className="flex h-full items-center justify-center p-6 text-[12.5px] text-muted-foreground">
      未选择任务
    </div>
  );

  const isPreviewActive = rightDrawerMode === 'task' && Boolean(task && stackedArtifact);

  return (
    <StackedDrawerStage
      base={baseContent}
      stacked={
        renderedStacked ? (
          <ArtifactStackedPreviewSheet
            artifact={renderedStacked.artifact}
            orderedArtifacts={orderedArtifacts}
            backLabel="返回任务详情"
            subtitle={linkedWorkspaceCount > 1 ? renderedStacked.workspaceTitle : undefined}
            isActive={isPreviewActive}
            onSelectArtifact={openStackedArtifact}
            onBack={closeStackedArtifact}
            onJumpSession={(_wsId, sessionId) => void jumpToSessionFromTask(sessionId)}
          />
        ) : null
      }
      stackedOpen={Boolean(task && stackedArtifact)}
      active={rightDrawerMode === 'task'}
      onCloseStacked={closeStackedArtifact}
    />
  );
}
