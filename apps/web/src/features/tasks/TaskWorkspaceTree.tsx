import { useState } from 'react';
import type { Task, Workspace } from '@izzy/shared';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderGit2,
  GitCommitHorizontal,
  Plus,
  Sparkles,
  Unlink,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { getTaskLinkedWorkspaces, getTaskProjectedSessions } from './taskSelectors';

export interface TaskWorkspaceTreeProps {
  task: Task;
}

function WorkspaceIcon({ kind }: { kind: Workspace['kind'] }) {
  if (kind === 'git') return <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />;
  if (kind === 'scratch') return <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />;
  return <Folder className="size-3.5 shrink-0 text-muted-foreground" />;
}

export function TaskWorkspaceTree({ task }: TaskWorkspaceTreeProps) {
  const [linkOpen, setLinkOpen] = useState(false);

  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const collapsedTaskWorkspaces = useWorkbenchStore((s) => s.collapsedTaskWorkspaces);
  const toggleTaskWorkspaceCollapsed = useWorkbenchStore((s) => s.toggleTaskWorkspaceCollapsed);
  const linkWorkspaceToTask = useWorkbenchStore((s) => s.linkWorkspaceToTask);
  const unlinkWorkspaceFromTask = useWorkbenchStore((s) => s.unlinkWorkspaceFromTask);
  const createWorkspaceForTask = useWorkbenchStore((s) => s.createWorkspaceForTask);
  const jumpToWorkspaceFromTask = useWorkbenchStore((s) => s.jumpToWorkspaceFromTask);
  const jumpToSessionFromTask = useWorkbenchStore((s) => s.jumpToSessionFromTask);

  const linkedWorkspaces = getTaskLinkedWorkspaces(task, workspacesById);
  const linkedSet = new Set(task.workspaceIds);
  const unlinkedWorkspaces = workspaceOrder
    .map((id) => workspacesById[id])
    .filter((ws): ws is Workspace =>
      Boolean(ws && ws.status === 'active' && !linkedSet.has(ws.id)),
    );

  const getDirLabel = (ws: Workspace) =>
    (ws.directoryId ? directoriesById[ws.directoryId]?.name : undefined) ??
    (ws.kind === 'scratch' ? '临时项目' : '');

  return (
    <section className="flex flex-col gap-2 border-b border-border px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-muted-foreground">关联工作区</span>

        <Popover open={linkOpen} onOpenChange={setLinkOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 gap-1 rounded-lg px-2 text-[11.5px] text-primary-text hover:bg-primary-soft"
            >
              <Plus className="size-3.5" />
              <span>关联工作区</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 gap-1 p-1.5">
            <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
              {unlinkedWorkspaces.length === 0 ? (
                <div className="px-2 py-2.5 text-center text-[11.5px] text-muted-foreground">
                  暂无可关联工作区
                </div>
              ) : (
                unlinkedWorkspaces.map((ws) => (
                  <Button
                    key={ws.id}
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      void linkWorkspaceToTask(task.id, ws.id);
                      setLinkOpen(false);
                    }}
                    className="h-8 w-full justify-between gap-2 rounded-lg px-2 text-left text-[12px] font-normal"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <WorkspaceIcon kind={ws.kind} />
                      <span className="truncate text-foreground">{ws.title}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted-foreground">
                      {getDirLabel(ws)}
                    </span>
                  </Button>
                ))
              )}
            </div>
            <Separator className="my-1" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setLinkOpen(false);
                void createWorkspaceForTask(task.id);
              }}
              className="h-8 w-full justify-start gap-1.5 rounded-lg px-2 text-[12px] font-medium text-primary-text hover:bg-primary-soft"
            >
              <Plus className="size-3.5" />
              <span>创建工作区</span>
            </Button>
          </PopoverContent>
        </Popover>
      </div>

      {linkedWorkspaces.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">未关联</p>
      ) : (
        <div className="flex flex-col divide-y divide-border/60">
          {linkedWorkspaces.map((ws) => {
            const sessions = getTaskProjectedSessions(ws.id, sessionsById);
            const isCollapsed = Boolean(collapsedTaskWorkspaces[`${task.id}:${ws.id}`]);
            const canToggle = sessions.length > 0;
            return (
              <div key={ws.id} data-task-ws-row={ws.id} className="flex flex-col py-1">
                <div
                  role={canToggle ? 'button' : undefined}
                  tabIndex={canToggle ? 0 : undefined}
                  aria-expanded={canToggle ? !isCollapsed : undefined}
                  onClick={() => {
                    if (canToggle) toggleTaskWorkspaceCollapsed(task.id, ws.id);
                  }}
                  onKeyDown={(e) => {
                    if (!canToggle || e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleTaskWorkspaceCollapsed(task.id, ws.id);
                    }
                  }}
                  className={cn(
                    'group/ws flex min-h-8 items-center justify-between gap-2 rounded-lg px-1.5 py-1 transition-colors outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
                    canToggle && 'cursor-pointer',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {canToggle ? (
                      isCollapsed ? (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                      )
                    ) : (
                      <span className="size-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <WorkspaceIcon kind={ws.kind} />
                    <span className="truncate text-[12.5px] font-medium text-foreground">
                      {ws.title}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/ws:opacity-100 focus-within:opacity-100">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`跳转至工作区 ${ws.title}`}
                      title="跳转至工作区"
                      onClick={(e) => {
                        e.stopPropagation();
                        void jumpToWorkspaceFromTask(ws.id);
                      }}
                      className="size-6 text-muted-foreground hover:text-primary-text"
                    >
                      <ArrowUpRight className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`解除关联 ${ws.title}`}
                      title="解除关联"
                      onClick={(e) => {
                        e.stopPropagation();
                        void unlinkWorkspaceFromTask(task.id, ws.id);
                      }}
                      className="size-6 text-muted-foreground hover:text-destructive"
                    >
                      <Unlink className="size-3.5" />
                    </Button>
                  </div>
                </div>

                {!isCollapsed && sessions.length > 0 ? (
                  <div className="mt-0.5 flex flex-col gap-0.5 pl-6">
                    {sessions.map((ses) => (
                      <Button
                        key={ses.id}
                        type="button"
                        variant="ghost"
                        size="xs"
                        data-task-session-row={ses.id}
                        onClick={() => void jumpToSessionFromTask(ses.id)}
                        className="h-7 w-full justify-start gap-2 rounded-lg px-2 text-left text-[12px] font-normal text-secondary-foreground hover:bg-accent hover:text-foreground"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <ArrowUpRight className="size-3 shrink-0 text-primary" />
                          {ses.kind === 'workflow_node' ? (
                            <span
                              title="工作流节点"
                              aria-label="工作流节点"
                              data-workflow-node-icon=""
                              className="inline-flex shrink-0 items-center text-workflow-text"
                            >
                              <GitCommitHorizontal className="size-3.5" />
                            </span>
                          ) : null}
                          <span className="truncate">{ses.title}</span>
                          {ses.closedAt ? (
                            <span className="shrink-0 rounded bg-secondary px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                              已关闭
                            </span>
                          ) : null}
                        </span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
