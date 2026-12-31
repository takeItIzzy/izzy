import { useMemo, useRef, useState } from 'react';
import type { QuoteReference, Session, Turn } from '@izzy/shared';
import { Check, ChevronDown, Loader2, Plus, RefreshCw } from 'lucide-react';
import { ConversationLoadingStage } from '@/components/patterns/ConversationLoadingStage';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { MessageTurn } from '@/features/chat/MessageTurn';
import { useChatAutoScroll } from '@/features/chat/useChatAutoScroll';
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
import { usePrependScrollAnchor } from '@/features/chat/usePrependScrollAnchor';
import { cn } from '@/lib/utils';
import { resolveActiveSideSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { SideChatComposer } from './SideChatComposer';

const EMPTY_TURNS: readonly Turn[] = [];

interface SideChatDrawerProps {
  readonly workspaceId: string;
  readonly parentSessionId: string;
  readonly isArchived: boolean;
  readonly sideChatOpen: boolean;
}

export function SideChatDrawer({
  workspaceId,
  parentSessionId,
  isArchived,
  sideChatOpen,
}: SideChatDrawerProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [focusNonce, setFocusNonce] = useState(0);

  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const turnsBySession = useWorkbenchStore((s) => s.turnsBySession);
  const hasMoreTurnsBySession = useWorkbenchStore((s) => s.hasMoreTurnsBySession);
  const loadingTurnsBySession = useWorkbenchStore((s) => s.loadingTurnsBySession);
  const turnLoadErrorBySession = useWorkbenchStore((s) => s.turnLoadErrorBySession);
  const sideSessionIdsByParent = useWorkbenchStore((s) => s.sideSessionIdsByParent);
  const activeSideSessionByParent = useWorkbenchStore((s) => s.activeSideSessionByParent);
  const loadMoreTurns = useWorkbenchStore((s) => s.loadMoreTurns);
  const selectSideSession = useWorkbenchStore((s) => s.selectSideSession);
  const requestJumpToAnchor = useWorkbenchStore((s) => s.requestJumpToAnchor);

  const rawSideIds = sideSessionIdsByParent[parentSessionId];
  const sideSessions = useMemo<Session[]>(() => {
    const seen = new Set<string>();
    const list: Session[] = [];
    if (rawSideIds) {
      for (const id of rawSideIds) {
        const ses = sessionsById[id];
        if (ses && ses.kind === 'side' && !seen.has(id)) {
          seen.add(id);
          list.push(ses);
        }
      }
    }
    for (const ses of Object.values(sessionsById)) {
      if (ses.kind === 'side' && ses.parentSessionId === parentSessionId && !seen.has(ses.id)) {
        seen.add(ses.id);
        list.push(ses);
      }
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [rawSideIds, sessionsById, parentSessionId]);

  const activeSideSessionId = resolveActiveSideSessionId({
    parentSessionId,
    sessionsById,
    sideSessionIdsByParent,
    activeSideSessionByParent,
  });
  const activeSideSession = activeSideSessionId ? sessionsById[activeSideSessionId] : undefined;
  useEnsureSessionHydrated({ sessionId: activeSideSessionId, enabled: sideChatOpen });

  const rawTurns = activeSideSession ? turnsBySession[activeSideSession.id] : undefined;
  const turns = useMemo(() => rawTurns ?? EMPTY_TURNS, [rawTurns]);
  const hasMore = activeSideSession ? Boolean(hasMoreTurnsBySession[activeSideSession.id]) : false;
  const isLoadingSideTurns = Boolean(
    activeSideSession &&
    turns.length === 0 &&
    (loadingTurnsBySession[activeSideSession.id] ||
      (rawTurns === undefined &&
        !turnLoadErrorBySession[activeSideSession.id] &&
        (activeSideSession.turnCount > 0 || activeSideSession.providerLocked))),
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const resetKey = `${parentSessionId}:${activeSideSessionId ?? ''}`;
  const lastTurn = turns[turns.length - 1];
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
    onLoadMore: activeSideSession ? () => loadMoreTurns(activeSideSession.id) : undefined,
    onBeforeLoadMore: setManualMode,
  });

  const handleJumpQuote = (target: {
    turnId: string;
    itemId?: string;
    annotationId?: string;
    quote?: string;
  }) => {
    requestJumpToAnchor(target);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <Popover open={switcherOpen} onOpenChange={setSwitcherOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="h-7 max-w-[230px] min-w-0 shrink justify-between gap-1.5 rounded-xl border-border bg-card px-2.5 text-[12px] font-medium text-foreground shadow-xs"
            >
              <span className="truncate">{activeSideSession?.title ?? '新侧边会话'}</span>
              <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          </PopoverTrigger>

          <PopoverContent align="start" sideOffset={6} className="w-60 gap-0.5 p-1.5">
            {sideSessions.length === 0 ? (
              <div className="px-2 py-1.5 text-[12px] text-foreground">新侧边会话</div>
            ) : (
              sideSessions.map((ses) => {
                const selected = ses.id === activeSideSession?.id;
                return (
                  <Button
                    key={ses.id}
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setSwitcherOpen(false);
                      void selectSideSession(parentSessionId, ses.id);
                    }}
                    className={cn(
                      'h-auto w-full justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] font-normal',
                      selected ? 'bg-surface-active text-foreground' : 'text-secondary-foreground',
                    )}
                  >
                    <span className="truncate">{ses.title}</span>
                    {selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                  </Button>
                );
              })
            )}
          </PopoverContent>
        </Popover>

        {!isArchived ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              void selectSideSession(parentSessionId, null);
              setFocusNonce((n) => n + 1);
            }}
            className="h-7 shrink-0 gap-1 rounded-xl border-border bg-card px-2.5 text-[12px] font-medium text-foreground shadow-xs"
          >
            <Plus className="size-3.5" />
            <span>新建</span>
          </Button>
        ) : null}
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-clip">
        <div
          ref={scrollRef}
          tabIndex={-1}
          onScroll={handleScroll}
          onWheel={handleUserScrollIntent}
          onTouchStart={handleUserScrollIntent}
          onPointerDown={handleUserScrollIntent}
          className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-3.5 py-4 focus:outline-none"
        >
          {isLoadingSideTurns ? (
            <ConversationLoadingStage variant="session" size="sm" ariaLabel="正在加载侧边会话" />
          ) : activeSideSession && turns.length > 0 ? (
            <div ref={contentRef} className="flex min-w-0 flex-col gap-5">
              {hasMore || isLoadingMore || loadMoreError ? (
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

              {turns.map((turn) => (
                <div key={turn.id} data-turn-id={turn.id}>
                  <MessageTurn
                    turn={turn}
                    compact
                    enableAnnotations={false}
                    onJumpToAnchor={handleJumpQuote}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <ScrollToBottomButton
          visible={showScrollToBottom}
          onClick={scrollToBottom}
          buttonRef={scrollToBottomBtnRef}
        />
      </div>

      {!isArchived ? (
        <SideChatComposer
          workspaceId={workspaceId}
          parentSessionId={parentSessionId}
          session={activeSideSession}
          sideChatOpen={sideChatOpen}
          focusNonce={focusNonce}
          onJumpQuote={(q: QuoteReference) =>
            handleJumpQuote({
              turnId: q.turnId,
              itemId: q.itemId,
              annotationId: q.annotationId,
              quote: q.quote,
            })
          }
        />
      ) : null}
    </div>
  );
}
