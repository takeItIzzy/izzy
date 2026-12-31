import { useMemo, useRef, useState } from 'react';
import type { Workspace } from '@izzy/shared';
import { ChevronRight, Folder, FolderGit2, Plus, Settings, TerminalSquare } from 'lucide-react';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import {
  SwipeRevealGroup,
  useSwipeRevealGroupController,
} from '@/components/patterns/SwipeRevealRow';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useMomentumBrakeClickGuard } from '@/lib/momentumBrakeClickGuard';
import { cn } from '@/lib/utils';
import { alignActivityToToday } from '@/store/sessionActivityState';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  getWorkspaceAttentionInfo,
  selectAttentionItems,
  selectRunningAttentionItems,
  type AttentionWorkspaceItem,
} from './attentionSelector';
import { MobileHeroAuraCarousel, MobileHomeBentoRow } from './MobileHomeBento';
import { MobileWorkspaceRow } from './MobileWorkspaceRow';

export interface MobileWorkspacesViewProps {
  readonly onOpenWorkspace: (workspaceId: string, sessionId?: string | null) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly onCreateWorkspace: (directoryId: string | null) => void;
  readonly onOpenSettings?: () => void;
}

export function MobileWorkspacesView({
  onOpenWorkspace,
  onOpenWorkflowRun,
  onCreateWorkspace,
  onOpenSettings,
}: MobileWorkspacesViewProps) {
  const [filter, setFilter] = useState<'all' | 'attention' | 'running'>('all');
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const swipeGroup = useSwipeRevealGroupController();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  useMomentumBrakeClickGuard(scrollContainerRef);

  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const sessionIdsByWorkspace = useWorkbenchStore((s) => s.sessionIdsByWorkspace);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowRunIdsByWorkspace = useWorkbenchStore((s) => s.workflowRunIdsByWorkspace);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const recentSessionActivity = useWorkbenchStore((s) => s.recentSessionActivity);
  const scratchCollapsed = useWorkbenchStore((s) => s.scratchCollapsed);
  const toggleDirectoryCollapsed = useWorkbenchStore((s) => s.toggleDirectoryCollapsed);
  const toggleScratchCollapsed = useWorkbenchStore((s) => s.toggleScratchCollapsed);

  const attentionInput = useMemo(
    () => ({
      workspaceOrder,
      workspacesById,
      sessionsById,
      sessionIdsByWorkspace,
      primarySessionIdsByWorkspace,
      pendingUserInputsBySession,
      unreadCompletedSessionIds,
      workflowRunsById,
      workflowRunIdsByWorkspace,
      workspaceCreationJob,
    }),
    [
      workspaceOrder,
      workspacesById,
      sessionsById,
      sessionIdsByWorkspace,
      primarySessionIdsByWorkspace,
      pendingUserInputsBySession,
      unreadCompletedSessionIds,
      workflowRunsById,
      workflowRunIdsByWorkspace,
      workspaceCreationJob,
    ],
  );

  const { activeList, archivedList, scratchList, attentionList, runningList } = useMemo(() => {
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
    const attention = selectAttentionItems(attentionInput);
    const running = selectRunningAttentionItems(attentionInput);
    return {
      activeList: active,
      archivedList: archived,
      scratchList: scratch,
      attentionList: attention,
      runningList: running,
    };
  }, [attentionInput, workspaceOrder, workspacesById]);

  const dailyActivity = useMemo(
    () => alignActivityToToday(recentSessionActivity),
    [recentSessionActivity],
  );

  const handleOpenAttentionItem = (item: AttentionWorkspaceItem) => {
    if (item.targetSessionId) {
      onOpenWorkspace(item.workspace.id, item.targetSessionId);
      return;
    }
    if (item.targetWorkflowRunId && onOpenWorkflowRun) {
      onOpenWorkflowRun(item.workspace.id, item.targetWorkflowRunId);
      return;
    }
    onOpenWorkspace(item.workspace.id, null);
  };

  const handleChangeFilter = (nextFilter: 'all' | 'attention' | 'running') => {
    swipeGroup.closeAll();
    setFilter(nextFilter);
  };

  const renderRow = (ws: Workspace, idx: number, showDirLabel = false) => {
    const summary = getWorkspaceAttentionInfo(ws.id, attentionInput);
    const dirName =
      (ws.directoryId ? directoriesById[ws.directoryId]?.name : undefined) ??
      (ws.kind === 'scratch' ? '临时项目' : '');
    const canArchive =
      ws.status === 'active' &&
      ws.id !== '__provisioning__' &&
      workspaceCreationJob?.workspaceId !== ws.id;

    return (
      <MobileWorkspaceRow
        key={ws.id}
        workspace={ws}
        summary={summary}
        directoryLabel={showDirLabel && dirName ? dirName : undefined}
        showTopBorder={idx > 0}
        canArchive={canArchive}
        onOpen={() => onOpenWorkspace(ws.id, summary.targetSessionId)}
      />
    );
  };

  return (
    <SwipeRevealGroup controller={swipeGroup}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between px-3.5">
          <div className="flex items-center gap-2">
            <img src="./izzy-logo.svg" alt="Izzy" className="size-5 shrink-0" />
            <span className="text-[15px] font-semibold tracking-tight text-foreground">Izzy</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="surface"
              size="icon-circle"
              aria-label="新建工作区"
              onClick={() => onCreateWorkspace(directoryOrder[0] ?? null)}
              className="size-9 border-0 [background:var(--ds-mobile-glass-bg-elevated)] [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl"
            >
              <Plus className="size-4" />
            </Button>
            {onOpenSettings ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-circle"
                aria-label="设置"
                onClick={onOpenSettings}
                className="size-9 text-secondary-foreground"
              >
                <Settings className="size-4" />
              </Button>
            ) : null}
          </div>
        </header>

        <div className="shrink-0 px-3.5 pt-0.5 pb-2">
          <SegmentedTabsGroup
            size="default"
            activeIndex={['all', 'attention', 'running'].indexOf(filter)}
            tabCount={3}
            className="w-full"
            aria-label="工作区筛选"
          >
            <SegmentedTabButton
              sliding
              active={filter === 'all'}
              onClick={() => handleChangeFilter('all')}
              className="flex-1"
            >
              全部{' '}
              <span
                className={cn(
                  'font-mono text-[10.5px] tabular-nums',
                  filter === 'all' ? 'text-secondary-foreground' : 'text-muted-foreground',
                )}
              >
                {activeList.length}
              </span>
            </SegmentedTabButton>
            <SegmentedTabButton
              sliding
              active={filter === 'attention'}
              onClick={() => handleChangeFilter('attention')}
              className="flex-1"
            >
              需关注{' '}
              <span
                className={cn(
                  'font-mono text-[10.5px] tabular-nums',
                  filter === 'attention' ? 'text-secondary-foreground' : 'text-muted-foreground',
                )}
              >
                {attentionList.length}
              </span>
            </SegmentedTabButton>
            <SegmentedTabButton
              sliding
              active={filter === 'running'}
              onClick={() => handleChangeFilter('running')}
              className="flex-1"
            >
              运行中{' '}
              <span
                className={cn(
                  'font-mono text-[10.5px] tabular-nums',
                  filter === 'running' ? 'text-secondary-foreground' : 'text-muted-foreground',
                )}
              >
                {runningList.length}
              </span>
            </SegmentedTabButton>
          </SegmentedTabsGroup>
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            if (e.target === e.currentTarget) swipeGroup.closeAll();
          }}
          className="flex-1 overflow-y-auto overscroll-y-contain px-2.5 pt-1 pb-28"
        >
          <div
            key={filter}
            className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200"
          >
            {filter === 'attention' ? (
              attentionList.length > 0 ? (
                <MobileHeroAuraCarousel
                  directoriesById={directoriesById}
                  items={attentionList}
                  onOpenItem={handleOpenAttentionItem}
                  onOpenWorkflowRun={onOpenWorkflowRun}
                  stacked
                />
              ) : (
                <div className="py-12 text-center text-[12.5px] text-muted-foreground">
                  暂无待关注事项
                </div>
              )
            ) : filter === 'running' ? (
              runningList.length > 0 ? (
                <MobileHeroAuraCarousel
                  directoriesById={directoriesById}
                  items={runningList}
                  onOpenItem={handleOpenAttentionItem}
                  onOpenWorkflowRun={onOpenWorkflowRun}
                  stacked
                />
              ) : (
                <div className="py-12 text-center text-[12.5px] text-muted-foreground">
                  当前无运行中会话
                </div>
              )
            ) : (
              <div className="flex flex-col gap-3">
                {attentionList.length > 0 ? (
                  <MobileHeroAuraCarousel
                    directoriesById={directoriesById}
                    items={attentionList}
                    onOpenItem={handleOpenAttentionItem}
                    onOpenWorkflowRun={onOpenWorkflowRun}
                  />
                ) : null}

                <MobileHomeBentoRow
                  dailyActivity={dailyActivity}
                  onQuickChat={() => onCreateWorkspace(null)}
                />

                <div className="flex flex-col gap-2 px-1">
                  {directoryOrder.map((dirId) => {
                    const dir = directoriesById[dirId];
                    if (!dir) return null;
                    const items = activeList.filter((w) => w.directoryId === dir.id);
                    return (
                      <Collapsible
                        key={dir.id}
                        open={!dir.collapsed}
                        onOpenChange={() => {
                          swipeGroup.closeAll();
                          void toggleDirectoryCollapsed(dir.id);
                        }}
                        className="overflow-hidden rounded-2xl [background:var(--ds-mobile-glass-bg)] [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl"
                      >
                        <div className="flex h-10 items-center justify-between gap-1 px-2.5">
                          <CollapsibleTrigger asChild>
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-full min-w-0 flex-1 justify-start gap-1.5 px-0 text-[12px] font-medium text-secondary-foreground hover:bg-transparent"
                            >
                              <ChevronRight
                                className={cn(
                                  'size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200',
                                  !dir.collapsed && 'rotate-90',
                                )}
                              />
                              {dir.kind === 'git' ? (
                                <FolderGit2 className="size-3.5 text-muted-foreground" />
                              ) : (
                                <Folder className="size-3.5 text-muted-foreground" />
                              )}
                              <span className="truncate">{dir.name}</span>
                              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                                {items.length}
                              </span>
                            </Button>
                          </CollapsibleTrigger>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`在 ${dir.name} 中新建`}
                            onClick={() => onCreateWorkspace(dir.id)}
                            className="size-7 text-muted-foreground"
                          >
                            <Plus className="size-3.5" />
                          </Button>
                        </div>
                        <CollapsibleContent
                          forceMount
                          inert={dir.collapsed || undefined}
                          className={cn(
                            'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200',
                            dir.collapsed
                              ? 'grid-rows-[0fr] opacity-0'
                              : 'grid-rows-[1fr] opacity-100',
                          )}
                        >
                          <div className="overflow-hidden">
                            {items.length > 0 ? (
                              <div className="border-t border-border/70">
                                {items.map((w, idx) => renderRow(w, idx))}
                              </div>
                            ) : null}
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    );
                  })}

                  <Collapsible
                    open={!scratchCollapsed}
                    onOpenChange={() => {
                      swipeGroup.closeAll();
                      toggleScratchCollapsed();
                    }}
                    className="overflow-hidden rounded-2xl [background:var(--ds-mobile-glass-bg)] [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl"
                  >
                    <div className="flex h-10 items-center justify-between gap-1 px-2.5">
                      <CollapsibleTrigger asChild>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-full min-w-0 flex-1 justify-start gap-1.5 px-0 text-[12px] font-medium text-secondary-foreground hover:bg-transparent"
                        >
                          <ChevronRight
                            className={cn(
                              'size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200',
                              !scratchCollapsed && 'rotate-90',
                            )}
                          />
                          <TerminalSquare className="size-3.5 text-muted-foreground" />
                          <span>临时项目</span>
                          <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                            {scratchList.length}
                          </span>
                        </Button>
                      </CollapsibleTrigger>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="新建临时项目"
                        onClick={() => onCreateWorkspace(null)}
                        className="size-7 text-muted-foreground"
                      >
                        <Plus className="size-3.5" />
                      </Button>
                    </div>
                    <CollapsibleContent
                      forceMount
                      inert={scratchCollapsed || undefined}
                      className={cn(
                        'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200',
                        scratchCollapsed
                          ? 'grid-rows-[0fr] opacity-0'
                          : 'grid-rows-[1fr] opacity-100',
                      )}
                    >
                      <div className="overflow-hidden">
                        {scratchList.length > 0 ? (
                          <div className="border-t border-border/70">
                            {scratchList.map((w, idx) => renderRow(w, idx))}
                          </div>
                        ) : null}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </div>

                {archivedList.length > 0 ? (
                  <Collapsible open={archivedExpanded} onOpenChange={setArchivedExpanded}>
                    <CollapsibleTrigger asChild>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-8 w-full justify-start gap-1 rounded-lg px-3 text-[11.5px] font-medium text-muted-foreground"
                      >
                        <ChevronRight
                          className={cn(
                            'size-3.5 motion-safe:transition-transform motion-safe:duration-200',
                            archivedExpanded && 'rotate-90',
                          )}
                        />
                        <span>已归档 · {archivedList.length}</span>
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent
                      forceMount
                      inert={!archivedExpanded || undefined}
                      className={cn(
                        'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200',
                        archivedExpanded
                          ? 'grid-rows-[1fr] opacity-100'
                          : 'grid-rows-[0fr] opacity-0',
                      )}
                    >
                      <div className="overflow-hidden">
                        <div className="mx-1 mt-1 overflow-hidden rounded-2xl [background:var(--ds-mobile-glass-bg)] [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl">
                          {archivedList.map((w, idx) => renderRow(w, idx, true))}
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>
    </SwipeRevealGroup>
  );
}
