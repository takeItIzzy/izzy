import { Copy, Highlighter, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { MobileSelectionSnapshot } from './useMobileSelectionEngine';

export interface MobileSelectionOverlayProps {
  readonly selection: MobileSelectionSnapshot | null;
  readonly onStartHandleDrag: (which: 'start' | 'end') => void;
  readonly onAnnotate: () => void;
  readonly onSideChat: () => void;
  readonly onCopy: (quote: string) => void;
}

export function MobileSelectionOverlay({
  selection,
  onStartHandleDrag,
  onAnnotate,
  onSideChat,
  onCopy,
}: MobileSelectionOverlayProps) {
  if (!selection) return null;

  return (
    <div data-mobile-sel-ui="1" className="pointer-events-none absolute inset-0 z-30">
      {!selection.fallbackMode ? (
        <>
          <div
            role="presentation"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStartHandleDrag('start');
            }}
            style={{ left: selection.startX - 22, top: selection.startY - 6 }}
            className="pointer-events-auto absolute flex size-11 touch-none items-start justify-center"
          >
            <span className="size-3.5 rounded-full rounded-tr-none border-2 border-card bg-primary shadow-card" />
          </div>

          <div
            role="presentation"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStartHandleDrag('end');
            }}
            style={{ left: selection.endX - 22, top: selection.endY - 6 }}
            className="pointer-events-auto absolute flex size-11 touch-none items-start justify-center"
          >
            <span className="size-3.5 rounded-full rounded-tl-none border-2 border-card bg-primary shadow-card" />
          </div>
        </>
      ) : null}

      <div
        style={{ left: selection.toolbarX, top: selection.toolbarY }}
        className={cn(
          'pointer-events-auto absolute -translate-x-1/2 flex items-center gap-0.5 rounded-full border border-border-strong bg-popover/95 p-1 shadow-popover backdrop-blur-xl',
          !selection.placeBelow && '-translate-y-full',
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onAnnotate}
          className="h-8 gap-1 rounded-full px-2.5 text-[12px] font-medium"
        >
          <Highlighter className="size-3.5 text-warning" />
          <span>标注</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onSideChat}
          className="h-8 gap-1 rounded-full px-2.5 text-[12px] font-medium"
        >
          <MessageSquare className="size-3.5 text-primary-text" />
          <span>侧边聊天</span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onCopy(selection.quote)}
          className="h-8 gap-1 rounded-full px-2.5 text-[12px] font-medium"
        >
          <Copy className="size-3.5 text-secondary-foreground" />
          <span>复制</span>
        </Button>
      </div>
    </div>
  );
}
