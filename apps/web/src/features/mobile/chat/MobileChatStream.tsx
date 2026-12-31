import { memo, useCallback, useRef, type ReactNode, type RefObject } from 'react';
import type { Turn } from '@izzy/shared';
import { Loader2, RefreshCw } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { ConversationLoadingStage } from '@/components/patterns/ConversationLoadingStage';
import { notifyToast } from '@/components/patterns/notifyToast';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { Button } from '@/components/ui/button';
import { isLoopbackHttpUrl } from '@/features/browser/remotePreviewResolver';
import { MessageTurn } from '@/features/chat/MessageTurn';
import { useChatAutoScroll } from '@/features/chat/useChatAutoScroll';
import { usePrependScrollAnchor } from '@/features/chat/usePrependScrollAnchor';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileSelectionOverlay } from '../selection/MobileSelectionOverlay';
import { useMobileSelectionEngine } from '../selection/useMobileSelectionEngine';

export interface MobileChatStreamProps {
  readonly workspaceId: string | null;
  readonly sessionId: string | null;
  readonly turns: readonly Turn[];
  readonly hasMore?: boolean;
  readonly onLoadMore?: () => Promise<boolean | void> | void;
  readonly isLoading?: boolean;
  readonly loadError?: string;
  readonly onRetry?: () => void;
  readonly selectionHostRef?: RefObject<HTMLDivElement | null>;
  readonly selectionOverlaySlot?: ReactNode;
  readonly onOpenArtifactPreview?: (workspaceId: string, artifactId: string) => void;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenSession?: (workspaceId: string, sessionId: string) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly onOpenButler?: () => void;
  readonly onOpenBrowser?: (workspaceId: string, url: string) => void;
  readonly onOpenSideChat: () => void;
}

interface MobileChatTurnListProps {
  readonly turns: readonly Turn[];
  readonly workspaceId: string | null;
  readonly onOpenArtifactPreview?: (workspaceId: string, artifactId: string) => void;
  readonly onOpenOriginSession?: (sessionId: string) => void;
  readonly onOpenSession?: (workspaceId: string, sessionId: string) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly onOpenButler?: () => void;
  readonly onOpenBrowser?: (workspaceId: string, url: string) => void;
}

const MobileChatTurnList = memo(function MobileChatTurnList({
  turns,
  workspaceId,
  onOpenArtifactPreview,
  onOpenOriginSession,
  onOpenSession,
  onOpenWorkflowRun,
  onOpenButler,
  onOpenBrowser,
}: MobileChatTurnListProps) {
  const invokeOpenArtifact = useCallback(
    (artifactId: string) => {
      if (workspaceId && onOpenArtifactPreview) {
        onOpenArtifactPreview(workspaceId, artifactId);
      }
    },
    [onOpenArtifactPreview, workspaceId],
  );
  const handleOpenArtifact = workspaceId && onOpenArtifactPreview ? invokeOpenArtifact : undefined;

  const handleOpenUrl = useCallback(
    (url: string) => {
      if (workspaceId && onOpenBrowser && isLoopbackHttpUrl(url)) {
        onOpenBrowser(workspaceId, url);
        return;
      }
      openExternalUrl(url);
    },
    [onOpenBrowser, workspaceId],
  );

  return (
    <>
      {turns.map((turn) => (
        <div key={turn.id} data-turn-id={turn.id} className="min-w-0">
          <MessageTurn
            turn={turn}
            enableAnnotations
            compact
            mobile
            onOpenArtifact={handleOpenArtifact}
            onOpenOriginSession={onOpenOriginSession}
            onOpenSession={onOpenSession}
            onOpenWorkflowRun={onOpenWorkflowRun}
            onOpenButler={onOpenButler}
            onOpenUrl={handleOpenUrl}
          />
        </div>
      ))}
    </>
  );
});

export function MobileChatStream({
  workspaceId,
  sessionId,
  turns,
  hasMore = false,
  onLoadMore,
  isLoading = false,
  loadError,
  onRetry,
  selectionHostRef,
  selectionOverlaySlot,
  onOpenArtifactPreview,
  onOpenOriginSession,
  onOpenSession,
  onOpenWorkflowRun,
  onOpenButler,
  onOpenBrowser,
  onOpenSideChat,
}: MobileChatStreamProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const fallbackHostRef = useRef<HTMLDivElement>(null);
  const hostRef = selectionHostRef ?? fallbackHostRef;
  const resetKey = `${workspaceId ?? ''}:${sessionId ?? ''}`;

  const createAnnotation = useWorkbenchStore((s) => s.createAnnotation);
  const appendSideQuote = useWorkbenchStore((s) => s.appendSideQuote);

  const selectionEngine = useMobileSelectionEngine({
    hostRef,
    enabled: Boolean(sessionId && turns.length > 0),
  });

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
    setManualMode,
  } = useChatAutoScroll({
    scrollRef,
    contentRef,
    resetKey,
    lastTurn,
    contentSignature: `${turns.length}:${lastTurn?.id ?? ''}:${lastTurn?.status ?? ''}:${lastTurn?.items.length ?? 0}:${lastTextLen}`,
  });

  const { isLoadingMore, loadMoreError, handleLoadMore } = usePrependScrollAnchor({
    scrollRef,
    sentinelRef: topSentinelRef,
    resetKey,
    firstTurnId: turns[0]?.id ?? null,
    hasMore,
    onLoadMore,
    onBeforeLoadMore: setManualMode,
  });

  return (
    <div
      ref={hostRef}
      className="relative flex min-h-0 flex-1 flex-col [&_[data-annotatable=true]]:select-none [&_[data-annotatable=true]]:[-webkit-touch-callout:none]"
    >
      <div
        ref={scrollRef}
        data-mobile-chat-scroll="true"
        tabIndex={-1}
        onScroll={handleScroll}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        onPointerDown={handleUserScrollIntent}
        className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain px-3.5 pt-4 pb-6 focus:outline-none"
      >
        {turns.length === 0 && isLoading ? (
          <ConversationLoadingStage variant="session" ariaLabel="正在加载会话消息" />
        ) : turns.length === 0 && loadError && onRetry ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-4 py-5 text-[12.5px] text-muted-foreground">
            <Button variant="outline" size="xs" onClick={onRetry} className="gap-1.5 rounded-xl">
              <RefreshCw className="size-3.5" />
              重试
            </Button>
          </div>
        ) : (
          <div ref={contentRef} className="flex min-w-0 flex-col gap-5">
            {(hasMore || isLoadingMore || loadMoreError) && onLoadMore ? (
              <div
                ref={topSentinelRef}
                data-load-earlier-sentinel="true"
                className="flex h-6 shrink-0 items-center justify-center"
              >
                {isLoadingMore ? (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <Loader2 className="size-3 motion-safe:animate-spin" />
                    <span>加载历史消息…</span>
                  </div>
                ) : loadMoreError ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => void handleLoadMore()}
                    className="gap-1.5 rounded-xl text-[11.5px] text-secondary-foreground"
                  >
                    <RefreshCw className="size-3" />
                    重试
                  </Button>
                ) : null}
              </div>
            ) : null}
            <MobileChatTurnList
              turns={turns}
              workspaceId={workspaceId}
              onOpenArtifactPreview={onOpenArtifactPreview}
              onOpenOriginSession={onOpenOriginSession}
              onOpenSession={onOpenSession}
              onOpenWorkflowRun={onOpenWorkflowRun}
              onOpenButler={onOpenButler}
              onOpenBrowser={onOpenBrowser}
            />
          </div>
        )}
      </div>

      <ScrollToBottomButton
        visible={showScrollToBottom}
        onClick={scrollToBottom}
        buttonRef={scrollToBottomBtnRef}
      />

      {selectionOverlaySlot ?? (
        <MobileSelectionOverlay
          selection={selectionEngine.selection}
          onStartHandleDrag={selectionEngine.startHandleDrag}
          onAnnotate={() => {
            if (!sessionId) return;
            const captured = selectionEngine.captureAnchor();
            selectionEngine.clearSelection();
            if (captured) {
              void createAnnotation(sessionId, captured.anchor, captured.rect);
            }
          }}
          onSideChat={() => {
            if (!sessionId) return;
            const captured = selectionEngine.captureAnchor();
            selectionEngine.clearSelection();
            if (captured) {
              const matchedTurn = turns.find((t) => t.id === captured.anchor.turnId);
              void appendSideQuote(sessionId, {
                id: `qt_${Date.now().toString(36)}`,
                sourceSessionId: sessionId,
                turnId: captured.anchor.turnId,
                turnSeq: matchedTurn?.seq ?? 1,
                itemId: captured.anchor.itemId,
                quote: captured.anchor.quote,
              });
              onOpenSideChat();
            }
          }}
          onCopy={(quote) => {
            const copyPromise = copyTextToClipboard(quote);
            selectionEngine.clearSelection();
            void copyPromise.then((ok) => {
              notifyToast(ok ? 'success' : 'error', ok ? '已复制' : '复制失败');
            });
          }}
        />
      )}
    </div>
  );
}
