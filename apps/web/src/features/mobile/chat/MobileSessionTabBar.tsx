import { useEffect, useMemo } from 'react';
import { ChevronRight, GitCommitHorizontal, Pin, Plus, Workflow, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getWorkflowRunTabIconClass } from '@/features/chat/tabs/WorkflowRunTabItem';
import {
  getTabScrollMaskImage,
  useTabScrollEdges,
  useWorkflowTabMotion,
} from '@/features/workflows/useWorkflowTabMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import {
  buildTabFlipDependencyKey,
  escapeAttrValue,
  getCollapsedBadgeClass,
  resolveNodeTabLabel,
  selectGroupedWorkspaceTabs,
  type GroupedWorkspaceTabs,
  type TabFissionSignal,
  type WorkflowTabGroupClientState,
} from '@/features/workflows/workflowTabGrouping';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

export function shouldShowMobileSessionTabBar(grouped: GroupedWorkspaceTabs): boolean {
  return (
    grouped.totalVisibleTopLevelCount >= 2 ||
    grouped.workflowGroups.some((g) => g.orderedChildSessions.length > 0)
  );
}

export interface MobileSessionTabBarProps {
  readonly workspaceId: string;
  readonly onSelectWorkflowRun?: (runId: string) => void;
  readonly onNewTab: () => void;
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly tabFissionSignal?: TabFissionSignal | null;
  readonly onSelectNodeSession?: (rootRunId: string, sessionId: string) => void;
  readonly onPinNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab?: (rootRunId: string, sessionId: string) => void;
}

export function MobileSessionTabBar({
  workspaceId,
  onSelectWorkflowRun,
  onNewTab,
  workflowTabGroupByRoot,
  tabFissionSignal,
  onSelectNodeSession,
  onPinNodeTab,
  onCloseNodeTab,
}: MobileSessionTabBarProps) {
  const s = useWorkbenchStore();
  const openRunIds = s.openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS;
  const activeRunId = onSelectWorkflowRun
    ? null
    : (s.activeWorkflowRunIdByWorkspace[workspaceId] ?? null);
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
  const activeKey = effectiveActiveRunId
    ? `wf:${grouped.activeRootRunId ?? effectiveActiveRunId}`
    : effectiveActiveSessionId
      ? `ses:${effectiveActiveSessionId}`
      : '';
  const showDivider = workflowGroups.length > 0 && freeSessions.length > 0;
  const isArchived = s.workspacesById[workspaceId]?.status === 'archived';
  const flipDependencyKey = buildTabFlipDependencyKey(grouped);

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

  if (!shouldShowMobileSessionTabBar(grouped)) return null;

  const maskImage = getTabScrollMaskImage(scrollEdges, 22, 28);
  const activeTabPillClass =
    'border-transparent font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] forced-colors:border forced-colors:border-[Highlight]';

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
              {workflowGroups.map((group) => {
                const { rootRun, orderedChildSessions, previewSession, isExpanded, isGroupActive } =
                  group;
                const wfActive = group.isRootTabActive;
                const showGhost = !isExpanded && motion.collapseGhost?.rootRunId === rootRun.id;

                return (
                  <div
                    key={rootRun.id}
                    data-tab-anchor={`group:${rootRun.id}`}
                    data-workflow-group={rootRun.id}
                    data-expanded={isExpanded ? 'true' : 'false'}
                    className={cn(
                      'relative flex shrink-0 items-center rounded-[13px] transition-[background-color,box-shadow,padding] duration-200',
                      isExpanded ? cn('gap-1 p-0.5', motionStyles.groupTray) : 'p-0',
                    )}
                  >
                    <div
                      ref={(el) => motion.setRootTabRef(rootRun.id, el)}
                      className="flex shrink-0 items-center"
                    >
                      <Button
                        type="button"
                        role="tab"
                        aria-selected={wfActive}
                        variant="ghost"
                        size="xs"
                        data-mobile-tab={`wf:${rootRun.id}`}
                        onClick={() => {
                          if (onSelectWorkflowRun) onSelectWorkflowRun(rootRun.id);
                          else s.selectWorkflowRunTab(workspaceId, rootRun.id);
                        }}
                        className={cn(
                          'h-8 shrink-0 gap-1.5 rounded-xl border px-2.5 text-[12px] active:translate-y-0',
                          wfActive
                            ? activeTabPillClass
                            : isGroupActive && isExpanded
                              ? 'border-transparent font-medium text-foreground/85 hover:bg-card/55'
                              : 'border-transparent font-normal text-secondary-foreground hover:bg-accent',
                        )}
                      >
                        <Workflow
                          className={cn(
                            'size-3.5 shrink-0',
                            getWorkflowRunTabIconClass(rootRun.status),
                          )}
                        />
                        <span className="max-w-[116px] truncate">{rootRun.name}</span>
                        {!isExpanded && orderedChildSessions.length > 0 ? (
                          <span
                            key={`badge-${rootRun.id}-${orderedChildSessions.length}`}
                            data-collapsed-badge={orderedChildSessions.length}
                            className={cn(
                              'ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-semibold tabular-nums',
                              getCollapsedBadgeClass(group.aggregateAttention),
                              motionStyles.badgePop,
                            )}
                          >
                            {orderedChildSessions.length}
                          </span>
                        ) : null}
                      </Button>
                    </div>

                    {showGhost && motion.collapseGhost ? (
                      <div
                        ref={motion.ghostRef}
                        key={`ghost-${motion.collapseGhost.nonce}`}
                        data-collapse-ghost={motion.collapseGhost.rootRunId}
                        aria-hidden="true"
                        className="pointer-events-none absolute left-full z-20 ml-1 flex h-7 items-center gap-1 rounded-xl border border-border/60 bg-card/85 px-2 text-[11.5px] whitespace-nowrap text-muted-foreground"
                      >
                        <GitCommitHorizontal className="size-3 shrink-0 text-workflow-text" />
                        <span className="max-w-[112px] truncate">{motion.collapseGhost.title}</span>
                      </div>
                    ) : null}

                    {isExpanded ? (
                      <div
                        ref={(el) => motion.setChildGroupRef(rootRun.id, el)}
                        className="flex shrink-0 items-center gap-1"
                      >
                        <ChevronRight
                          className="size-3 shrink-0 text-muted-foreground/45"
                          aria-hidden="true"
                        />
                        {orderedChildSessions.map((ses) => {
                          const key = `ses:${ses.id}`;
                          const isPreview = previewSession?.id === ses.id;
                          const isTabActive =
                            !group.isRootTabActive && ses.id === effectiveActiveSessionId;
                          const isWaiting = Boolean(s.pendingUserInputsBySession[ses.id]);
                          const isRunning = ses.status === 'running';
                          const isUnread = Boolean(s.unreadCompletedSessionIds[ses.id]);
                          const label = resolveNodeTabLabel(ses, s.workflowRunsById);
                          const showPin = Boolean(isPreview && !isArchived);
                          const showClose = !isArchived;

                          return (
                            <div
                              key={key}
                              ref={(el) => motion.setChildTabRef(ses.id, el)}
                              data-preview={isPreview ? 'true' : 'false'}
                              className={cn(
                                'relative flex h-8 shrink-0 items-center rounded-xl transition-colors duration-150',
                                isPreview
                                  ? isTabActive
                                    ? 'border border-dashed border-border-strong/80'
                                    : 'border border-dashed border-border-strong/45 bg-transparent'
                                  : 'border border-transparent',
                              )}
                            >
                              <Button
                                type="button"
                                role="tab"
                                aria-selected={isTabActive}
                                variant="ghost"
                                size="xs"
                                data-mobile-tab={key}
                                onClick={() => {
                                  if (onSelectNodeSession) onSelectNodeSession(rootRun.id, ses.id);
                                  else s.openWorkflowNodeSessionPreview(ses.id);
                                }}
                                className={cn(
                                  'h-full max-w-[180px] gap-1.5 rounded-xl border-0 pl-2 text-[12px] active:translate-y-0',
                                  showPin && showClose ? 'pr-12' : showClose ? 'pr-6.5' : 'pr-2.5',
                                  isTabActive
                                    ? activeTabPillClass
                                    : 'font-normal text-secondary-foreground hover:bg-accent',
                                )}
                              >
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
                                <span className="truncate">
                                  {label.prefix ? (
                                    <span className="mr-1 font-normal text-muted-foreground">
                                      {label.prefix} ·
                                    </span>
                                  ) : null}
                                  {label.title}
                                </span>
                              </Button>
                              {showPin ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="固定标签页"
                                  data-mobile-pin-tab={ses.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (onPinNodeTab) onPinNodeTab(rootRun.id, ses.id);
                                    else void s.pinWorkflowNodeTab(workspaceId, rootRun.id, ses.id);
                                  }}
                                  className={cn(
                                    'absolute size-5 rounded-md text-muted-foreground opacity-80 hover:bg-accent hover:text-primary-text',
                                    showClose ? 'right-6' : 'right-1',
                                  )}
                                >
                                  <Pin className="size-2.5" />
                                </Button>
                              ) : null}
                              {showClose ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label="关闭节点标签"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (onCloseNodeTab) onCloseNodeTab(rootRun.id, ses.id);
                                    else
                                      void s.closeWorkflowNodeGroupTab(
                                        workspaceId,
                                        rootRun.id,
                                        ses.id,
                                      );
                                  }}
                                  className={cn(
                                    'absolute right-1 size-5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
                                    isTabActive ? 'opacity-80' : 'opacity-55',
                                  )}
                                >
                                  <X className="size-2.5" />
                                </Button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}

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
                        'h-8 shrink-0 gap-1.5 rounded-xl border px-2.5 text-[12px] active:translate-y-0',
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

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-tab-anchor="plus"
          aria-label="新建对话"
          onClick={onNewTab}
          className="ml-0.5 size-8 shrink-0 rounded-xl text-muted-foreground hover:text-foreground"
        >
          <Plus className="size-4" />
        </Button>
      </div>
    </div>
  );
}
