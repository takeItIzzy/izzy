import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session, WorkflowRun } from '@izzy/shared';
import { GitCommitHorizontal, Plus, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { computeTabScrollEdges } from '@/features/chat/tabs/SessionTabBar';
import { getWorkflowRunTabIconClass } from '@/features/chat/tabs/WorkflowRunTabItem';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

function getTabMaskImage(edges: {
  readonly left: boolean;
  readonly right: boolean;
}): string | undefined {
  if (edges.left && edges.right) {
    return 'linear-gradient(to right, transparent, black 22px, black calc(100% - 28px), transparent)';
  }
  if (edges.left) {
    return 'linear-gradient(to right, transparent, black 22px)';
  }
  if (edges.right) {
    return 'linear-gradient(to right, black calc(100% - 28px), transparent)';
  }
  return undefined;
}

export interface MobileSessionTabBarProps {
  readonly workspaceId: string;
  readonly onSelectWorkflowRun?: (runId: string) => void;
  readonly onNewTab: () => void;
}

export function MobileSessionTabBar({
  workspaceId,
  onSelectWorkflowRun,
  onNewTab,
}: MobileSessionTabBarProps) {
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const openWorkflowRunTabsByWorkspace = useWorkbenchStore((s) => s.openWorkflowRunTabsByWorkspace);
  const activeWorkflowRunIdByWorkspace = useWorkbenchStore((s) => s.activeWorkflowRunIdByWorkspace);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const selectWorkflowRunTab = useWorkbenchStore((s) => s.selectWorkflowRunTab);

  const openSessions = useMemo(() => {
    const ids = primarySessionIdsByWorkspace[workspaceId] ?? EMPTY_IDS;
    const primary = ids
      .map((id) => sessionsById[id])
      .filter((s): s is Session => Boolean(s && s.closedAt === undefined));
    const nodeTabs = Object.values(sessionsById)
      .filter(
        (s) =>
          s.workspaceId === workspaceId && s.kind === 'workflow_node' && s.closedAt === undefined,
      )
      .sort((a, b) => a.openedAt - b.openedAt || a.createdAt - b.createdAt);
    return [...nodeTabs, ...primary];
  }, [primarySessionIdsByWorkspace, sessionsById, workspaceId]);

  const openRuns = useMemo(() => {
    const ids = openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS;
    return ids.map((id) => workflowRunsById[id]).filter((r): r is WorkflowRun => Boolean(r));
  }, [openWorkflowRunTabsByWorkspace, workflowRunsById, workspaceId]);

  const activeRunId = onSelectWorkflowRun
    ? null
    : (activeWorkflowRunIdByWorkspace[workspaceId] ?? null);
  const activeSessionId = activeSessionIdByWorkspace[workspaceId] ?? openSessions[0]?.id ?? '';
  const activeKey = activeRunId ? `wf:${activeRunId}` : `ses:${activeSessionId}`;
  const totalTabs = openSessions.length + openRuns.length;

  const scrollRailRef = useRef<HTMLDivElement>(null);
  const tabsGroupRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  const updateScrollEdges = useCallback(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const next = computeTabScrollEdges({
      scrollLeft: railEl.scrollLeft,
      clientWidth: railEl.clientWidth,
      scrollWidth: railEl.scrollWidth,
    });
    setScrollEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateScrollEdges();
      });
    };
    schedule();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(schedule);
    if (scrollRailRef.current) observer.observe(scrollRailRef.current);
    if (tabsGroupRef.current) observer.observe(tabsGroupRef.current);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [updateScrollEdges, totalTabs, workspaceId]);

  useEffect(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const target = railEl.querySelector<HTMLElement>(
      `[data-mobile-tab="${CSS.escape(activeKey)}"]`,
    );
    if (target) {
      const railRect = railEl.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const targetLeft = targetRect.left - railRect.left + railEl.scrollLeft;
      const targetRight = targetLeft + targetRect.width;
      const pad = 28;
      if (targetLeft - pad < railEl.scrollLeft) {
        railEl.scrollLeft = Math.max(0, targetLeft - pad);
      } else if (targetRight + pad > railEl.scrollLeft + railEl.clientWidth) {
        railEl.scrollLeft = targetRight + pad - railEl.clientWidth;
      }
    }
    const rafId = window.requestAnimationFrame(updateScrollEdges);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeKey, totalTabs, updateScrollEdges, workspaceId]);

  // Hide tab bar when there is only 1 primary session and no workflow tabs
  if (totalTabs < 2) return null;

  const maskImage = getTabMaskImage(scrollEdges);

  return (
    <div
      data-mobile-tab-bar="true"
      className="flex shrink-0 touch-pan-x items-center border-b border-border/55 pt-0 pr-2 pb-0.5 pl-1.5 select-none"
    >
      <div className="flex min-w-0 flex-1 items-center">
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
              {openSessions.map((s) => {
                const key = `ses:${s.id}`;
                const active = !activeRunId && s.id === activeSessionId;
                const isWaiting = Boolean(pendingUserInputsBySession[s.id]);
                const isRunning = s.status === 'running';
                const isUnread = Boolean(unreadCompletedSessionIds[s.id]);
                return (
                  <Button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    variant="ghost"
                    size="xs"
                    data-mobile-tab={key}
                    onClick={() => void selectSessionTab(workspaceId, s.id)}
                    className={cn(
                      'h-8 shrink-0 gap-1.5 rounded-xl border px-2.5 text-[12px] active:translate-y-0',
                      active
                        ? 'border-transparent font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] forced-colors:border forced-colors:border-[Highlight]'
                        : 'border-transparent font-normal text-secondary-foreground hover:bg-accent',
                    )}
                  >
                    {s.kind === 'workflow_node' ? (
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
                    <span>{s.title}</span>
                  </Button>
                );
              })}

              {openRuns.map((wf) => {
                const key = `wf:${wf.id}`;
                const active = activeRunId === wf.id;
                const wfIconCls = getWorkflowRunTabIconClass(wf.status);
                return (
                  <Button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    variant="ghost"
                    size="xs"
                    data-mobile-tab={key}
                    onClick={() => {
                      if (onSelectWorkflowRun) onSelectWorkflowRun(wf.id);
                      else selectWorkflowRunTab(workspaceId, wf.id);
                    }}
                    className={cn(
                      'h-8 shrink-0 gap-1.5 rounded-xl border px-2.5 text-[12px] active:translate-y-0',
                      active
                        ? 'border-transparent font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] forced-colors:border forced-colors:border-[Highlight]'
                        : 'border-transparent font-normal text-secondary-foreground hover:bg-accent',
                    )}
                  >
                    <Workflow className={cn('size-3.5 shrink-0', wfIconCls)} />
                    <span>{wf.name}</span>
                  </Button>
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
