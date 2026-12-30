import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  FileBox,
  Globe,
  Loader2,
  PanelLeftOpen,
  PanelRightClose,
  Workflow,
} from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { HeaderTaskCapsule } from '@/features/tasks/HeaderTaskCapsule';
import { HeaderWorkflowCapsule } from '@/features/workflows/HeaderWorkflowCapsule';
import { resolveBrowserWorkspaceKey } from '@/store/browserStoreSlice';
import { selectWorkspaceUnreadByTargetKind } from '@/store/shareStoreSlice';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function MainHeader() {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');

  const daemonStatus = useWorkbenchStore((s) => s.daemonStatus);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const artifactIdsByWorkspace = useWorkbenchStore((s) => s.artifactIdsByWorkspace);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const draftComposer = useWorkbenchStore((s) => s.draftComposer);
  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const setRightDrawerMode = useWorkbenchStore((s) => s.setRightDrawerMode);
  const isArchiving = useWorkbenchStore((s) =>
    activeWorkspaceId ? Boolean(s.archivingWorkspaceIds[activeWorkspaceId]) : false,
  );
  const browserActivity = useWorkbenchStore((s) => {
    const key = resolveBrowserWorkspaceKey(s.activeWorkspaceId);
    return s.browserActivityByWorkspace[key];
  });
  const isBrowserAgentRunning = Boolean(browserActivity?.running);
  const unreadArtifactComments = useWorkbenchStore((s) =>
    s.activeWorkspaceId
      ? selectWorkspaceUnreadByTargetKind(s, s.activeWorkspaceId, 'artifact_html')
      : 0,
  );
  const unreadBrowserComments = useWorkbenchStore((s) =>
    s.activeWorkspaceId
      ? selectWorkspaceUnreadByTargetKind(s, s.activeWorkspaceId, 'local_server')
      : 0,
  );
  const requestArchiveWorkspace = useWorkbenchStore((s) => s.requestArchiveWorkspace);
  const unarchiveWorkspace = useWorkbenchStore((s) => s.unarchiveWorkspace);
  const renameWorkspace = useWorkbenchStore((s) => s.renameWorkspace);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const activeWorkflowRunIdByWorkspace = useWorkbenchStore((s) => s.activeWorkflowRunIdByWorkspace);
  const openAdoptWorkflowDialog = useWorkbenchStore((s) => s.openAdoptWorkflowDialog);

  const [prevWorkspaceId, setPrevWorkspaceId] = useState(activeWorkspaceId);
  if (activeWorkspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(activeWorkspaceId);
    setEditingTitle(false);
  }

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const activeWorkflowRunId = workspace
    ? (activeWorkflowRunIdByWorkspace[workspace.id] ?? null)
    : null;
  const activeMainSessionId =
    workspace && !activeWorkflowRunId
      ? resolveActiveMainSessionId({
          workspaceId: workspace.id,
          workspacesById,
          sessionsById,
          primarySessionIdsByWorkspace,
          activeSessionIdByWorkspace,
        })
      : null;
  const activeSession = activeMainSessionId ? sessionsById[activeMainSessionId] : undefined;
  const canAdoptSession = Boolean(
    workspace &&
    workspace.status === 'active' &&
    activeSession &&
    activeSession.kind === 'primary' &&
    activeSession.turnCount > 0,
  );
  const isAdoptDisabled = activeSession?.status === 'running';
  const adoptLabel = isAdoptDisabled ? '会话运行中，完成后可接入工作流' : '接入工作流…';
  const workspaceArtifactIds = workspace ? (artifactIdsByWorkspace[workspace.id] ?? []) : [];
  const isDesktop = getDesktopBridge() !== null;

  if (daemonStatus !== 'ready') {
    return (
      <header
        className={cn(
          'flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4',
          isDesktop &&
            'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          isDesktop && !sidebarOpen && 'pl-[74px]',
        )}
      >
        <div className="flex items-center gap-2">
          {!sidebarOpen ? (
            <Button
              variant="ghost"
              size="icon-sm"
              title="展开侧边栏"
              aria-label="展开侧边栏"
              onClick={toggleSidebar}
              className="shrink-0 text-secondary-foreground hover:text-foreground"
            >
              <PanelLeftOpen className="size-4" />
            </Button>
          ) : null}
          <span className="text-[13px] font-semibold text-foreground">Izzy</span>
        </div>
      </header>
    );
  }

  const isArchived = workspace ? workspace.status === 'archived' : false;
  const isProvisioningWorkspace = Boolean(
    workspace && workspaceCreationJob?.workspaceId === workspace.id,
  );
  const draftDir = draftComposer.directoryId
    ? directoriesById[draftComposer.directoryId]
    : undefined;
  const pendingDraftPath = !draftDir ? draftComposer.pendingDirectoryPath : undefined;
  const boundDir = workspace?.directoryId ? directoriesById[workspace.directoryId] : undefined;
  const dirLabel = workspace
    ? (boundDir?.name ??
      (workspace.kind === 'scratch'
        ? '临时项目'
        : workspace.sourcePath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || 'workspace'))
    : (draftDir?.name ??
      (pendingDraftPath
        ? pendingDraftPath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || '目录'
        : '临时项目'));

  const commitTitle = () => {
    if (workspace && draftTitle.trim()) {
      void renameWorkspace(workspace.id, draftTitle);
    }
    setEditingTitle(false);
  };

  return (
    <header
      className={cn(
        '@container/header flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border pr-2 pl-4',
        isDesktop &&
          'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
        isDesktop && !sidebarOpen && 'pl-[74px]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {!sidebarOpen ? (
          <Button
            variant="ghost"
            size="icon-sm"
            title="展开侧边栏"
            aria-label="展开侧边栏"
            onClick={toggleSidebar}
            className="shrink-0 text-secondary-foreground hover:text-foreground"
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        ) : null}

        <span className="hidden min-w-0 shrink truncate text-[12px] text-muted-foreground sm:inline">
          {dirLabel}
        </span>
        <span className="hidden shrink-0 text-[12px] text-muted-foreground sm:inline">/</span>

        {workspace ? (
          editingTitle ? (
            <Input
              type="text"
              size="sm"
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitTitle();
                } else if (e.key === 'Escape') {
                  setEditingTitle(false);
                }
              }}
              className="min-w-[140px] max-w-[260px] text-[13.5px] font-semibold"
            />
          ) : (
            <Button
              variant="ghost"
              size="xs"
              disabled={isArchived}
              onClick={() => {
                if (isArchived) return;
                setDraftTitle(workspace.title);
                setEditingTitle(true);
              }}
              className={cn(
                'h-auto min-w-0 shrink overflow-hidden rounded-lg px-1.5 py-0.5 text-left',
                isArchived ? 'disabled:opacity-100' : '',
              )}
            >
              <h1 className="truncate text-[13.5px] font-semibold text-foreground">
                {workspace.title}
              </h1>
            </Button>
          )
        ) : (
          <h1 className="truncate px-1.5 py-0.5 text-[13.5px] font-semibold text-foreground">
            新工作区
          </h1>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {canAdoptSession && activeSession ? (
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <span
                className="desktop-no-drag inline-flex"
                tabIndex={isAdoptDisabled ? 0 : undefined}
              >
                <ShellCapsuleButton
                  data-header-adopt-workflow
                  disabled={isAdoptDisabled}
                  aria-label={adoptLabel}
                  onClick={() => openAdoptWorkflowDialog(activeSession.id)}
                >
                  <Workflow className="size-3.5" />
                </ShellCapsuleButton>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={8}>
              {adoptLabel}
            </TooltipContent>
          </Tooltip>
        ) : null}
        {activeSession?.kind === 'workflow_node' ? (
          <HeaderWorkflowCapsule session={activeSession} />
        ) : null}
        {workspace && !isProvisioningWorkspace ? (
          <HeaderTaskCapsule workspaceId={workspace.id} />
        ) : null}
        {workspace && !isProvisioningWorkspace ? (
          isArchived ? (
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <Button
                  variant="soft"
                  size="icon-circle"
                  aria-label="恢复"
                  onClick={() => void unarchiveWorkspace(workspace.id)}
                  className="desktop-no-drag border border-primary/40"
                >
                  <ArchiveRestore className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                恢复
              </TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <span
                  className="desktop-no-drag inline-flex"
                  tabIndex={isArchiving ? 0 : undefined}
                >
                  <ShellCapsuleButton
                    aria-label="归档"
                    disabled={isArchiving}
                    aria-busy={isArchiving || undefined}
                    onClick={() => void requestArchiveWorkspace(workspace.id)}
                  >
                    {isArchiving ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Archive className="size-3.5" />
                    )}
                  </ShellCapsuleButton>
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                归档
              </TooltipContent>
            </Tooltip>
          )
        ) : null}

        <SegmentedTabsGroup size="default" aria-label="右侧面板">
          <SegmentedTabButton
            active={rightDrawerMode === 'artifacts'}
            title={`产物 (${workspaceArtifactIds.length})`}
            aria-label={`产物 ${workspaceArtifactIds.length}`}
            onClick={() =>
              setRightDrawerMode(rightDrawerMode === 'artifacts' ? 'closed' : 'artifacts')
            }
            className="aspect-square px-0 @min-[500px]/header:aspect-auto @min-[500px]/header:px-2.5"
          >
            <FileBox className="size-3.5" />
            <span className="hidden @min-[500px]/header:inline">产物</span>
            <span className="hidden font-mono text-[10.5px] text-muted-foreground @min-[500px]/header:inline">
              {workspaceArtifactIds.length}
            </span>
            {unreadArtifactComments > 0 ? (
              <span
                aria-label={`${unreadArtifactComments} 条未读产物评论`}
                className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-primary-foreground tabular-nums"
              >
                {unreadArtifactComments}
              </span>
            ) : null}
          </SegmentedTabButton>
          <SegmentedTabButton
            active={rightDrawerMode === 'browser'}
            title="浏览器"
            aria-label="浏览器"
            onClick={() => setRightDrawerMode(rightDrawerMode === 'browser' ? 'closed' : 'browser')}
            className="aspect-square px-0 @min-[500px]/header:aspect-auto @min-[500px]/header:px-2.5"
          >
            <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
              <Globe
                className={cn(
                  'size-3.5 transition-[opacity,transform] duration-200',
                  isBrowserAgentRunning ? 'scale-75 opacity-0' : 'scale-100 opacity-100',
                )}
              />
              {isBrowserAgentRunning ? (
                <AuraOrbLoader
                  pulseSeq={browserActivity?.pulseSeq ?? 0}
                  data-browser-running-orb=""
                  className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                />
              ) : null}
            </span>
            <span className="hidden @min-[500px]/header:inline">浏览器</span>
            {unreadBrowserComments > 0 ? (
              <span
                aria-label={`${unreadBrowserComments} 条未读浏览器评论`}
                className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-primary-foreground tabular-nums"
              >
                {unreadBrowserComments}
              </span>
            ) : null}
          </SegmentedTabButton>
          {rightDrawerMode !== 'closed' ? (
            <SegmentedTabButton
              iconOnly
              title="收起右侧面板"
              aria-label="收起右侧面板"
              onClick={() => setRightDrawerMode('closed')}
              className="text-muted-foreground hover:text-foreground"
            >
              <PanelRightClose className="size-3.5" />
            </SegmentedTabButton>
          ) : null}
        </SegmentedTabsGroup>
      </div>
    </header>
  );
}
