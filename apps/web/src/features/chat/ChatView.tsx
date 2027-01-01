import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMentionsAsPlainText } from '@izzy/shared';
import type { Annotation, Turn } from '@izzy/shared';
import { Loader2, RefreshCw } from 'lucide-react';
import { ConversationLoadingStage } from '@/components/patterns/ConversationLoadingStage';
import { ScrollToBottomButton } from '@/components/patterns/ScrollToBottomButton';
import { Button } from '@/components/ui/button';
import { WorkbenchNavigationOverride } from '@/features/navigation/WorkbenchNavigationContext';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  AnnotationPopover,
  type AnnotationPopoverCloseReason,
} from './annotations/AnnotationPopover';
import { highlightRegistry } from './annotations/highlightRegistry';
import { SelectionToolbar } from './annotations/SelectionToolbar';
import { useTextSelection, type ActiveTextSelection } from './annotations/useTextSelection';
import { ChatTurnTimeline, formatTurnTimelinePreview } from './ChatTurnTimeline';
import { computeTurnScrollTop } from './chatScrollLogic';
import { requestMainComposerFocus } from './composerFocusSignal';
import { MessageTurn } from './MessageTurn';
import { useChatAutoScroll } from './useChatAutoScroll';
import { useChatJumpToAnchor } from './useChatJumpToAnchor';
import { useEnsureSessionHydrated } from './useEnsureSessionHydrated';
import { usePrependScrollAnchor } from './usePrependScrollAnchor';
import { useWorktreeDiffStat } from './WorktreeDiffBadge';

const EMPTY_TURNS: readonly Turn[] = [];

export function ChatView() {
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const turnsBySession = useWorkbenchStore((s) => s.turnsBySession);
  const hasMoreTurnsBySession = useWorkbenchStore((s) => s.hasMoreTurnsBySession);
  const loadingTurnsBySession = useWorkbenchStore((s) => s.loadingTurnsBySession);
  const turnLoadErrorBySession = useWorkbenchStore((s) => s.turnLoadErrorBySession);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const annotationsById = useWorkbenchStore((s) => s.annotationsById);
  const activeAnnotationPopover = useWorkbenchStore((s) => s.activeAnnotationPopover);
  const jumpRequest = useWorkbenchStore((s) => s.jumpRequest);
  const loadMoreTurns = useWorkbenchStore((s) => s.loadMoreTurns);
  const retrySessionTurns = useWorkbenchStore((s) => s.retrySessionTurns);
  const hydrateTurnItems = useWorkbenchStore((s) => s.hydrateTurnItems);
  const createAnnotation = useWorkbenchStore((s) => s.createAnnotation);
  const updateAnnotationComment = useWorkbenchStore((s) => s.updateAnnotationComment);
  const deleteAnnotation = useWorkbenchStore((s) => s.deleteAnnotation);
  const openAnnotationPopover = useWorkbenchStore((s) => s.openAnnotationPopover);
  const closeAnnotationPopover = useWorkbenchStore((s) => s.closeAnnotationPopover);
  const requestJumpToAnchor = useWorkbenchStore((s) => s.requestJumpToAnchor);
  const clearJumpRequest = useWorkbenchStore((s) => s.clearJumpRequest);
  const appendSideQuote = useWorkbenchStore((s) => s.appendSideQuote);
  const setTabSideChatOpen = useWorkbenchStore((s) => s.setTabSideChatOpen);
  const selectSideSession = useWorkbenchStore((s) => s.selectSideSession);

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const activeMainSessionId = resolveActiveMainSessionId({
    workspaceId: activeWorkspaceId,
    workspacesById,
    sessionsById,
    primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace,
  });
  const session = activeMainSessionId ? sessionsById[activeMainSessionId] : undefined;
  const rawTurns = session ? turnsBySession[session.id] : undefined;
  const turns = useMemo(() => rawTurns ?? EMPTY_TURNS, [rawTurns]);
  const hasMore = session ? Boolean(hasMoreTurnsBySession[session.id]) : false;
  const isArchived = workspace?.status === 'archived';
  useEnsureSessionHydrated({ sessionId: session?.id });

  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const turnElsRef = useRef<Map<string, HTMLDivElement>>(new Map());

  const { selection, clearSelection } = useTextSelection({
    containerRef: scrollRef,
    enabled: Boolean(workspace && session && turns.length > 0),
  });

  const lastTurn = turns[turns.length - 1];
  const lastTurnId = lastTurn?.id ?? null;
  const lastItemsCount = lastTurn?.items.length ?? 0;
  const lastTextLen =
    lastTurn?.items.reduce(
      (acc, it) => acc + (it.type === 'assistant_text' ? it.text.length : 0),
      0,
    ) ?? 0;

  const diffStat = useWorktreeDiffStat(workspace, lastTurn);
  const showDiffBadge = Boolean(
    diffStat?.available && (diffStat.additions > 0 || diffStat.deletions > 0),
  );

  const turnIdsKey = useMemo(() => turns.map((t) => t.id).join(','), [turns]);

  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const timelineItems = useMemo(
    () =>
      turns.map((turn) => ({
        id: turn.id,
        seq: turn.seq,
        preview: formatTurnTimelinePreview(
          formatMentionsAsPlainText(turn.userText, (ref) =>
            ref.kind === 'task' ? (tasksById[ref.id]?.title ?? '已删除任务') : undefined,
          ),
          turn.userAttachments.map((att) => att.name),
        ),
      })),
    [turns, tasksById],
  );

  const resolvedActiveTurnId =
    activeTurnId && turns.some((t) => t.id === activeTurnId) ? activeTurnId : lastTurnId;

  const handleScrollMetrics = useCallback(
    ({ scrollTop, distanceFromBottom }: { scrollTop: number; distanceFromBottom: number }) => {
      if (turns.length === 0) return;
      if (scrollTop <= 24) {
        setActiveTurnId(turns[0]!.id);
      } else if (distanceFromBottom <= 48) {
        setActiveTurnId(turns[turns.length - 1]!.id);
      }
    },
    [turns],
  );

  const sessionId = session?.id ?? null;
  const resetKey = `${activeWorkspaceId ?? ''}:${sessionId ?? ''}`;
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const isSmoothJumpingRef = useRef(false);
  const smoothJumpCleanupRef = useRef<(() => void) | null>(null);

  const clearSmoothJump = useCallback(() => {
    isSmoothJumpingRef.current = false;
    if (smoothJumpCleanupRef.current) {
      smoothJumpCleanupRef.current();
      smoothJumpCleanupRef.current = null;
    }
  }, []);

  useEffect(() => () => clearSmoothJump(), [resetKey, clearSmoothJump]);

  const {
    showScrollToBottom,
    scrollToBottomBtnRef,
    handleScroll,
    handleUserScrollIntent,
    scrollToBottom,
    setManualMode,
    pinToBottom,
  } = useChatAutoScroll({
    scrollRef,
    contentRef,
    resetKey,
    lastTurn,
    contentSignature: `${turns.length}:${lastTurnId ?? ''}:${lastTurn?.status ?? ''}:${lastItemsCount}:${lastTextLen}:${showDiffBadge ? '1' : '0'}`,
    onScrollMetrics: handleScrollMetrics,
  });

  useEffect(() => {
    clearSelection(true);
    closeAnnotationPopover();
  }, [activeWorkspaceId, session?.id, clearSelection, closeAnnotationPopover]);

  useEffect(() => {
    highlightRegistry.setActiveAnnotation(activeAnnotationPopover?.annotationId ?? null);
  }, [activeAnnotationPopover]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !turnIdsKey) return;

    const orderedIds = turnIdsKey.split(',');
    const intersecting = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.turnId;
          if (!id) continue;
          if (entry.isIntersecting) {
            intersecting.add(id);
          } else {
            intersecting.delete(id);
          }
        }
        if (intersecting.size > 0) {
          const firstVisible = orderedIds.find((id) => intersecting.has(id));
          if (firstVisible) {
            setActiveTurnId(firstVisible);
          }
        }
      },
      { root, rootMargin: '-15% 0px -75% 0px', threshold: 0 },
    );

    for (const id of orderedIds) {
      const el = turnElsRef.current.get(id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [activeWorkspaceId, session?.id, turnIdsKey]);

  const { isLoadingMore, loadMoreError, handleLoadMore, checkAutoLoad } = usePrependScrollAnchor({
    scrollRef,
    sentinelRef: topSentinelRef,
    resetKey,
    firstTurnId: turns[0]?.id ?? null,
    hasMore,
    onLoadMore: sessionId ? () => loadMoreTurns(sessionId) : undefined,
    onBeforeLoadMore: setManualMode,
    isAutoLoadPausedRef: isSmoothJumpingRef,
  });

  useChatJumpToAnchor({
    sessionId,
    turns,
    hasMore,
    jumpRequest,
    annotationsById,
    scrollRef,
    turnElsRef,
    loadMoreTurns,
    hydrateTurnItems,
    clearJumpRequest,
    openAnnotationPopover,
    setManualMode,
    setActiveTurnId,
  });

  const handleSelectTurn = useCallback(
    (turnId: string) => {
      const targetEl = turnElsRef.current.get(turnId);
      if (!targetEl) return;
      setActiveTurnId(turnId);
      if (turnId === lastTurnId) {
        pinToBottom();
      } else {
        setManualMode();
      }
      clearSmoothJump();
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const scrollEl = scrollRef.current;
      if (!reducedMotion && scrollEl) {
        isSmoothJumpingRef.current = true;
        const finishJump = () => {
          clearSmoothJump();
          checkAutoLoad();
        };
        scrollEl.addEventListener('scrollend', finishJump, { once: true });
        const timerId = window.setTimeout(finishJump, 700);
        smoothJumpCleanupRef.current = () => {
          scrollEl.removeEventListener('scrollend', finishJump);
          window.clearTimeout(timerId);
        };
      }
      if (scrollEl) {
        const nextTop = computeTurnScrollTop({
          scrollTop: scrollEl.scrollTop,
          containerTop: scrollEl.getBoundingClientRect().top,
          targetTop: targetEl.getBoundingClientRect().top,
        });
        scrollEl.scrollTo({ top: nextTop, behavior: reducedMotion ? 'auto' : 'smooth' });
      } else {
        targetEl.scrollIntoView({
          behavior: reducedMotion ? 'auto' : 'smooth',
          block: 'start',
        });
      }
      targetEl.focus({ preventScroll: true });
    },
    [checkAutoLoad, clearSmoothJump, lastTurnId, pinToBottom, setManualMode],
  );

  const handleAnnotateSelection = useCallback(
    (sel: ActiveTextSelection) => {
      if (!session) return;
      clearSelection(true);
      void createAnnotation(session.id, sel.anchor, sel.rect);
    },
    [session, clearSelection, createAnnotation],
  );

  const handleSideChatSelection = useCallback(
    (sel: ActiveTextSelection) => {
      if (!session) return;
      clearSelection(true);
      void appendSideQuote(session.id, {
        id: `qt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceSessionId: session.id,
        turnId: sel.anchor.turnId,
        turnSeq: sel.turnSeq,
        itemId: sel.anchor.itemId,
        quote: sel.anchor.quote,
      });
    },
    [session, clearSelection, appendSideQuote],
  );

  const handleSendAnnotationToSideChat = useCallback(
    (ann: Annotation) => {
      if (!session) return;
      const matchedTurn = turns.find((t) => t.id === ann.anchor.turnId);
      closeAnnotationPopover();
      void appendSideQuote(session.id, {
        id: `qt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceSessionId: session.id,
        turnId: ann.anchor.turnId,
        turnSeq: matchedTurn?.seq ?? 1,
        itemId: ann.anchor.itemId,
        quote: ann.anchor.quote,
        annotationId: ann.id,
        ...(ann.comment.trim() ? { annotationComment: ann.comment } : {}),
      });
    },
    [session, turns, closeAnnotationPopover, appendSideQuote],
  );

  const handleCloseAnnotationPopover = useCallback(
    (reason?: AnnotationPopoverCloseReason) => {
      closeAnnotationPopover();
      if (reason === 'save' || reason === 'escape') requestMainComposerFocus('any');
    },
    [closeAnnotationPopover],
  );
  const handleDeleteAnnotation = useCallback(
    async (annotationId: string) => {
      const ok = await deleteAnnotation(annotationId);
      if (ok) requestMainComposerFocus('any');
      return ok;
    },
    [deleteAnnotation],
  );

  const handleOpenOriginSession = useCallback(
    (originSessionId: string) => {
      if (!session) return;
      void selectSideSession(session.id, originSessionId);
      void setTabSideChatOpen(session.id, true);
    },
    [session, selectSideSession, setTabSideChatOpen],
  );

  if (!workspace || !session) {
    return null;
  }

  if (turns.length === 0) {
    const hasExpectedTurns = session.providerLocked || session.turnCount > 0;
    const turnLoadError = turnLoadErrorBySession[session.id];
    const isLoadingTurns = Boolean(
      loadingTurnsBySession[session.id] ||
      (rawTurns === undefined && !turnLoadError && hasExpectedTurns),
    );
    if (isLoadingTurns) {
      return (
        <div className="relative flex min-h-0 flex-1 overflow-clip">
          <ConversationLoadingStage variant="session" ariaLabel="正在加载会话消息" />
        </div>
      );
    }
    if (rawTurns === undefined && turnLoadError && hasExpectedTurns) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-4 py-5 text-[12.5px] text-muted-foreground">
          <Button
            variant="outline"
            size="xs"
            onClick={() => void retrySessionTurns(session.id)}
            className="gap-1.5 rounded-xl"
          >
            <RefreshCw className="size-3.5" />
            重试
          </Button>
        </div>
      );
    }
    if (workspace.status === 'active') {
      return hasExpectedTurns ? <div className="min-h-0 flex-1" /> : null;
    }
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-5 text-[12.5px] text-muted-foreground">
        暂无消息
      </div>
    );
  }

  const popoverAnnotation = activeAnnotationPopover
    ? (annotationsById[activeAnnotationPopover.annotationId] ?? null)
    : null;

  return (
    <WorkbenchNavigationOverride openSideSession={handleOpenOriginSession}>
      <div className="relative flex min-h-0 flex-1 overflow-clip">
        <ChatTurnTimeline
          items={timelineItems}
          activeTurnId={resolvedActiveTurnId}
          onSelectTurn={handleSelectTurn}
          hasMore={hasMore}
          onReachTop={() => void handleLoadMore()}
        />

        <div
          ref={scrollRef}
          data-chat-scroll="true"
          tabIndex={-1}
          onScroll={handleScroll}
          onWheel={handleUserScrollIntent}
          onTouchStart={handleUserScrollIntent}
          onPointerDown={handleUserScrollIntent}
          className={cn(
            'relative min-w-0 flex-1 overflow-x-hidden overflow-y-auto py-5 focus:outline-none',
            turns.length > 0 ? 'px-8 md:px-10' : 'px-4 md:px-6',
          )}
        >
          <div ref={contentRef} className="mx-auto flex max-w-3xl min-w-0 flex-col gap-6">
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
            {turns.map((turn, idx) => (
              <div
                key={turn.id}
                id={`turn-${turn.id}`}
                data-turn-id={turn.id}
                tabIndex={-1}
                ref={(el) => {
                  if (el) {
                    turnElsRef.current.set(turn.id, el);
                  } else {
                    turnElsRef.current.delete(turn.id);
                  }
                }}
                className="scroll-mt-5 focus:outline-none"
              >
                <MessageTurn
                  turn={turn}
                  enableAnnotations
                  diffStat={idx === turns.length - 1 && showDiffBadge ? diffStat : null}
                  onJumpToAnchor={requestJumpToAnchor}
                />
              </div>
            ))}
          </div>
        </div>

        <ScrollToBottomButton
          visible={showScrollToBottom}
          onClick={scrollToBottom}
          buttonRef={scrollToBottomBtnRef}
        />

        <SelectionToolbar
          selection={selection}
          isArchived={Boolean(isArchived)}
          onAnnotate={handleAnnotateSelection}
          onSideChat={handleSideChatSelection}
          onClear={() => clearSelection(true)}
        />

        <AnnotationPopover
          annotation={popoverAnnotation}
          rect={activeAnnotationPopover?.rect ?? null}
          isArchived={Boolean(isArchived)}
          onSaveComment={updateAnnotationComment}
          onDelete={handleDeleteAnnotation}
          onSendToSideChat={handleSendAnnotationToSideChat}
          onClose={handleCloseAnnotationPopover}
        />
      </div>
    </WorkbenchNavigationOverride>
  );
}
