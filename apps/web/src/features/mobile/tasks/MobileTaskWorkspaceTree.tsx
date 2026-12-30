import { useState } from 'react';
import type { Session, Task, Workspace } from '@izzy/shared';
import {
  ArrowUpRight,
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

const EMPTY_IDS: readonly string[] = [];

function WorkspaceKindIcon({ kind }: { readonly kind: Workspace['kind'] }) {
  if (kind === 'git') return <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />;
  if (kind === 'scratch') return <Sparkles className="size-3.5 shrink-0 text-muted-foreground" />;
  return <Folder className="size-3.5 shrink-0 text-muted-foreground" />;
}

export interface MobileTaskWorkspaceTreeProps {
  readonly task: Task;
  readonly onOpenWorkspace: (wsId: string) => void;
  readonly onOpenSession: (wsId: string, sessionId: string) => void;
}

export function MobileTaskWorkspaceTree({
  task,
  onOpenWorkspace,
  onOpenSession,
}: MobileTaskWorkspaceTreeProps) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [collapsedByWs, setCollapsedByWs] = useState<Record<string, boolean>>({});

  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const linkWorkspaceToTask = useWorkbenchStore((s) => s.linkWorkspaceToTask);
  const unlinkWorkspaceFromTask = useWorkbenchStore((s) => s.unlinkWorkspaceFromTask);
  const createWorkspaceForTask = useWorkbenchStore((s) => s.createWorkspaceForTask);

  const linkedWorkspaces = task.workspaceIds
    .map((id) => workspacesById[id])
    .filter((w): w is Workspace => Boolean(w));
  const linkedSet = new Set(task.workspaceIds);
  const unlinkedWorkspaces = workspaceOrder
    .map((id) => workspacesById[id])
    .filter((w): w is Workspace => Boolean(w && w.status === 'active' && !linkedSet.has(w.id)));

  const getDirLabel = (ws: Workspace) =>
    (ws.directoryId ? directoriesById[ws.directoryId]?.name : undefined) ??
    (ws.kind === 'scratch' ? '临时项目' : '');

  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11.5px] font-medium text-muted-foreground">关联工作区</span>
        <Popover open={linkOpen} onOpenChange={setLinkOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-7 gap-1 rounded-lg px-2 text-[11.5px] text-primary-text hover:bg-primary-soft"
            >
              <Plus className="size-3.5" />
              <span>关联工作区</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 gap-1 p-1.5">
            <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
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
                      <WorkspaceKindIcon kind={ws.kind} />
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

      <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-card shadow-card">
        {linkedWorkspaces.length === 0 ? (
          <div className="px-3.5 py-3 text-[12.5px] text-muted-foreground">未关联</div>
        ) : (
          linkedWorkspaces.map((ws) => {
            const sessions = (primarySessionIdsByWorkspace[ws.id] ?? EMPTY_IDS)
              .map((id) => sessionsById[id])
              .filter((s): s is Session => Boolean(s));
            const isCollapsed = Boolean(collapsedByWs[ws.id]);
            const canToggle = sessions.length > 0;

            return (
              <div key={ws.id} className="flex flex-col">
                <div
                  role={canToggle ? 'button' : undefined}
                  tabIndex={canToggle ? 0 : undefined}
                  aria-expanded={canToggle ? !isCollapsed : undefined}
                  onClick={() => {
                    if (canToggle) setCollapsedByWs((prev) => ({ ...prev, [ws.id]: !prev[ws.id] }));
                  }}
                  onKeyDown={(e) => {
                    if (!canToggle || e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setCollapsedByWs((prev) => ({ ...prev, [ws.id]: !prev[ws.id] }));
                    }
                  }}
                  className={cn(
                    'flex min-h-10 items-center justify-between gap-2 px-2.5 py-1.5',
                    canToggle && 'cursor-pointer active:bg-secondary/60',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {canToggle ? (
                      <ChevronRight
                        className={cn(
                          'size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200',
                          !isCollapsed && 'rotate-90',
                        )}
                      />
                    ) : (
                      <span className="size-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <WorkspaceKindIcon kind={ws.kind} />
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {ws.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`跳转至工作区 ${ws.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenWorkspace(ws.id);
                      }}
                      className="size-8 text-muted-foreground hover:text-primary-text"
                    >
                      <ArrowUpRight className="size-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`取消关联 ${ws.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void unlinkWorkspaceFromTask(task.id, ws.id);
                      }}
                      className="size-8 text-muted-foreground hover:text-destructive"
                    >
                      <Unlink className="size-3.5" />
                    </Button>
                  </div>
                </div>

                {!isCollapsed && sessions.length > 0 ? (
                  <div className="flex flex-col border-t border-border/50 bg-secondary/25 py-1">
                    {sessions.map((ses) => {
                      const isWaiting = Boolean(pendingUserInputsBySession[ses.id]);
                      const isRunning = ses.status === 'running';
                      const isUnread = Boolean(unreadCompletedSessionIds[ses.id]);
                      return (
                        <Button
                          key={ses.id}
                          type="button"
                          variant="ghost"
                          onClick={() => onOpenSession(ws.id, ses.id)}
                          className="flex h-9 w-full items-center justify-start gap-2 rounded-none pr-3 pl-8 text-left text-[12.5px] font-normal"
                        >
                          {ses.kind === 'workflow_node' ? (
                            <GitCommitHorizontal
                              className={cn(
                                'size-3.5 shrink-0',
                                isWaiting
                                  ? 'text-warning'
                                  : isRunning
                                    ? 'animate-pulse text-primary'
                                    : isUnread
                                      ? 'text-success'
                                      : 'text-workflow-text',
                              )}
                            />
                          ) : isWaiting ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-warning" />
                          ) : isRunning ? (
                            <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                          ) : isUnread ? (
                            <span className="size-1.5 shrink-0 rounded-full bg-success" />
                          ) : null}
                          <span
                            className={cn(
                              'truncate',
                              ses.closedAt !== undefined
                                ? 'text-muted-foreground'
                                : 'text-secondary-foreground',
                            )}
                          >
                            {ses.title}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
