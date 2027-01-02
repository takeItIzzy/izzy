import { useEffect, useMemo } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  getTabScrollMaskImage,
  useTabScrollEdges,
  useWorkflowTabMotion,
} from '@/features/workflows/useWorkflowTabMotion';
import {
  buildTabFlipDependencyKey,
  escapeAttrValue,
  resolveWorkspaceDraftTabState,
  selectGroupedWorkspaceTabs,
  TAB_PILL_RADIUS_CLASS,
  type GroupedWorkspaceTabs,
  type TabFissionSignal,
  type WorkflowTabGroupClientState,
} from '@/features/workflows/workflowTabGrouping';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileWorkflowTabGroup } from './MobileWorkflowTabGroup';

const EMPTY_IDS: readonly string[] = [];

export function shouldShowMobileSessionTabBar(
  grouped: GroupedWorkspaceTabs,
  draftTabOpen = false,
): boolean {
  return (
    grouped.workflowGroups.length > 0 ||
    grouped.totalVisibleTopLevelCount >= 2 ||
    (draftTabOpen && grouped.totalVisibleTopLevelCount >= 1)
  );
}

export interface MobileSessionTabBarProps {
  readonly workspaceId: string;
  readonly onNewTab: () => void;
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly tabFissionSignal?: TabFissionSignal | null;
  readonly onSelectNodeSession?: (rootRunId: string, sessionId: string) => void;
  readonly onPinNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab?: (rootRunId: string, sessionId: string) => void;
}

export function MobileSessionTabBar({
  workspaceId,
  onNewTab,
  workflowTabGroupByRoot,
  tabFissionSignal,
  onSelectNodeSession,
  onPinNodeTab,
  onCloseNodeTab,
}: MobileSessionTabBarProps) {
  const s = useWorkbenchStore();
  const openRunIds = s.openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS;
  const activeRunId = s.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
  const effectiveGroupByRoot = workflowTabGroupByRoot ?? s.workflowTabGroupByWorkspace[workspaceId];
  const effectiveGroupByWorkspace = workflowTabGroupByRoot
    ? { ...s.workflowTabGroupByWorkspace, [workspaceId]: workflowTabGroupByRoot }
    : s.workflowTabGroupByWorkspace;
  const effectiveFissionSignal =
    tabFissionSignal === undefined ? s.tabFissionSignal : tabFissionSignal;
  const activeSessionId = resolveActiveMainSessionId({
    workspaceId,
    workspacesById: s.workspacesById,
    sessionsById: s.sessionsById,
    primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
    workflowTabGroupByWorkspace: effectiveGroupByWorkspace,
  });

  const grouped = useMemo(
    () =>
      selectGroupedWorkspaceTabs({
        workspaceId,
        sessionsById: s.sessionsById,
        primarySessionIds: s.primarySessionIdsByWorkspace[workspaceId],
        workflowRunsById: s.workflowRunsById,
        openWorkflowRunIds: openRunIds,
        workflowTabGroupByRoot: effectiveGroupByRoot,
        activeWorkflowRunId: activeRunId,
        activeMainSessionId: activeSessionId,
        pendingUserInputsBySession: s.pendingUserInputsBySession,
        unreadCompletedSessionIds: s.unreadCompletedSessionIds,
      }),
    [
      activeRunId,
      activeSessionId,
      effectiveGroupByRoot,
      openRunIds,
      s.pendingUserInputsBySession,
      s.primarySessionIdsByWorkspace,
      s.sessionsById,
      s.unreadCompletedSessionIds,
      s.workflowRunsById,
      workspaceId,
    ],
  );

  const { workflowGroups, freeSessions } = grouped;
  const effectiveActiveRunId = grouped.activeWorkflowRunId;
  const effectiveActiveSessionId = grouped.activeMainSessionId;
  const isArchived = s.workspacesById[workspaceId]?.status === 'archived';
  const draftTabOpen = Boolean(s.draftTabByWorkspace[workspaceId]?.open);
  const { showDraftTab, isDraftTabActive, canCloseDraftTab, showDivider } =
    resolveWorkspaceDraftTabState({
      workspaceId,
      isArchived,
      draftTabOpen,
      grouped,
    });
  const activeKey = isDraftTabActive
    ? 'draft'
    : effectiveActiveRunId
      ? `wf:${grouped.activeRootRunId ?? effectiveActiveRunId}`
      : effectiveActiveSessionId
        ? `ses:${effectiveActiveSessionId}`
        : '';
  const flipDependencyKey = buildTabFlipDependencyKey(grouped, showDraftTab);

  const motion = useWorkflowTabMotion({
    workspaceId,
    workflowGroups,
    tabFissionSignal: effectiveFissionSignal,
    flipDependencyKey,
    flipDurationMs: 280,
    ghostSlideDistancePx: 28,
  });
  const { scrollRailRef, tabsGroupRef, scrollEdges, updateScrollEdges } = useTabScrollEdges(
    `${workspaceId}:${flipDependencyKey}`,
  );

  useEffect(() => {
    const railEl = scrollRailRef.current;
    if (!railEl || !activeKey) return;
    const target = railEl.querySelector<HTMLElement>(
      `[data-mobile-tab="${escapeAttrValue(activeKey)}"]`,
    );
    if (target) {
      const railRect = railEl.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const targetLeft = targetRect.left - railRect.left + railEl.scrollLeft;
      const targetRight = targetLeft + targetRect.width;
      const pad = 28;
      let nextLeft: number | null = null;
      if (targetLeft - pad < railEl.scrollLeft) {
        nextLeft = Math.max(0, targetLeft - pad);
      } else if (targetRight + pad > railEl.scrollLeft + railEl.clientWidth) {
        nextLeft = targetRight + pad - railEl.clientWidth;
      }
      if (nextLeft !== null) {
        if (typeof railEl.scrollTo === 'function') {
          railEl.scrollTo({ left: nextLeft, behavior: 'smooth' });
        } else {
          railEl.scrollLeft = nextLeft;
        }
      }
    }
    const rafId = window.requestAnimationFrame(updateScrollEdges);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeKey, flipDependencyKey, scrollRailRef, updateScrollEdges, workspaceId]);

  if (!shouldShowMobileSessionTabBar(grouped, draftTabOpen)) return null;

  const maskImage = getTabScrollMaskImage(scrollEdges, 22, 28);
  const activeTabPillClass =
    'border-transparent font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] forced-colors:border forced-colors:border-[Highlight]';
  const activeSurfaceClass =
    '[background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] forced-colors:border forced-colors:border-[Highlight]';

  return (
    <div
      ref={motion.barRef}
      data-mobile-tab-bar="true"
      className="relative flex shrink-0 touch-pan-x items-center border-b border-border/55 pt-0 pr-2 pb-0.5 pl-1.5 select-none"
    >
      <canvas
        ref={motion.tabCanvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 size-full"
      />
      <div className="relative z-10 flex min-w-0 flex-1 items-center">
        <div className="relative flex min-w-0 flex-1 items-center">
          <div
            ref={scrollRailRef}
            role="tablist"
            aria-label="会话标签页"
            onScroll={updateScrollEdges}
            style={maskImage ? { maskImage, WebkitMaskImage: maskImage } : undefined}
            className="flex min-w-0 touch-pan-x items-center overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-none py-1.5 scroll-px-7 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <div ref={tabsGroupRef} className="inline-flex shrink-0 items-center gap-1 px-1">
              {workflowGroups.map((group) => (
                <MobileWorkflowTabGroup
                  key={group.rootRun.id}
                  group={group}
                  workflowRunsById={s.workflowRunsById}
                  effectiveActiveSessionId={effectiveActiveSessionId}
                  isArchived={isArchived}
                  pendingUserInputsBySession={s.pendingUserInputsBySession}
                  unreadCompletedSessionIds={s.unreadCompletedSessionIds}
                  collapseGhost={motion.collapseGhost}
                  ghostRef={motion.ghostRef}
                  setRootTabRef={motion.setRootTabRef}
                  setChildGroupRef={motion.setChildGroupRef}
                  setChildTabRef={motion.setChildTabRef}
                  activeTabPillClass={activeTabPillClass}
                  activeSurfaceClass={activeSurfaceClass}
                  onSelectWorkflowRun={(runId) => s.selectWorkflowRunTab(workspaceId, runId)}
                  onSelectNodeSession={(rootRunId, sid) => {
                    if (onSelectNodeSession) onSelectNodeSession(rootRunId, sid);
                    else s.openWorkflowNodeSessionPreview(sid);
                  }}
                  onPinNodeTab={(rootRunId, sid) => {
                    if (onPinNodeTab) onPinNodeTab(rootRunId, sid);
                    else void s.pinWorkflowNodeTab(workspaceId, rootRunId, sid);
                  }}
                  onCloseNodeTab={(rootRunId, sid) => {
                    if (onCloseNodeTab) onCloseNodeTab(rootRunId, sid);
                    else void s.closeWorkflowNodeGroupTab(workspaceId, rootRunId, sid);
                  }}
                />
              ))}

              {showDivider ? (
                <span
                  data-tab-anchor="sep"
                  aria-hidden="true"
                  className="mx-0.5 h-4 w-px shrink-0 bg-border-strong/55"
                />
              ) : null}

              {freeSessions.map((ses) => {
                const key = `ses:${ses.id}`;
                const active = effectiveActiveRunId === null && ses.id === effectiveActiveSessionId;
                const isWaiting = Boolean(s.pendingUserInputsBySession[ses.id]);
                const isRunning = ses.status === 'running';
                const isUnread = Boolean(s.unreadCompletedSessionIds[ses.id]);
                return (
                  <div
                    key={key}
                    data-tab-anchor={`free:${ses.id}`}
                    className="flex shrink-0 items-center"
                  >
                    <Button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      variant="ghost"
                      size="xs"
                      data-mobile-tab={key}
                      onClick={() => void s.selectSessionTab(workspaceId, ses.id)}
                      className={cn(
                        'h-8 shrink-0 gap-1.5 border px-2.5 text-[12px] active:translate-y-0',
                        TAB_PILL_RADIUS_CLASS,
                        active
                          ? activeTabPillClass
                          : 'border-transparent font-normal text-secondary-foreground hover:bg-accent',
                      )}
                    >
                      {isWaiting ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-warning" />
                      ) : isRunning ? (
                        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                      ) : isUnread ? (
                        <span className="size-1.5 shrink-0 rounded-full bg-success" />
                      ) : null}
                      <span className="max-w-[164px] truncate">{ses.title}</span>
                    </Button>
                  </div>
                );
              })}

              {showDraftTab ? (
                <div data-tab-anchor="draft" className="flex shrink-0 items-center">
                  <div
                    className={cn(
                      'relative flex h-8 shrink-0 items-center border transition-colors duration-150',
                      TAB_PILL_RADIUS_CLASS,
                      isDraftTabActive
                        ? cn('border-transparent', activeSurfaceClass)
                        : 'border-transparent bg-transparent',
                    )}
                  >
                    <Button
                      type="button"
                      role="tab"
                      aria-selected={isDraftTabActive}
                      variant="ghost"
                      size="xs"
                      data-mobile-tab="draft"
                      onClick={() => {
                        if (!isDraftTabActive) s.openDraftTab(workspaceId);
                      }}
                      className={cn(
                        'h-full gap-1.5 border-0 bg-transparent text-[12px] hover:bg-transparent active:translate-y-0',
                        TAB_PILL_RADIUS_CLASS,
                        canCloseDraftTab ? 'pr-6.5 pl-2.5' : 'px-2.5',
                        isDraftTabActive
                          ? 'font-semibold text-foreground'
                          : 'font-normal text-muted-foreground hover:text-foreground',
                      )}
                    >
                      <span>新会话</span>
                    </Button>
                    {canCloseDraftTab ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label="关闭草稿标签"
                        data-mobile-close-draft=""
                        onClick={(e) => {
                          e.stopPropagation();
                          s.closeDraftTab(workspaceId);
                        }}
                        className={cn(
                          'absolute right-1 size-5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
                          isDraftTabActive ? 'opacity-80' : 'opacity-55',
                        )}
                      >
                        <X className="size-2.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {scrollEdges.right ? (
            <div
              aria-hidden="true"
              style={{
                maskImage: 'linear-gradient(to left, black 25%, transparent)',
                WebkitMaskImage: 'linear-gradient(to left, black 25%, transparent)',
              }}
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-7 backdrop-blur-[2px]"
            />
          ) : null}
        </div>

        {!isArchived ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-tab-anchor="plus"
            aria-label="新建对话"
            onClick={onNewTab}
            className={cn(
              'ml-0.5 size-8 shrink-0 text-muted-foreground hover:text-foreground',
              TAB_PILL_RADIUS_CLASS,
            )}
          >
            <Plus className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
