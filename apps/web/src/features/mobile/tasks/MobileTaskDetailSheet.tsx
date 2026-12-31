import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TASK_STATUS_ORDER,
  type ArtifactMeta,
  type TaskPriority,
  type TaskStatus,
} from '@izzy/shared';
import { Archive, ArchiveRestore, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { DatePickerButton } from '@/components/patterns/DatePickerButton';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Textarea } from '@/components/ui/textarea';
import { isLoopbackHttpUrl } from '@/features/browser/remotePreviewResolver';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  SELECTABLE_TASK_PRIORITIES,
  TASK_PRIORITY_PILL_ACTIVE_CLASS,
  TASK_STATUS_DOT_CLASS,
} from '@/features/tasks/taskVisuals';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileTaskWorkspaceTree } from './MobileTaskWorkspaceTree';

export interface MobileTaskDetailSheetProps {
  readonly taskId: string | null;
  readonly onClose: () => void;
  readonly onOpenWorkspace: (wsId: string) => void;
  readonly onOpenSession: (wsId: string, sessionId: string) => void;
  readonly onOpenArtifact: (workspaceId: string, artifactId: string) => void;
}

export function MobileTaskDetailSheet({
  taskId,
  onClose,
  onOpenWorkspace,
  onOpenSession,
  onOpenArtifact,
}: MobileTaskDetailSheetProps) {
  const nav = useWorkbenchNavigation();
  const theme = useWorkbenchStore((s) => s.theme);
  const task = useWorkbenchStore((s) => (taskId ? s.tasksById[taskId] : undefined));
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const artifactIdsByWorkspace = useWorkbenchStore((s) => s.artifactIdsByWorkspace);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const archiveTask = useWorkbenchStore((s) => s.archiveTask);
  const unarchiveTask = useWorkbenchStore((s) => s.unarchiveTask);
  const requestDeleteTask = useWorkbenchStore((s) => s.requestDeleteTask);
  const confirmDeleteTask = useWorkbenchStore((s) => s.confirmDeleteTask);
  const cancelDeleteTask = useWorkbenchStore((s) => s.cancelDeleteTask);
  const ensureTaskWorkspaceArtifacts = useWorkbenchStore((s) => s.ensureTaskWorkspaceArtifacts);

  const [prevTaskId, setPrevTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  if (taskId !== prevTaskId) {
    setPrevTaskId(taskId);
    setEditingTitle(false);
    setEditingDesc(false);
    setTitleDraft(task?.title ?? '');
    setDescDraft(task?.description ?? '');
  }

  useEffect(() => {
    if (taskId) {
      void ensureTaskWorkspaceArtifacts(taskId);
    }
  }, [taskId, ensureTaskWorkspaceArtifacts]);

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle]);

  const linkedArtifacts = useMemo(() => {
    if (!task) return [] as ArtifactMeta[];
    const items: ArtifactMeta[] = [];
    for (const wsId of task.workspaceIds) {
      for (const artId of artifactIdsByWorkspace[wsId] ?? []) {
        const art = artifactsById[artId];
        if (art) items.push(art);
      }
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [artifactIdsByWorkspace, artifactsById, task]);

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

  const primaryWorkspaceId = task?.workspaceIds[0];
  const handleOpenUrl = useCallback(
    (url: string) => {
      if (isLoopbackHttpUrl(url)) onClose();
      nav.openUrl(url, primaryWorkspaceId ? { workspaceId: primaryWorkspaceId } : undefined);
    },
    [nav, onClose, primaryWorkspaceId],
  );

  return (
    <>
      <MobileBottomSheet open={Boolean(task)} title="任务详情" onClose={onClose}>
        {task ? (
          <div className="flex flex-col gap-3">
            {editingTitle ? (
              <Input
                ref={titleInputRef}
                type="text"
                aria-label="任务标题"
                enterKeyHint="done"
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
                className="h-10 rounded-xl px-3 text-[16px] font-semibold"
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setTitleDraft(task.title);
                  setEditingTitle(true);
                }}
                className="flex h-auto w-full items-start justify-start rounded-xl px-1.5 py-1 text-left whitespace-normal hover:bg-accent/60 active:translate-y-0"
              >
                <h2 className="min-w-0 text-[16px] leading-snug font-semibold tracking-tight text-foreground">
                  <span>{task.title}</span>
                  <Pencil
                    aria-hidden="true"
                    className="ml-1.5 inline-block size-3.5 align-[-2px] text-muted-foreground/70"
                  />
                </h2>
              </Button>
            )}

            <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-card">
              <div className="flex items-start gap-3 px-3.5 py-3">
                <span className="w-[62px] shrink-0 pt-0.5 text-[12.5px] font-medium text-muted-foreground">
                  状态
                </span>
                <RadioGroup
                  value={task.status}
                  onValueChange={(value) => {
                    if (value !== task.status) {
                      void updateTask(task.id, { status: value as TaskStatus });
                    }
                  }}
                  aria-label="任务状态"
                  className="grid flex-1 grid-cols-2 gap-x-3 gap-y-2"
                >
                  {TASK_STATUS_ORDER.map((status) => {
                    const id = `m-task-status-${task.id}-${status}`;
                    return (
                      <label
                        key={status}
                        htmlFor={id}
                        className="inline-flex cursor-pointer items-center gap-1.5 py-0.5 text-[12.5px] text-foreground select-none"
                      >
                        <RadioGroupItem value={status} id={id} />
                        <span
                          aria-hidden="true"
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            TASK_STATUS_DOT_CLASS[status],
                          )}
                        />
                        <span>{getTaskStatusLabel(status)}</span>
                      </label>
                    );
                  })}
                </RadioGroup>
              </div>

              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="w-[62px] shrink-0 text-[12.5px] font-medium text-muted-foreground">
                  优先级
                </span>
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label="优先级"
                >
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
                          'h-8 rounded-full px-3 text-[12px]',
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
              </div>

              <div className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="w-[62px] shrink-0 text-[12.5px] font-medium text-muted-foreground">
                  截止日期
                </span>
                <DatePickerButton
                  value={task.dueDate ?? null}
                  onChange={(dueDate) => void updateTask(task.id, { dueDate })}
                  size="sm"
                  ariaLabel="截止日期"
                  clearAriaLabel="清除截止日期"
                />
              </div>
            </div>

            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11.5px] font-medium text-muted-foreground">描述</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    if (editingDesc) {
                      commitDescription();
                    } else {
                      setDescDraft(task.description);
                      setEditingDesc(true);
                    }
                  }}
                  className="h-7 rounded-lg px-2 text-[11.5px] text-primary-text"
                >
                  {editingDesc ? '保存' : '编辑'}
                </Button>
              </div>
              {editingDesc ? (
                <Textarea
                  value={descDraft}
                  rows={4}
                  onChange={(e) => setDescDraft(e.target.value)}
                  onBlur={commitDescription}
                  placeholder="支持 Markdown..."
                  className="rounded-2xl bg-card text-[16px]"
                />
              ) : task.description.trim() ? (
                <div className="rounded-2xl border border-border/80 bg-card p-3.5 shadow-card">
                  <MarkdownProse
                    content={task.description}
                    theme={theme}
                    onOpenUrl={handleOpenUrl}
                    onOpenExternalUrl={openExternalUrl}
                  />
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDescDraft('');
                    setEditingDesc(true);
                  }}
                  className="h-10 w-full justify-start rounded-2xl border-dashed bg-card/50 px-3.5 text-[12.5px] font-normal text-muted-foreground"
                >
                  添加描述...
                </Button>
              )}
            </section>

            <MobileTaskWorkspaceTree
              task={task}
              onOpenWorkspace={(wsId) => {
                onClose();
                onOpenWorkspace(wsId);
              }}
              onOpenSession={(wsId, sesId) => {
                onClose();
                onOpenSession(wsId, sesId);
              }}
            />

            {linkedArtifacts.length > 0 ? (
              <section className="flex flex-col gap-1.5">
                <span className="px-1 text-[11.5px] font-medium text-muted-foreground">
                  关联产物 ({linkedArtifacts.length})
                </span>
                <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-card">
                  {linkedArtifacts.slice(0, 6).map((art) => (
                    <Button
                      key={art.id}
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        onClose();
                        onOpenArtifact(art.workspaceId, art.id);
                      }}
                      className="flex h-10 w-full items-center justify-between gap-2 rounded-none px-3 text-left font-normal"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <ArtifactTypeIcon kind={art.kind} className="size-3.5 shrink-0" />
                        <span className="truncate text-[13px] text-foreground">{art.title}</span>
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </Button>
                  ))}
                </div>
              </section>
            ) : null}

            <div className="flex items-center gap-2 pt-1">
              {task.archivedAt ? (
                <Button
                  type="button"
                  variant="surface"
                  onClick={() => {
                    void unarchiveTask(task.id);
                    onClose();
                  }}
                  className="h-10 flex-1 gap-1.5 rounded-xl text-[13px]"
                >
                  <ArchiveRestore className="size-4" />
                  <span>恢复</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="surface"
                  onClick={() => {
                    void archiveTask(task.id);
                    onClose();
                  }}
                  className="h-10 flex-1 gap-1.5 rounded-xl text-[13px]"
                >
                  <Archive className="size-4" />
                  <span>归档</span>
                </Button>
              )}
              <Button
                type="button"
                variant="destructive-soft"
                onClick={() => {
                  requestDeleteTask(task.id);
                  setDeleteConfirmOpen(true);
                }}
                className="h-10 gap-1.5 rounded-xl px-4 text-[13px]"
              >
                <Trash2 className="size-4" />
                <span>删除</span>
              </Button>
            </div>
          </div>
        ) : null}
      </MobileBottomSheet>

      <AlertDialog
        open={deleteConfirmOpen}
        onOpenChange={(next) => {
          setDeleteConfirmOpen(next);
          if (!next) cancelDeleteTask();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除任务？</AlertDialogTitle>
            <AlertDialogDescription>此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={cancelDeleteTask}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDeleteConfirmOpen(false);
                void confirmDeleteTask().then((ok) => {
                  if (ok) onClose();
                });
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
