import type { Workspace } from '@izzy/shared';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderGit2,
  Plus,
  TerminalSquare,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { WorkspaceRow } from './WorkspaceRow';

export interface SidebarDirectoryGroupProps {
  label: string;
  kind: 'git' | 'dir' | 'scratch';
  workspaces: Workspace[];
  activeWorkspaceId: string;
  collapsed: boolean;
  onToggle: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: () => void;
  onRemoveDirectory?: () => void;
}

export function SidebarDirectoryGroup({
  label,
  kind,
  workspaces,
  activeWorkspaceId,
  collapsed,
  onToggle,
  onSelectWorkspace,
  onCreateWorkspace,
  onRemoveDirectory,
}: SidebarDirectoryGroupProps) {
  return (
    <Collapsible open={!collapsed} onOpenChange={() => onToggle()}>
      <div className="group/dir flex h-7 items-center justify-between gap-1 rounded-lg px-2 hover:bg-accent">
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="h-full min-w-0 flex-1 justify-start gap-1.5 px-0 py-0 text-[11.5px] font-medium text-secondary-foreground hover:bg-transparent hover:text-foreground"
          >
            {collapsed ? (
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
            )}
            {kind === 'scratch' ? (
              <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
            ) : kind === 'git' ? (
              <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{label}</span>
          </Button>
        </CollapsibleTrigger>

        <div className="flex shrink-0 items-center gap-0.5">
          {workspaces.length === 0 && onRemoveDirectory ? (
            <Button
              variant="ghost"
              size="icon-xs"
              title="移除目录"
              aria-label="移除目录"
              onClick={onRemoveDirectory}
              className="hidden size-5 text-muted-foreground hover:bg-card hover:text-foreground group-hover/dir:inline-flex"
            >
              <X className="size-3" />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon-xs"
            title="新建工作区"
            aria-label={`在 ${label} 中新建工作区`}
            onClick={onCreateWorkspace}
            className="hidden size-5 text-muted-foreground hover:bg-card hover:text-foreground group-hover/dir:inline-flex"
          >
            <Plus className="size-3" />
          </Button>
        </div>
      </div>

      <CollapsibleContent>
        {workspaces.length > 0 ? (
          <div className="mt-0.5 flex flex-col gap-0.5 pl-3">
            {workspaces.map((ws) => (
              <WorkspaceRow
                key={ws.id}
                workspace={ws}
                isSelected={ws.id === activeWorkspaceId}
                onSelect={() => onSelectWorkspace(ws.id)}
              />
            ))}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
