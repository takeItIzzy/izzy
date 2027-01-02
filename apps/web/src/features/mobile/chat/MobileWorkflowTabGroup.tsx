import type { WorkflowRun } from '@izzy/shared';
import { ChevronRight, GitCommitHorizontal, Pin, Workflow, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getWorkflowRunTabIconClass } from '@/features/chat/tabs/WorkflowRunTabItem';
import type { CollapseGhostState } from '@/features/workflows/useWorkflowTabMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import {
  getCollapsedBadgeClass,
  resolveNodeTabLabel,
  TAB_GROUP_TRAY_BASE_CLASS,
  TAB_PILL_RADIUS_CLASS,
  type ResolvedWorkflowTabGroup,
} from '@/features/workflows/workflowTabGrouping';
import { cn } from '@/lib/utils';

export interface MobileWorkflowTabGroupProps {
  readonly group: ResolvedWorkflowTabGroup;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly effectiveActiveSessionId: string | null;
  readonly isArchived: boolean;
  readonly pendingUserInputsBySession: Readonly<Record<string, unknown>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly collapseGhost: CollapseGhostState | null;
  readonly ghostRef: { current: HTMLDivElement | null };
  readonly setRootTabRef: (runId: string, el: HTMLElement | null) => void;
  readonly setChildGroupRef: (runId: string, el: HTMLElement | null) => void;
  readonly setChildTabRef: (sessionId: string, el: HTMLElement | null) => void;
  readonly activeTabPillClass: string;
  readonly activeSurfaceClass: string;
  readonly onSelectWorkflowRun: (runId: string) => void;
  readonly onSelectNodeSession: (rootRunId: string, sessionId: string) => void;
  readonly onPinNodeTab: (rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab: (rootRunId: string, sessionId: string) => void;
}

/**
 * Mobile workflow tab group tray matching desktop `WorkflowGroupTabCluster` concentric pill
 * geometry (`rounded-full` tray + pills) and unified outer-container border/surface layering.
 */
export function MobileWorkflowTabGroup({
  group,
  workflowRunsById,
  effectiveActiveSessionId,
  isArchived,
  pendingUserInputsBySession,
  unreadCompletedSessionIds,
  collapseGhost,
  ghostRef,
  setRootTabRef,
  setChildGroupRef,
  setChildTabRef,
  activeTabPillClass,
  activeSurfaceClass,
  onSelectWorkflowRun,
  onSelectNodeSession,
  onPinNodeTab,
  onCloseNodeTab,
}: MobileWorkflowTabGroupProps) {
  const { rootRun, orderedChildSessions, previewSession, isExpanded, isGroupActive } = group;
  const wfActive = group.isRootTabActive;
  const showGhost = !isExpanded && collapseGhost?.rootRunId === rootRun.id;

  return (
    <div
      data-tab-anchor={`group:${rootRun.id}`}
      data-workflow-group={rootRun.id}
      data-expanded={isExpanded ? 'true' : 'false'}
      className={cn(
        TAB_GROUP_TRAY_BASE_CLASS,
        isExpanded ? cn('gap-1 p-0.5', motionStyles.groupTray) : 'p-0',
      )}
    >
      <div ref={(el) => setRootTabRef(rootRun.id, el)} className="flex shrink-0 items-center">
        <Button
          type="button"
          role="tab"
          aria-selected={wfActive}
          variant="ghost"
          size="xs"
          data-mobile-tab={`wf:${rootRun.id}`}
          onClick={() => onSelectWorkflowRun(rootRun.id)}
          className={cn(
            'h-8 shrink-0 gap-1.5 border px-2.5 text-[12px] active:translate-y-0',
            TAB_PILL_RADIUS_CLASS,
            wfActive
              ? activeTabPillClass
              : isGroupActive && isExpanded
                ? 'border-transparent font-medium text-foreground/85 hover:bg-card/55'
                : 'border-transparent font-normal text-secondary-foreground hover:bg-accent',
          )}
        >
          <Workflow
            className={cn('size-3.5 shrink-0', getWorkflowRunTabIconClass(rootRun.status))}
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

      {showGhost && collapseGhost ? (
        <div
          ref={ghostRef}
          key={`ghost-${collapseGhost.nonce}`}
          data-collapse-ghost={collapseGhost.rootRunId}
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute left-full z-20 ml-1 flex h-7 items-center gap-1 border border-border/60 bg-card/85 px-2 text-[11.5px] whitespace-nowrap text-muted-foreground',
            TAB_PILL_RADIUS_CLASS,
          )}
        >
          <GitCommitHorizontal className="size-3 shrink-0 text-workflow-text" />
          <span className="max-w-[112px] truncate">{collapseGhost.title}</span>
        </div>
      ) : null}

      {isExpanded ? (
        <div
          ref={(el) => setChildGroupRef(rootRun.id, el)}
          className="flex shrink-0 items-center gap-1"
        >
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/45" aria-hidden="true" />
          {orderedChildSessions.map((ses) => {
            const key = `ses:${ses.id}`;
            const isPreview = previewSession?.id === ses.id;
            const isTabActive = !group.isRootTabActive && ses.id === effectiveActiveSessionId;
            const isWaiting = Boolean(pendingUserInputsBySession[ses.id]);
            const isRunning = ses.status === 'running';
            const isUnread = Boolean(unreadCompletedSessionIds[ses.id]);
            const label = resolveNodeTabLabel(ses, workflowRunsById);
            const showPin = Boolean(isPreview && !isArchived);
            const showClose = !isArchived;

            return (
              <div
                key={key}
                ref={(el) => setChildTabRef(ses.id, el)}
                data-preview={isPreview ? 'true' : 'false'}
                className={cn(
                  'relative flex h-8 shrink-0 items-center transition-colors duration-150',
                  TAB_PILL_RADIUS_CLASS,
                  isPreview
                    ? isTabActive
                      ? cn('border border-dashed border-border-strong/80', activeSurfaceClass)
                      : 'border border-dashed border-border-strong/45 bg-transparent'
                    : isTabActive
                      ? cn('border border-transparent', activeSurfaceClass)
                      : 'border border-transparent bg-transparent',
                )}
              >
                <Button
                  type="button"
                  role="tab"
                  aria-selected={isTabActive}
                  variant="ghost"
                  size="xs"
                  data-mobile-tab={key}
                  onClick={() => onSelectNodeSession(rootRun.id, ses.id)}
                  className={cn(
                    'h-full max-w-[180px] gap-1.5 border-0 bg-transparent pl-2 text-[12px] hover:bg-transparent active:translate-y-0',
                    TAB_PILL_RADIUS_CLASS,
                    showPin && showClose ? 'pr-12' : showClose ? 'pr-6.5' : 'pr-2.5',
                    isTabActive
                      ? 'font-semibold text-foreground'
                      : 'font-normal text-secondary-foreground hover:text-foreground',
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
                      onPinNodeTab(rootRun.id, ses.id);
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
                      onCloseNodeTab(rootRun.id, ses.id);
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
}
