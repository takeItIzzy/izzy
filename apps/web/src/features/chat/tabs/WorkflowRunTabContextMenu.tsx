import { useRef, type ReactNode } from 'react';
import type { TabCloseScope, WorkflowRun } from '@izzy/shared';
import {
  ArrowRightFromLine,
  BookmarkPlus,
  Copy,
  CopyX,
  Pause,
  Pencil,
  Play,
  Square,
  X,
} from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

export function getWorkflowRunRuntimeAction(
  status: WorkflowRun['status'],
  isArchived: boolean,
): 'start' | 'pause' | 'resume' | null {
  if (isArchived || status === 'completed') return null;
  if (status === 'draft') return 'start';
  return status === 'paused' ? 'resume' : 'pause';
}

export interface WorkflowRunTabContextMenuProps {
  readonly run: WorkflowRun;
  readonly isArchived: boolean;
  readonly hasOtherOpenTabs: boolean;
  readonly hasRightOpenTabs: boolean;
  readonly onCopyRunId: () => void;
  readonly onStartRename?: () => void;
  readonly onSaveAsTemplate?: () => void;
  readonly onStartRun?: () => void;
  readonly onTogglePause?: () => void;
  readonly onTerminate?: () => void;
  readonly onClose?: (scope: TabCloseScope) => void;
  readonly children: ReactNode;
}

export function WorkflowRunTabContextMenu({
  run,
  isArchived,
  hasOtherOpenTabs,
  hasRightOpenTabs,
  onCopyRunId,
  onStartRename,
  onSaveAsTemplate,
  onStartRun,
  onTogglePause,
  onTerminate,
  onClose,
  children,
}: WorkflowRunTabContextMenuProps) {
  const skipRestoreFocusRef = useRef(false);
  const runtimeAction = getWorkflowRunRuntimeAction(run.status, isArchived);
  const showStart = runtimeAction === 'start' && Boolean(onStartRun);
  const showPauseOrResume =
    (runtimeAction === 'pause' || runtimeAction === 'resume') && Boolean(onTogglePause);
  const showTerminate =
    (runtimeAction === 'pause' || runtimeAction === 'resume') && Boolean(onTerminate);
  const showRuntimeSection = showStart || showPauseOrResume || showTerminate;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>

      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          if (skipRestoreFocusRef.current) {
            skipRestoreFocusRef.current = false;
            e.preventDefault();
          }
        }}
      >
        <ContextMenuItem onSelect={onCopyRunId}>
          <Copy className="text-muted-foreground" />
          <span>复制工作流 ID</span>
          <ContextMenuShortcut>{run.id}</ContextMenuShortcut>
        </ContextMenuItem>

        {!isArchived && onStartRename ? (
          <ContextMenuItem
            onSelect={() => {
              skipRestoreFocusRef.current = true;
              onStartRename();
            }}
          >
            <Pencil className="text-muted-foreground" />
            <span>重命名工作流</span>
          </ContextMenuItem>
        ) : null}

        {!isArchived && onSaveAsTemplate ? (
          <ContextMenuItem onSelect={onSaveAsTemplate}>
            <BookmarkPlus className="text-muted-foreground" />
            <span>存为模板</span>
          </ContextMenuItem>
        ) : null}

        {showRuntimeSection ? (
          <>
            <ContextMenuSeparator />

            {showStart && onStartRun ? (
              <ContextMenuItem onSelect={onStartRun}>
                <Play className="text-muted-foreground" />
                <span>开始运行</span>
              </ContextMenuItem>
            ) : null}

            {showPauseOrResume && onTogglePause ? (
              <ContextMenuItem onSelect={onTogglePause}>
                {runtimeAction === 'resume' ? (
                  <>
                    <Play className="text-muted-foreground" />
                    <span>恢复</span>
                  </>
                ) : (
                  <>
                    <Pause className="text-muted-foreground" />
                    <span>暂停</span>
                  </>
                )}
              </ContextMenuItem>
            ) : null}

            {showTerminate && onTerminate ? (
              <ContextMenuItem
                onSelect={onTerminate}
                className="text-destructive focus:bg-destructive-soft focus:text-destructive"
              >
                <Square className="text-destructive" />
                <span>终止运行</span>
              </ContextMenuItem>
            ) : null}
          </>
        ) : null}

        {!isArchived && onClose ? (
          <>
            <ContextMenuSeparator />

            <ContextMenuItem onSelect={() => onClose('single')}>
              <X className="text-muted-foreground" />
              <span>关闭标签页</span>
            </ContextMenuItem>

            <ContextMenuItem disabled={!hasOtherOpenTabs} onSelect={() => onClose('others')}>
              <CopyX className="text-muted-foreground" />
              <span>关闭其他标签页</span>
            </ContextMenuItem>

            <ContextMenuItem disabled={!hasRightOpenTabs} onSelect={() => onClose('right')}>
              <ArrowRightFromLine className="text-muted-foreground" />
              <span>关闭右侧标签页</span>
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
