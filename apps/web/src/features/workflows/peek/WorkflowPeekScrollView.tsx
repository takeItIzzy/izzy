import { useRef } from 'react';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { useChatAutoScroll } from '@/features/chat/useChatAutoScroll';
import { cn } from '@/lib/utils';
import { WorkflowPeekTurnList, type WorkflowPeekTurnListProps } from './WorkflowPeekTurnList';

export interface WorkflowPeekScrollViewProps extends WorkflowPeekTurnListProps {
  readonly sessionId: string;
  readonly variant: 'desktop' | 'mobile';
}

/**
 * Shared scroll container for desktop right-locked peek cards and mobile half-sheets.
 * Directly reuses main chat's `useChatAutoScroll` and `ScrollToBottomButton` so opening a
 * peek card pins to the bottom, tracks streaming updates, and preserves manual scrolling.
 */
export function WorkflowPeekScrollView({
  sessionId,
  variant,
  turns,
  ...listProps
}: WorkflowPeekScrollViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const lastTurn = turns.at(-1);
  const lastTextLen =
    lastTurn?.items.reduce(
      (acc, it) => acc + (it.type === 'assistant_text' ? it.text.length : 0),
      0,
    ) ?? 0;

  const {
    showScrollToBottom,
    scrollToBottomBtnRef,
    handleScroll,
    handleUserScrollIntent,
    scrollToBottom,
  } = useChatAutoScroll({
    scrollRef,
    contentRef,
    resetKey: sessionId,
    lastTurn,
    contentSignature: `${turns.length}:${lastTurn?.id ?? ''}:${lastTurn?.status ?? ''}:${lastTurn?.items.length ?? 0}:${lastTextLen}`,
  });

  return (
    <div className={cn('relative flex min-h-0 flex-1 flex-col', variant === 'desktop' && 'z-10')}>
      <div
        ref={scrollRef}
        tabIndex={-1}
        data-peek-scroll={variant === 'desktop' ? '' : undefined}
        data-mobile-peek-scroll={variant === 'mobile' ? '' : undefined}
        onScroll={handleScroll}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        onPointerDown={handleUserScrollIntent}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto focus:outline-none [scrollbar-width:thin]',
          variant === 'mobile' ? 'overscroll-y-contain px-3.5 py-3' : 'px-4 py-3',
        )}
      >
        <div ref={contentRef} className="flex min-w-0 flex-1 flex-col">
          <WorkflowPeekTurnList turns={turns} {...listProps} />
        </div>
      </div>

      <ScrollToBottomButton
        visible={showScrollToBottom}
        onClick={scrollToBottom}
        buttonRef={scrollToBottomBtnRef}
        className="bottom-2"
      />
    </div>
  );
}
