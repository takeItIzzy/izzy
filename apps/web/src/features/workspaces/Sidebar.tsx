import { useMemo, useState } from 'react';
import type { Workspace } from '@izzy/shared';
import { ChevronDown, ChevronRight, Moon, PanelLeftClose, Sun } from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { requestMainComposerFocus } from '@/features/chat/composerFocusSignal';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { SidebarPairingButton } from '@/features/pairing/SidebarPairingButton';
import { SidebarShaderBadges } from './badges/SidebarShaderBadges';
import { SidebarDirectoryGroup } from './SidebarDirectoryGroup';
import { WorkspaceRow } from './WorkspaceRow';
import { WorktreeQuotaPopover } from './WorktreeQuotaPopover';

export function Sidebar() {
  const [archivedExpanded, setArchivedExpanded] = useState(false);

  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const mainView = useWorkbenchStore((s) => s.mainView);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const theme = useWorkbenchStore((s) => s.theme);
  const scratchCollapsed = useWorkbenchStore((s) => s.scratchCollapsed);
  const toggleTheme = useWorkbenchStore((s) => s.toggleTheme);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const toggleScratchCollapsed = useWorkbenchStore((s) => s.toggleScratchCollapsed);
  const toggleDirectoryCollapsed = useWorkbenchStore((s) => s.toggleDirectoryCollapsed);
  const selectWorkspace = useWorkbenchStore((s) => s.selectWorkspace);
  const openDraftComposer = useWorkbenchStore((s) => s.openDraftComposer);
  const removeDirectory = useWorkbenchStore((s) => s.removeDirectory);

  const { activeList, archivedList, scratchList, pendingOptimisticRow, pendingDirName } =
    useMemo(() => {
      const active: Workspace[] = [];
      const archived: Workspace[] = [];
      const scratch: Workspace[] = [];
      for (const id of workspaceOrder) {
        const ws = workspacesById[id];
        if (!ws) continue;
        if (ws.status === 'active') {
          active.push(ws);
          if (ws.directoryId === null) scratch.push(ws);
        } else {
          archived.push(ws);
        }
      }
      let optimistic: Workspace | null = null;
      let pendingDir: string | null = null;
      if (workspaceCreationJob && workspaceCreationJob.workspaceId === null) {
        const targetDir = workspaceCreationJob.rollback.directoryId
          ? directoriesById[workspaceCreationJob.rollback.directoryId]
          : undefined;
        const pendingPath = !targetDir
          ? workspaceCreationJob.rollback.pendingDirectoryPath
          : undefined;
        optimistic = {
          id: '__provisioning__',
          directoryId: targetDir?.id ?? null,
          primarySessionId: '__provisioning__',
          activeSessionId: '__provisioning__',
          title: '新工作区',
          kind: targetDir
            ? targetDir.kind === 'git'
              ? 'git'
              : 'dir'
            : pendingPath
              ? 'dir'
              : 'scratch',
          status: 'active',
          sourcePath: targetDir?.path ?? pendingPath ?? '',
          worktreeState: 'none',
          dirtyFilesCount: 0,
          unreferencedCommits: 0,
          lastUsedAt: workspaceCreationJob.startedAt,
          createdAt: workspaceCreationJob.startedAt,
        };
        if (targetDir) {
          active.push(optimistic);
        } else if (pendingPath) {
          pendingDir = pendingPath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || '新目录';
        } else {
          scratch.push(optimistic);
        }
      }
      return {
        activeList: active,
        archivedList: archived,
        scratchList: scratch,
        pendingOptimisticRow: optimistic,
        pendingDirName: pendingDir,
      };
    }, [directoriesById, workspaceCreationJob, workspaceOrder, workspacesById]);

  const effectiveActiveWorkspaceId =
    mainView !== 'workspace'
      ? ''
      : pendingOptimisticRow && activeWorkspaceId === null
        ? pendingOptimisticRow.id
        : (activeWorkspaceId ?? '');
  const handleSidebarSelectWorkspace = (wsId: string) => {
    if (wsId === '__provisioning__') {
      openDraftComposer();
      return;
    }
    void selectWorkspace(wsId);
  };
  const handleCreateWorkspace = (directoryId?: string | null) => {
    openDraftComposer(directoryId);
    requestMainComposerFocus();
  };

  const isDesktop = getDesktopBridge() !== null;

  return (
    <aside className="flex h-full w-[248px] shrink-0 flex-col bg-transparent select-none">
      {/* Brand + Collapse */}
      <div
        className={cn(
          'flex h-11 shrink-0 items-center justify-between px-2.5',
          isDesktop && 'desktop-drag pl-[74px]',
        )}
      >
        <div className="flex items-center gap-2">
          <img src="./izzy-logo.svg" alt="Izzy" className="size-5 shrink-0" />
          <span className="text-[13px] font-semibold tracking-tight text-foreground">Izzy</span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          title="收起侧边栏"
          aria-label="收起侧边栏"
          onClick={toggleSidebar}
          className="text-secondary-foreground hover:text-foreground"
        >
          <PanelLeftClose className="size-4" />
        </Button>
      </div>

      <SidebarShaderBadges />

      {/* Scrollable Directory-Grouped Workspaces */}
      <div className="flex-1 overflow-y-auto px-1.5 py-1">
        <div className="flex flex-col gap-2">
          {directoryOrder.map((dirId) => {
            const dir = directoriesById[dirId];
            if (!dir) return null;
            return (
              <SidebarDirectoryGroup
                key={dir.id}
                label={dir.name}
                kind={dir.kind === 'git' ? 'git' : 'dir'}
                workspaces={activeList.filter((w) => w.directoryId === dir.id)}
                activeWorkspaceId={effectiveActiveWorkspaceId}
                collapsed={dir.collapsed}
                onToggle={() => void toggleDirectoryCollapsed(dir.id)}
                onSelectWorkspace={handleSidebarSelectWorkspace}
                onRemoveDirectory={() => void removeDirectory(dir.id)}
                onCreateWorkspace={() => handleCreateWorkspace(dir.id)}
              />
            );
          })}

          {pendingOptimisticRow && pendingDirName ? (
            <SidebarDirectoryGroup
              label={pendingDirName}
              kind="dir"
              workspaces={[pendingOptimisticRow]}
              activeWorkspaceId={effectiveActiveWorkspaceId}
              collapsed={false}
              onToggle={() => {}}
              onSelectWorkspace={handleSidebarSelectWorkspace}
              onCreateWorkspace={() => handleCreateWorkspace()}
            />
          ) : null}

          <SidebarDirectoryGroup
            label="临时项目"
            kind="scratch"
            workspaces={scratchList}
            activeWorkspaceId={effectiveActiveWorkspaceId}
            collapsed={scratchCollapsed}
            onToggle={toggleScratchCollapsed}
            onSelectWorkspace={handleSidebarSelectWorkspace}
            onCreateWorkspace={() => handleCreateWorkspace(null)}
          />
        </div>

        {/* Unified Bottom Archived List */}
        {archivedList.length > 0 ? (
          <Collapsible open={archivedExpanded} onOpenChange={setArchivedExpanded} className="mt-4">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                className="h-7 w-full justify-start gap-1 rounded-lg px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-secondary-foreground"
              >
                {archivedExpanded ? (
                  <ChevronDown className="size-3" />
                ) : (
                  <ChevronRight className="size-3" />
                )}
                已归档
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent>
              <div className="mt-0.5 flex flex-col gap-0.5">
                {archivedList.map((ws) => {
                  const dirLabel =
                    (ws.directoryId ? directoriesById[ws.directoryId]?.name : undefined) ??
                    (ws.kind === 'scratch'
                      ? '临时项目'
                      : (ws.sourcePath.replace(/\/+$/, '').split('/').filter(Boolean).pop() ?? ''));
                  return (
                    <WorkspaceRow
                      key={ws.id}
                      workspace={ws}
                      isSelected={mainView === 'workspace' && ws.id === activeWorkspaceId}
                      directoryLabel={dirLabel}
                      onSelect={() => void selectWorkspace(ws.id)}
                    />
                  );
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </div>

      {/* Footer: Worktree Quota + Pairing + Theme Toggle */}
      <div className="flex shrink-0 items-center justify-between px-2 pt-1.5 pb-1">
        <WorktreeQuotaPopover />
        <div className="flex items-center gap-1.5">
          <SidebarPairingButton />
          <ShellCapsuleButton
            onClick={toggleTheme}
            title={theme === 'dark' ? '亮色模式' : '深色模式'}
            aria-label={theme === 'dark' ? '切换到亮色模式' : '切换到深色模式'}
          >
            {theme === 'dark' ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </ShellCapsuleButton>
        </div>
      </div>
    </aside>
  );
}
