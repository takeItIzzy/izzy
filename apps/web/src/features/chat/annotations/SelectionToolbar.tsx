import { createPortal } from 'react-dom';
import { Copy, Highlighter, MessageSquare } from 'lucide-react';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/lib/clipboard';
import type { ActiveTextSelection } from './useTextSelection';

interface SelectionToolbarProps {
  readonly selection: ActiveTextSelection | null;
  readonly isArchived: boolean;
  readonly onAnnotate: (selection: ActiveTextSelection) => void;
  readonly onSideChat: (selection: ActiveTextSelection) => void;
  readonly onClear: () => void;
}

export function SelectionToolbar({
  selection,
  isArchived,
  onAnnotate,
  onSideChat,
  onClear,
}: SelectionToolbarProps) {
  if (!selection || typeof document === 'undefined') return null;

  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const centerX = selection.rect.left + selection.rect.width / 2;
  const clampedLeft = Math.min(Math.max(centerX, 130), viewportWidth - 130);
  const showBelow = selection.rect.top < 56;
  const top = showBelow ? selection.rect.bottom + 8 : selection.rect.top - 8;

  const handleCopy = () => {
    const copyPromise = copyTextToClipboard(selection.anchor.quote);
    onClear();
    void copyPromise.then((ok) => {
      notifyToast(ok ? 'success' : 'error', ok ? '已复制' : '复制失败');
    });
  };

  return createPortal(
    <div
      data-selection-toolbar="true"
      role="toolbar"
      aria-label="划词操作"
      onMouseDown={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left: clampedLeft,
        top,
        transform: showBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
        zIndex: 55,
      }}
      className="flex items-center gap-0.5 rounded-xl border border-border-strong bg-popover p-1 text-popover-foreground shadow-popover"
    >
      {!isArchived ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onAnnotate(selection)}
            className="h-7 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-foreground hover:bg-warning-soft"
          >
            <Highlighter className="size-3.5 text-warning" />
            <span>标注</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onSideChat(selection)}
            className="h-7 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-foreground hover:bg-primary-soft"
          >
            <MessageSquare className="size-3.5 text-primary" />
            <span>侧边聊天</span>
          </Button>
        </>
      ) : null}

      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={handleCopy}
        className="h-7 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-secondary-foreground hover:text-foreground"
      >
        <Copy className="size-3.5" />
        <span>复制</span>
      </Button>
    </div>,
    document.body,
  );
}
