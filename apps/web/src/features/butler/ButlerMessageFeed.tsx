import { memo, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { ButlerEntityRef } from '@izzy/shared';
import { ArrowUpRight, Loader2, RefreshCw } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { ConversationLoadingStage } from '@/components/patterns/ConversationLoadingStage';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { Button } from '@/components/ui/button';
import { usePrependScrollAnchor } from '@/features/chat/usePrependScrollAnchor';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { cn } from '@/lib/utils';
import { findFirstUnreadEntryId } from '@/store/butlerEntryMerge';
import { useButlerStore } from '@/store/butlerStore';
import { isRenderableButlerEntry } from '@/store/butlerWsReducer';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerAvatarCanvas } from './ButlerAvatarCanvas';
import { ConfirmationBlock, DispatchStepsPill, EntityJumpCard } from './ButlerEntryCards';
import { buildButlerTimelineItems, type ButlerTimelineItem } from './butlerTimelineSelector';
import { useButlerFeedScroll } from './useButlerFeedScroll';

const BUTLER_QUICK_PROMPTS = [
  '帮我看看现在有哪些工作区和未完成任务',
  '把登录超时的问题建个任务，顺便看看有没有能直接复用的工作区',
  '如果要发版，先帮我拟一个回归流程方案，我确认后再创建工作流',
] as const;

const ButlerEntryRow = memo(function ButlerEntryRow({
  entryId,
  mobile,
  onResolveConfirmation,
  onOpenEntity,
  onOpenArtifact,
}: {
  readonly entryId: string;
  readonly mobile: boolean;
  readonly onResolveConfirmation: (
    confirmationId: string,
    decision: 'confirmed' | 'dismissed',
  ) => void;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
  readonly onOpenArtifact?: (artifactId: string) => void;
}) {
  const entry = useButlerStore((s) => s.entriesById[entryId]);
  const resolvingMap = useButlerStore((s) => s.resolvingConfirmationIds);
  const theme = useWorkbenchStore((s) => s.theme);
  const nav = useWorkbenchNavigation();
  if (!entry || !isRenderableButlerEntry(entry)) return null;

  if (entry.role === 'user') {
    return (
      <div className="flex justify-end">
        <div
          className={cn(
            'min-w-0 rounded-[16px] rounded-tr-none [background:var(--ds-butler-user-bg)] px-4 py-2.5 leading-relaxed [color:var(--ds-butler-user-fg)] shadow-card',
            mobile ? 'max-w-full text-[14.5px]' : 'max-w-[78%] text-[13.5px]',
          )}
        >
          <MarkdownProse
            content={entry.text.trim()}
            theme={theme}
            tone="inverted"
            breaks
            onOpenUrl={mobile ? undefined : nav.openUrl}
            onOpenExternalUrl={mobile ? undefined : openExternalUrl}
          />
        </div>
      </div>
    );
  }

  const isRunning = entry.status === 'running';
  const visibleBubbles = entry.bubbles
    .map((b) => ({ id: b.id, text: b.text.trim() }))
    .filter((b) => b.text.length > 0);
  return (
    <div className="flex items-start gap-2">
      <ButlerAvatarCanvas size={mobile ? 40 : 38} mode={isRunning ? 'working' : 'idle'} />
      <div className="mt-2 flex min-w-0 flex-1 flex-col gap-2">
        {visibleBubbles.map((bubble, idx) => (
          <div
            key={bubble.id}
            className={cn(
              'min-w-0 w-fit border border-border/90 px-3.5 py-2.5 leading-relaxed text-foreground shadow-xs',
              idx === 0 ? 'rounded-[16px] rounded-tl-none' : 'rounded-[16px]',
              mobile
                ? 'max-w-full [background:var(--ds-mobile-glass-bg-elevated)] text-[14.5px] backdrop-blur-md'
                : 'max-w-[92%] bg-card text-[13.5px]',
            )}
          >
            <MarkdownProse
              content={bubble.text}
              theme={theme}
              breaks
              onOpenUrl={mobile ? undefined : nav.openUrl}
              onOpenExternalUrl={mobile ? undefined : openExternalUrl}
            />
          </div>
        ))}

        {entry.steps.length > 0 || (isRunning && entry.liveStatus) ? (
          <DispatchStepsPill
            steps={entry.steps}
            running={isRunning}
            liveStatus={entry.liveStatus}
            mobile={mobile}
          />
        ) : null}

        {entry.confirmations.map((card) => (
          <ConfirmationBlock
            key={card.id}
            card={card}
            mobile={mobile}
            busy={Boolean(resolvingMap[card.id])}
            onResolve={(decision) => onResolveConfirmation(card.id, decision)}
          />
        ))}

        {entry.errorMessage && entry.status !== 'completed' ? (
          <p className={cn('text-[12px] text-destructive', mobile ? 'max-w-full' : 'max-w-[92%]')}>
            {entry.errorMessage}
          </p>
        ) : null}

        {entry.entityRefs.length > 0 ? (
          <div className="flex flex-col gap-2 pt-0.5">
            {entry.entityRefs.map((entity) => (
              <EntityJumpCard
                key={`${entity.kind}:${entity.id}`}
                entity={entity}
                mobile={mobile}
                onOpenEntity={onOpenEntity}
                onOpenArtifact={onOpenArtifact}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
});

const ButlerTimelineList = memo(function ButlerTimelineList({
  items,
  mobile,
  onResolveConfirmation,
  onOpenEntity,
  onOpenArtifact,
}: {
  readonly items: readonly ButlerTimelineItem[];
  readonly mobile: boolean;
  readonly onResolveConfirmation: (
    confirmationId: string,
    decision: 'confirmed' | 'dismissed',
  ) => void;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
  readonly onOpenArtifact?: (artifactId: string) => void;
}) {
  return (
    <>
      {items.map((item) =>
        item.kind === 'date_divider' ? (
          <div
            key={item.key}
            className="py-1 text-center text-[11px] text-muted-foreground/80 select-none"
          >
            {item.label}
          </div>
        ) : item.kind === 'unread_divider' ? (
          <div
            key={item.key}
            role="separator"
            aria-label="新消息"
            data-butler-unread-divider="true"
            className="flex items-center gap-3 py-1 select-none"
          >
            <span className="h-px flex-1 bg-gradient-to-r from-transparent via-primary/35 to-primary/35" />
            <span className="text-[11px] font-medium tracking-wide text-primary-text">新消息</span>
            <span className="h-px flex-1 bg-gradient-to-l from-transparent via-primary/35 to-primary/35" />
          </div>
        ) : (
          <div key={item.key} data-butler-entry-id={item.entryId} className="min-w-0">
            <ButlerEntryRow
              entryId={item.entryId}
              mobile={mobile}
              onResolveConfirmation={onResolveConfirmation}
              onOpenEntity={onOpenEntity}
              onOpenArtifact={onOpenArtifact}
            />
          </div>
        ),
      )}
    </>
  );
});

export interface ButlerMessageFeedProps {
  readonly scrollRef?: RefObject<HTMLDivElement | null>;
  readonly variant: 'desktop' | 'mobile';
  readonly onQuickPrompt: (prompt: string) => void;
  readonly onResolveConfirmation: (
    confirmationId: string,
    decision: 'confirmed' | 'dismissed',
  ) => void;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onScrollStateChange?: (
    showScrollBottom: boolean,
    scrollToBottom: (b?: ScrollBehavior) => void,
  ) => void;
}

export function ButlerMessageFeed({
  scrollRef: externalScrollRef,
  variant,
  onQuickPrompt,
  onResolveConfirmation,
  onOpenEntity,
  onOpenArtifact,
  onScrollStateChange,
}: ButlerMessageFeedProps) {
  const internalScrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const scrollRef = externalScrollRef ?? internalScrollRef;
  const mobile = variant === 'mobile';

  const entryOrder = useButlerStore((s) => s.entryOrder);
  const timelineVersion = useButlerStore((s) => s.timelineVersion);
  const isViewing = useButlerStore((s) => s.isViewing);
  const hasUnread = useButlerStore((s) => s.hasUnread);
  const pendingUnreadEntryId = useButlerStore((s) => s.pendingUnreadEntryId);
  const latestNotifiableSeq = useButlerStore((s) => s.latestNotifiableSeq);
  const lastReadEntrySeq = useButlerStore((s) => s.lastReadEntrySeq);
  const unreadDividerEntryId = useButlerStore((s) => s.sessionUnreadDividerEntryId);
  const hasMore = useButlerStore((s) => s.hasMore);
  const hydrated = useButlerStore((s) => s.hydrated);
  const loadOlderEntries = useButlerStore((s) => s.loadOlderEntries);
  const setSavedScrollAnchor = useButlerStore((s) => s.setSavedScrollAnchor);
  const lastEntryId = entryOrder[entryOrder.length - 1];
  const tailEntry = useButlerStore((s) => (lastEntryId ? s.entriesById[lastEntryId] : undefined));

  const items = useMemo(
    () =>
      timelineVersion >= 0
        ? buildButlerTimelineItems(
            entryOrder,
            useButlerStore.getState().entriesById,
            undefined,
            unreadDividerEntryId,
          )
        : [],
    [entryOrder, unreadDividerEntryId, timelineVersion],
  );

  const firstEntryId = useMemo(
    () => items.find((item) => item.kind === 'entry')?.entryId ?? null,
    [items],
  );

  const lastUserEntryId = useMemo(() => {
    const entriesById = useButlerStore.getState().entriesById;
    for (let i = entryOrder.length - 1; i >= 0; i -= 1) {
      const id = entryOrder[i]!;
      if (entriesById[id]?.role === 'user') return id;
    }
    return null;
  }, [entryOrder]);
  const lastUserEntrySeq = useButlerStore((s) =>
    lastUserEntryId ? (s.entriesById[lastUserEntryId]?.seq ?? 0) : 0,
  );
  const maxEntrySeq = tailEntry?.seq ?? 0;

  const pendingUnreadTargetEntryId = useMemo(() => {
    if (timelineVersion < 0 || isViewing || unreadDividerEntryId !== null) return null;
    if (!hasUnread && pendingUnreadEntryId === null && latestNotifiableSeq <= lastReadEntrySeq) {
      return null;
    }
    return (
      pendingUnreadEntryId ??
      findFirstUnreadEntryId(entryOrder, useButlerStore.getState().entriesById, lastReadEntrySeq)
    );
  }, [
    entryOrder,
    hasUnread,
    isViewing,
    lastReadEntrySeq,
    latestNotifiableSeq,
    pendingUnreadEntryId,
    timelineVersion,
    unreadDividerEntryId,
  ]);

  const tailSignature =
    tailEntry?.role === 'assistant'
      ? `${entryOrder.length}:${tailEntry.id}:${tailEntry.status}:${tailEntry.bubbles.length}:${tailEntry.bubbles.at(-1)?.text.length ?? 0}:${tailEntry.steps.length}:${tailEntry.entityRefs.length}:${tailEntry.confirmations.length}`
      : `${entryOrder.length}:${tailEntry?.id ?? ''}`;

  const {
    showScrollBottom,
    isAutoLoadPausedRef,
    handleScroll,
    handleUserScrollIntent,
    scrollToBottom,
    setManualMode,
  } = useButlerFeedScroll({
    scrollRef,
    contentRef,
    hasItems: items.length > 0,
    isViewing,
    unreadDividerEntryId,
    pendingUnreadTargetEntryId,
    lastUserEntryId,
    lastUserEntrySeq,
    maxEntrySeq,
    tailSignature,
    getSavedScrollAnchor: () => useButlerStore.getState().savedScrollAnchor,
    onSaveScrollAnchor: setSavedScrollAnchor,
  });

  const { isLoadingMore, loadMoreError, handleLoadMore } = usePrependScrollAnchor({
    scrollRef,
    sentinelRef: topSentinelRef,
    resetKey: 'butler',
    firstTurnId: firstEntryId,
    anchorAttr: 'data-butler-entry-id',
    hasMore,
    onLoadMore: loadOlderEntries,
    onBeforeLoadMore: setManualMode,
    isAutoLoadPausedRef,
  });

  useEffect(() => {
    onScrollStateChange?.(showScrollBottom, scrollToBottom);
  }, [onScrollStateChange, scrollToBottom, showScrollBottom]);

  if (!hydrated && entryOrder.length === 0) {
    return (
      <ConversationLoadingStage
        variant="butler"
        ariaLabel="正在加载管家消息"
        renderCenterpiece={({ burstSeq }) => (
          <ButlerAvatarCanvas
            size={mobile ? 64 : 68}
            mode="working"
            showShadow
            greetSeq={burstSeq}
          />
        )}
      />
    );
  }

  if (entryOrder.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4 py-12 text-center">
        <div className="flex flex-col items-center gap-3">
          <ButlerAvatarCanvas size={mobile ? 68 : 64} showShadow interactive />
          <h2 className="text-[16px] font-semibold tracking-tight text-foreground text-balance">
            管家
          </h2>
          <p className="max-w-sm text-[13px] leading-relaxed text-muted-foreground text-pretty">
            在同一个对话窗口里直接安排工作区、任务和工作流。需要你确认时我会先停下来问你。
          </p>
        </div>
        <div className="flex w-full max-w-md flex-col gap-2">
          {BUTLER_QUICK_PROMPTS.map((prompt) => (
            <Button
              key={prompt}
              type="button"
              variant="outline"
              onClick={() => onQuickPrompt(prompt)}
              className={cn(
                'h-auto justify-between gap-2 rounded-xl border-border bg-card px-3.5 py-2.5 text-left text-[13px] font-normal whitespace-normal text-foreground shadow-card hover:border-border-strong hover:bg-card',
                mobile && 'min-h-11 [background:var(--ds-mobile-glass-bg)]',
              )}
            >
              <span>{prompt}</span>
              <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
            </Button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      data-butler-scroll="true"
      onScroll={handleScroll}
      onWheel={handleUserScrollIntent}
      onTouchStart={handleUserScrollIntent}
      onPointerDown={handleUserScrollIntent}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain',
        mobile ? 'px-3' : 'px-4 md:px-6',
      )}
    >
      <div className="mx-auto w-full max-w-3xl">
        <div
          ref={contentRef}
          className={cn('flex min-w-0 flex-col', mobile ? 'gap-4 py-4' : 'gap-5 py-6')}
        >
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

          <ButlerTimelineList
            items={items}
            mobile={mobile}
            onResolveConfirmation={onResolveConfirmation}
            onOpenEntity={onOpenEntity}
            onOpenArtifact={onOpenArtifact}
          />
        </div>
      </div>
    </div>
  );
}
