import { useState, type MouseEvent } from 'react';
import type { Session, TabCloseScope } from '@izzy/shared';
import { GitCommitHorizontal, X } from 'lucide-react';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TAB_PILL_RADIUS_CLASS } from '@/features/workflows/workflowTabGrouping';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { TabContextMenu } from './TabContextMenu';

export interface SessionTabItemProps {
  readonly title: string;
  readonly active: boolean;
  readonly isDraft?: boolean;
  readonly isProvisioning?: boolean;
  readonly isArchived?: boolean;
  readonly session?: Session;
  readonly isWaitingInput?: boolean;
  readonly hasUnread?: boolean;
  readonly canClose?: boolean;
  readonly sideChatOpen?: boolean;
  readonly hasOtherOpenTabs?: boolean;
  readonly hasRightOpenTabs?: boolean;
  readonly onSelect: () => void;
  readonly onClose?: (scope?: TabCloseScope) => void;
  readonly onRename?: (title: string) => void;
  readonly onToggleSideChat?: () => void;
  readonly onAdoptWorkflow?: () => void;
}

export function SessionTabItem({
  title,
  active,
  isDraft = false,
  isProvisioning = false,
  isArchived = false,
  session,
  isWaitingInput = false,
  hasUnread = false,
  canClose = false,
  sideChatOpen = false,
  hasOtherOpenTabs = false,
  hasRightOpenTabs = false,
  onSelect,
  onClose,
  onRename,
  onToggleSideChat,
  onAdoptWorkflow,
}: SessionTabItemProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const isRunning = isProvisioning || session?.status === 'running';
  const canRename = Boolean(!isDraft && !isProvisioning && !isArchived && session && onRename);

  const startRename = () => {
    if (!canRename) return;
    setDraftTitle(title);
    setEditing(true);
  };

  const commitRename = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== title && onRename) {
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
      data-session-tab={session?.id ?? 'draft'}
      data-active={active ? 'true' : undefined}
      onAuxClick={handleAuxClick}
      className={cn(
        'group relative flex h-7 shrink-0 items-center border transition-all',
        TAB_PILL_RADIUS_CLASS,
        active ? 'border-border bg-card shadow-card' : 'border-transparent hover:bg-accent',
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
              'h-full max-w-[196px] gap-1.5 border-0 py-0 text-[12px] hover:bg-transparent active:translate-y-0',
              TAB_PILL_RADIUS_CLASS,
              canClose ? 'pr-6 pl-2.5' : 'px-2.5',
              active
                ? 'font-medium text-foreground'
                : 'font-normal text-secondary-foreground hover:text-foreground',
              isDraft && !active && 'text-muted-foreground',
            )}
          >
            {!isDraft && session?.kind === 'workflow_node' ? (
              <span
                title={
                  isWaitingInput
                    ? '工作流节点 · 等待回答'
                    : isRunning
                      ? '工作流节点 · 执行中'
                      : hasUnread
                        ? '工作流节点 · 已完成'
                        : '工作流节点'
                }
                aria-label={
                  isWaitingInput
                    ? '工作流节点 · 等待回答'
                    : isRunning
                      ? '工作流节点 · 执行中'
                      : hasUnread
                        ? '工作流节点 · 已完成'
                        : '工作流节点'
                }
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
            ) : !isDraft ? (
              isWaitingInput ? (
                <span aria-label="等待回答" className="size-1.5 shrink-0 rounded-full bg-warning" />
              ) : isRunning ? (
                <span
                  aria-label="执行中"
                  className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                />
              ) : hasUnread ? (
                <span aria-label="已完成" className="size-1.5 shrink-0 rounded-full bg-success" />
              ) : null
            ) : null}

            <span className="truncate">{title}</span>
          </Button>

          {canClose && onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="关闭标签页"
              aria-label="关闭标签页"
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

  if (!isDraft && !isProvisioning && session && onClose && onToggleSideChat) {
    return (
      <TabContextMenu
        session={session}
        isArchived={isArchived}
        sideChatOpen={sideChatOpen}
        hasOtherOpenTabs={hasOtherOpenTabs}
        hasRightOpenTabs={hasRightOpenTabs}
        onCopySessionId={() => {
          void copyTextToClipboard(session.id).then((ok) => {
            notifyToast(ok ? 'success' : 'error', ok ? `已复制 ${session.id}` : '复制失败');
          });
        }}
        onStartRename={startRename}
        onToggleSideChat={onToggleSideChat}
        onAdoptWorkflow={onAdoptWorkflow}
        onClose={(scope) => onClose(scope)}
      >
        {tabNode}
      </TabContextMenu>
    );
  }

  return tabNode;
}
