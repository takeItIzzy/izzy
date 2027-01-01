import { useRef, type ReactNode } from 'react';
import type { Session, TabCloseScope } from '@izzy/shared';
import { ArrowRightFromLine, Copy, CopyX, MessageSquare, Pencil, Workflow, X } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';

export interface TabContextMenuProps {
  readonly session: Session;
  readonly isArchived: boolean;
  readonly sideChatOpen: boolean;
  readonly hasOtherOpenTabs: boolean;
  readonly hasRightOpenTabs: boolean;
  readonly allowBulkClose?: boolean;
  readonly onCopySessionId: () => void;
  readonly onStartRename: () => void;
  readonly onToggleSideChat: () => void;
  readonly onAdoptWorkflow?: () => void;
  readonly onClose: (scope: TabCloseScope) => void;
  readonly children: ReactNode;
}

export function TabContextMenu({
  session,
  isArchived,
  sideChatOpen,
  hasOtherOpenTabs,
  hasRightOpenTabs,
  allowBulkClose = true,
  onCopySessionId,
  onStartRename,
  onToggleSideChat,
  onAdoptWorkflow,
  onClose,
  children,
}: TabContextMenuProps) {
  const skipRestoreFocusRef = useRef(false);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>

      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          const activeEl = document.activeElement;
          const movedToComposer =
            activeEl instanceof HTMLElement &&
            Boolean(activeEl.closest('[data-tab-sidechat="true"], [data-composer-input="true"]'));
          if (skipRestoreFocusRef.current || movedToComposer) {
            skipRestoreFocusRef.current = false;
            e.preventDefault();
          }
        }}
      >
        <ContextMenuItem onSelect={onCopySessionId}>
          <Copy className="text-muted-foreground" />
          <span>复制会话 ID</span>
          <ContextMenuShortcut>{session.id}</ContextMenuShortcut>
        </ContextMenuItem>

        {!isArchived ? (
          <ContextMenuItem
            onSelect={() => {
              skipRestoreFocusRef.current = true;
              onStartRename();
            }}
          >
            <Pencil className="text-muted-foreground" />
            <span>重命名会话</span>
          </ContextMenuItem>
        ) : null}

        <ContextMenuItem onSelect={onToggleSideChat}>
          <MessageSquare className="text-muted-foreground" />
          <span>{sideChatOpen ? '收起侧边聊天' : '打开侧边聊天'}</span>
        </ContextMenuItem>

        {!isArchived && session.kind === 'primary' && onAdoptWorkflow ? (
          <ContextMenuItem onSelect={onAdoptWorkflow}>
            <Workflow className="text-workflow-text" />
            <span>接入工作流…</span>
          </ContextMenuItem>
        ) : null}

        {!isArchived ? (
          <>
            <ContextMenuSeparator />

            <ContextMenuItem onSelect={() => onClose('single')}>
              <X className="text-muted-foreground" />
              <span>关闭标签页</span>
            </ContextMenuItem>

            {allowBulkClose ? (
              <>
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
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
