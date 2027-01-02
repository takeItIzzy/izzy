import { useState, type MouseEvent } from 'react';
import type { Session, TabCloseScope, WorkflowRun } from '@izzy/shared';
import { ChevronRight, GitCommitHorizontal, Pin, X } from 'lucide-react';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { CollapseGhostState } from '@/features/workflows/useWorkflowTabMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import {
  resolveNodeTabLabel,
  TAB_GROUP_TRAY_BASE_CLASS,
  TAB_PILL_RADIUS_CLASS,
  type ResolvedWorkflowTabGroup,
} from '@/features/workflows/workflowTabGrouping';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { TabContextMenu } from './TabContextMenu';
import { WorkflowRunTabItem } from './WorkflowRunTabItem';

interface WorkflowGroupChildTabProps {
  readonly rootRunId: string;
  readonly session: Session;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly isPreview: boolean;
  readonly active: boolean;
  readonly isArchived: boolean;
  readonly canClose: boolean;
  readonly isWaitingInput: boolean;
  readonly hasUnread: boolean;
  readonly sideChatOpen: boolean;
  readonly hasOtherOpenTabs: boolean;
  readonly hasRightOpenTabs: boolean;
  readonly setChildTabRef: (sessionId: string, el: HTMLElement | null) => void;
  readonly onSelect: () => void;
  readonly onPin?: () => void;
  readonly onClose?: () => void;
  readonly onRename?: (title: string) => void;
  readonly onToggleSideChat?: () => void;
}

function WorkflowGroupChildTab({
  rootRunId,
  session,
  workflowRunsById,
  isPreview,
  active,
  isArchived,
  canClose,
  isWaitingInput,
  hasUnread,
  sideChatOpen,
  hasOtherOpenTabs,
  hasRightOpenTabs,
  setChildTabRef,
  onSelect,
  onPin,
  onClose,
  onRename,
  onToggleSideChat,
}: WorkflowGroupChildTabProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(session.title);
  const isRunning = session.status === 'running';
  const label = resolveNodeTabLabel(session, workflowRunsById);
  const canRename = Boolean(!isArchived && onRename);
  const showPin = Boolean(isPreview && !isArchived && onPin);
  const showClose = Boolean(canClose && onClose);

  const startRename = () => {
    if (!canRename) return;
    setDraftTitle(session.title);
    setEditing(true);
  };

  const commitRename = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== session.title && onRename) {
      onRename(trimmed);
    }
    setEditing(false);
  };

  const handleAuxClick = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button === 1 && showClose && onClose) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const statusText = isWaitingInput
    ? '工作流节点 · 等待回答'
    : isRunning
      ? '工作流节点 · 执行中'
      : hasUnread
        ? '工作流节点 · 已完成'
        : '工作流节点';

  const nodeEl = (
    <div
      ref={(el) => setChildTabRef(session.id, el)}
      data-session-tab={session.id}
      data-workflow-node-tab={session.id}
      data-workflow-node-root={rootRunId}
      data-preview={isPreview ? 'true' : 'false'}
      data-active={active ? 'true' : undefined}
      onAuxClick={handleAuxClick}
      className={cn(
        'group/ntab relative flex h-7 shrink-0 items-center transition-colors duration-150',
        TAB_PILL_RADIUS_CLASS,
        isPreview
          ? active
            ? 'border border-dashed border-border-strong/80 bg-card shadow-card'
            : 'border border-dashed border-border-strong/45 bg-transparent hover:bg-card/50'
          : active
            ? 'border border-border/90 bg-card shadow-card'
            : 'border border-transparent bg-transparent hover:bg-card/55',
      )}
    >
      {editing ? (
        <div className="flex items-center px-1.5">
          <Input
            type="text"
            autoFocus
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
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
              'h-full max-w-[216px] gap-1.5 border-0 py-0 pl-2 text-[12px] hover:bg-transparent active:translate-y-0',
              TAB_PILL_RADIUS_CLASS,
              showPin && showClose ? 'pr-12' : showClose || showPin ? 'pr-6' : 'pr-2.5',
              active
                ? 'font-medium text-foreground'
                : 'font-normal text-secondary-foreground hover:text-foreground',
            )}
          >
            <span
              title={statusText}
              aria-label={statusText}
              data-workflow-node-icon=""
              className={cn(
                'inline-flex shrink-0 items-center',
                isWaitingInput
                  ? 'text-warning'
                  : isRunning
                    ? 'animate-pulse text-primary'
                    : hasUnread
                      ? 'text-success'
                      : 'text-workflow-text',
              )}
            >
              <GitCommitHorizontal className="size-3.5" />
            </span>
            <span className="truncate">
              {label.prefix ? (
                <span className="mr-1 font-normal text-muted-foreground">{label.prefix} ·</span>
              ) : null}
              {label.title}
            </span>
          </Button>

          {showPin && onPin ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="固定标签页"
              aria-label="固定标签页"
              data-pin-node-tab={session.id}
              onClick={(e) => {
                e.stopPropagation();
                onPin();
              }}
              className={cn(
                'absolute size-4 rounded-md text-muted-foreground opacity-65 hover:bg-accent hover:text-primary-text hover:opacity-100',
                showClose ? 'right-6' : 'right-1.5',
              )}
            >
              <Pin className="size-2.5" />
            </Button>
          ) : null}

          {showClose && onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="关闭节点标签"
              aria-label="关闭节点标签"
              data-close-node-tab={session.id}
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className={cn(
                'absolute right-1.5 size-4 rounded-md text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground',
                active
                  ? 'opacity-70 hover:opacity-100'
                  : 'opacity-0 group-hover/ntab:opacity-80 focus-visible:opacity-100 hover:opacity-100',
              )}
            >
              <X className="size-2.5" />
            </Button>
          ) : null}
        </>
      )}
    </div>
  );

  if (!isArchived && onClose && onToggleSideChat) {
    return (
      <TabContextMenu
        session={session}
        isArchived={isArchived}
        sideChatOpen={sideChatOpen}
        hasOtherOpenTabs={hasOtherOpenTabs}
        hasRightOpenTabs={hasRightOpenTabs}
        allowBulkClose={false}
        onCopySessionId={() => {
          void copyTextToClipboard(session.id).then((ok) => {
            notifyToast(ok ? 'success' : 'error', ok ? `已复制 ${session.id}` : '复制失败');
          });
        }}
        onStartRename={startRename}
        onToggleSideChat={onToggleSideChat}
        onClose={() => onClose()}
      >
        {nodeEl}
      </TabContextMenu>
    );
  }

  return nodeEl;
}

export interface WorkflowGroupTabClusterProps {
  readonly group: ResolvedWorkflowTabGroup;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly activeMainSessionId: string | null;
  readonly isArchived: boolean;
  readonly canClose: boolean;
  readonly hasOtherOpenTabs: boolean;
  readonly hasRightOpenTabs: boolean;
  readonly pendingUserInputsBySession: Readonly<Record<string, unknown>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly sideChatOpenBySession: Readonly<Record<string, boolean>>;
  readonly collapseGhost: CollapseGhostState | null;
  readonly ghostRef: { current: HTMLDivElement | null };
  readonly setRootTabRef: (runId: string, el: HTMLElement | null) => void;
  readonly setChildGroupRef: (runId: string, el: HTMLElement | null) => void;
  readonly setChildTabRef: (sessionId: string, el: HTMLElement | null) => void;
  readonly onSelectWorkflowRun?: (runId: string) => void;
  readonly onCloseWorkflowRun?: (runId: string, scope?: TabCloseScope) => void;
  readonly onRenameWorkflowRun?: (runId: string, name: string) => void;
  readonly onSaveWorkflowRunAsTemplate?: (runId: string) => void;
  readonly onStartDraftWorkflowRun?: (runId: string) => void;
  readonly onTogglePauseWorkflowRun?: (runId: string) => void;
  readonly onTerminateWorkflowRun?: (runId: string) => void;
  readonly onSelectNodeSession: (rootRunId: string, sessionId: string) => void;
  readonly onPinNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onRenameSession?: (sessionId: string, title: string) => void;
  readonly onToggleSideChat?: (sessionId: string) => void;
}

export function WorkflowGroupTabCluster({
  group,
  workflowRunsById,
  activeMainSessionId,
  isArchived,
  canClose,
  hasOtherOpenTabs,
  hasRightOpenTabs,
  pendingUserInputsBySession,
  unreadCompletedSessionIds,
  sideChatOpenBySession,
  collapseGhost,
  ghostRef,
  setRootTabRef,
  setChildGroupRef,
  setChildTabRef,
  onSelectWorkflowRun,
  onCloseWorkflowRun,
  onRenameWorkflowRun,
  onSaveWorkflowRunAsTemplate,
  onStartDraftWorkflowRun,
  onTogglePauseWorkflowRun,
  onTerminateWorkflowRun,
  onSelectNodeSession,
  onPinNodeTab,
  onCloseNodeTab,
  onRenameSession,
  onToggleSideChat,
}: WorkflowGroupTabClusterProps) {
  const { rootRun, orderedChildSessions, previewSession, isExpanded, isGroupActive } = group;
  const showGhost = !isExpanded && collapseGhost?.rootRunId === rootRun.id;

  return (
    <div
      data-tab-anchor={`group:${rootRun.id}`}
      data-workflow-group={rootRun.id}
      data-expanded={isExpanded ? 'true' : 'false'}
      data-group-attention={group.aggregateAttention ?? undefined}
      className={cn(
        TAB_GROUP_TRAY_BASE_CLASS,
        isExpanded ? cn('gap-1 p-0.5', motionStyles.groupTray) : 'p-0',
      )}
    >
      <div ref={(el) => setRootTabRef(rootRun.id, el)} className="flex shrink-0 items-center">
        <WorkflowRunTabItem
          run={rootRun}
          active={group.isRootTabActive}
          inGroupTray={isGroupActive && isExpanded}
          collapsedChildCount={!isExpanded ? orderedChildSessions.length : 0}
          collapsedAttention={group.aggregateAttention}
          isArchived={isArchived}
          canClose={canClose}
          hasOtherOpenTabs={hasOtherOpenTabs}
          hasRightOpenTabs={hasRightOpenTabs}
          onSelect={() => onSelectWorkflowRun?.(rootRun.id)}
          onClose={
            onCloseWorkflowRun
              ? (scope = 'single') => onCloseWorkflowRun(rootRun.id, scope)
              : undefined
          }
          onRename={
            onRenameWorkflowRun ? (name) => onRenameWorkflowRun(rootRun.id, name) : undefined
          }
          onSaveAsTemplate={
            onSaveWorkflowRunAsTemplate ? () => onSaveWorkflowRunAsTemplate(rootRun.id) : undefined
          }
          onStartRun={
            onStartDraftWorkflowRun ? () => onStartDraftWorkflowRun(rootRun.id) : undefined
          }
          onTogglePause={
            onTogglePauseWorkflowRun ? () => onTogglePauseWorkflowRun(rootRun.id) : undefined
          }
          onTerminate={
            onTerminateWorkflowRun ? () => onTerminateWorkflowRun(rootRun.id) : undefined
          }
        />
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
          <span className="max-w-[140px] truncate">{collapseGhost.title}</span>
        </div>
      ) : null}

      {isExpanded ? (
        <div
          ref={(el) => setChildGroupRef(rootRun.id, el)}
          className="flex shrink-0 items-center gap-1"
        >
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/45" aria-hidden="true" />
          {orderedChildSessions.map((ses) => {
            const isPreview = previewSession?.id === ses.id;
            const isTabActive = !group.isRootTabActive && activeMainSessionId === ses.id;
            return (
              <WorkflowGroupChildTab
                key={ses.id}
                rootRunId={rootRun.id}
                session={ses}
                workflowRunsById={workflowRunsById}
                isPreview={isPreview}
                active={isTabActive}
                isArchived={isArchived}
                canClose={canClose}
                isWaitingInput={Boolean(pendingUserInputsBySession[ses.id])}
                hasUnread={Boolean(unreadCompletedSessionIds[ses.id])}
                sideChatOpen={Boolean(sideChatOpenBySession[ses.id])}
                hasOtherOpenTabs={hasOtherOpenTabs || orderedChildSessions.length > 1}
                hasRightOpenTabs={hasRightOpenTabs}
                setChildTabRef={setChildTabRef}
                onSelect={() => onSelectNodeSession(rootRun.id, ses.id)}
                onPin={onPinNodeTab ? () => onPinNodeTab(rootRun.id, ses.id) : undefined}
                onClose={onCloseNodeTab ? () => onCloseNodeTab(rootRun.id, ses.id) : undefined}
                onRename={
                  onRenameSession ? (nextTitle) => onRenameSession(ses.id, nextTitle) : undefined
                }
                onToggleSideChat={onToggleSideChat ? () => onToggleSideChat(ses.id) : undefined}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
