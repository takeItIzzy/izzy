import { useState, type MouseEvent } from 'react';
import type { TabCloseScope, WorkflowRun } from '@izzy/shared';
import { Workflow, X } from 'lucide-react';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import {
  getCollapsedBadgeClass,
  TAB_PILL_RADIUS_CLASS,
  type WorkflowGroupAttention,
} from '@/features/workflows/workflowTabGrouping';
import { WorkflowRunTabContextMenu } from './WorkflowRunTabContextMenu';

const WORKFLOW_RUN_TAB_ICON_CLASS: Record<WorkflowRun['status'], string> = {
  draft: 'text-muted-foreground',
  running: 'text-primary animate-pulse',
  waiting_input: 'text-warning',
  paused_limit: 'text-warning',
  stopped_without_handoff: 'text-warning',
  paused: 'text-muted-foreground',
  error: 'text-destructive',
  completed: 'text-success',
};

export function getWorkflowRunTabIconClass(status: WorkflowRun['status']): string {
  return WORKFLOW_RUN_TAB_ICON_CLASS[status];
}

export interface WorkflowRunTabItemProps {
  readonly run: WorkflowRun;
  readonly active: boolean;
  readonly inGroupTray?: boolean;
  readonly collapsedChildCount?: number;
  readonly collapsedAttention?: WorkflowGroupAttention;
  readonly isArchived?: boolean;
  readonly canClose?: boolean;
  readonly hasOtherOpenTabs?: boolean;
  readonly hasRightOpenTabs?: boolean;
  readonly onSelect: () => void;
  readonly onClose?: (scope?: TabCloseScope) => void;
  readonly onRename?: (name: string) => void;
  readonly onSaveAsTemplate?: () => void;
  readonly onStartRun?: () => void;
  readonly onTogglePause?: () => void;
  readonly onTerminate?: () => void;
}

export function WorkflowRunTabItem({
  run,
  active,
  inGroupTray = false,
  collapsedChildCount = 0,
  collapsedAttention = null,
  isArchived = false,
  canClose = false,
  hasOtherOpenTabs = false,
  hasRightOpenTabs = false,
  onSelect,
  onClose,
  onRename,
  onSaveAsTemplate,
  onStartRun,
  onTogglePause,
  onTerminate,
}: WorkflowRunTabItemProps) {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(run.name);
  const canRename = Boolean(!isArchived && onRename);

  const startRename = () => {
    if (!canRename) return;
    setDraftName(run.name);
    setEditing(true);
  };

  const commitRename = () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== run.name && onRename) {
      onRename(trimmed);
    }
    setEditing(false);
  };

  const handleAuxClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button === 1 && canClose && onClose) {
      e.preventDefault();
      e.stopPropagation();
      onClose('single');
    }
  };

  const tabNode = (
    <div
      data-workflow-run-tab={run.id}
      data-active={active ? 'true' : undefined}
      onAuxClick={handleAuxClick}
      className={cn(
        'group relative flex h-7 shrink-0 items-center border transition-all',
        TAB_PILL_RADIUS_CLASS,
        inGroupTray
          ? active
            ? 'border-border/90 bg-card shadow-card'
            : 'border-transparent bg-transparent hover:bg-card/55'
          : active
            ? 'border-border bg-card shadow-card'
            : 'border-transparent hover:bg-accent',
      )}
    >
      {editing ? (
        <div className="flex items-center px-1.5">
          <Input
            type="text"
            autoFocus
            maxLength={100}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            className="h-5 min-w-[96px] max-w-[172px] rounded-lg border-primary bg-card px-1.5 py-0 text-[12px] font-medium"
          />
        </div>
      ) : (
        <>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            role="tab"
            aria-selected={active}
            onClick={onSelect}
            onDoubleClick={(e) => {
              if (!canRename) return;
              e.stopPropagation();
              startRename();
            }}
            className={cn(
              'h-full max-w-[196px] gap-1.5 border-0 py-0 text-[12px] hover:bg-transparent active:translate-y-0',
              TAB_PILL_RADIUS_CLASS,
              canClose && onClose ? 'pr-6 pl-2.5' : 'px-2.5',
              active
                ? inGroupTray
                  ? 'font-semibold text-foreground'
                  : 'font-medium text-foreground'
                : inGroupTray
                  ? 'font-medium text-foreground/85 hover:text-foreground'
                  : 'font-normal text-secondary-foreground hover:text-foreground',
            )}
          >
            <Workflow className={cn('size-3 shrink-0', getWorkflowRunTabIconClass(run.status))} />
            <span className="truncate">{run.name}</span>
            {collapsedChildCount > 0 ? (
              <span
                key={`badge-${run.id}-${collapsedChildCount}`}
                data-collapsed-badge={collapsedChildCount}
                className={cn(
                  'ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-semibold tabular-nums',
                  getCollapsedBadgeClass(collapsedAttention),
                  motionStyles.badgePop,
                )}
              >
                {collapsedChildCount}
              </span>
            ) : null}
          </Button>
          {canClose && onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="关闭标签页"
              aria-label="关闭工作流标签页"
              onClick={(e) => {
                e.stopPropagation();
                onClose('single');
              }}
              className={cn(
                'absolute right-1 size-4 rounded-md text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground',
                active
                  ? 'opacity-75 hover:opacity-100'
                  : 'opacity-0 group-hover:opacity-75 focus-visible:opacity-100 hover:opacity-100',
              )}
            >
              <X className="size-2.5" />
            </Button>
          ) : null}
        </>
      )}
    </div>
  );

  return (
    <WorkflowRunTabContextMenu
      run={run}
      isArchived={isArchived}
      hasOtherOpenTabs={hasOtherOpenTabs}
      hasRightOpenTabs={hasRightOpenTabs}
      onCopyRunId={() => {
        void copyTextToClipboard(run.id).then((ok) => {
          notifyToast(ok ? 'success' : 'error', ok ? `已复制 ${run.id}` : '复制失败');
        });
      }}
      onStartRename={canRename ? startRename : undefined}
      onSaveAsTemplate={onSaveAsTemplate}
      onStartRun={onStartRun}
      onTogglePause={onTogglePause}
      onTerminate={onTerminate}
      onClose={canClose && onClose ? (scope) => onClose(scope) : undefined}
    >
      {tabNode}
    </WorkflowRunTabContextMenu>
  );
}
