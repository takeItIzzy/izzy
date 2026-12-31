import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ButlerEntityRef } from '@izzy/shared';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { ConversationLoadingStage } from '@/components/patterns/ConversationLoadingStage';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useButlerStore } from '@/store/butlerStore';
import { isRenderableButlerEntry } from '@/store/butlerWsReducer';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerAvatarCanvas } from './ButlerAvatarCanvas';
import { ConfirmationBlock, DispatchStepsPill, EntityJumpCard } from './ButlerEntryCards';
import { buildButlerVirtualItems } from './butlerTimelineSelector';
import { useButlerVirtualFeed } from './useButlerVirtualFeed';

const BUTLER_QUICK_PROMPTS = [
  '帮我看看现在有哪些工作区和未完成任务',
  '把登录超时的问题建个任务，顺便看看有没有能直接复用的工作区',
  '如果要发版，先帮我拟一个回归流程方案，我确认后再创建工作流',
] as const;

const VirtualRowSlot = memo(function VirtualRowSlot({
  itemKey,
  offset,
  registerItemNode,
  children,
}: {
  readonly itemKey: string;
  readonly offset: number;
  readonly registerItemNode: (key: string, node: HTMLElement | null) => void;
  readonly children: ReactNode;
}) {
  const handleRef = useCallback(
    (node: HTMLDivElement | null) => {
      registerItemNode(itemKey, node);
    },
    [itemKey, registerItemNode],
  );

  return (
    <div
      data-virtual-key={itemKey}
      ref={handleRef}
      style={{ transform: `translate3d(0, ${offset}px, 0)` }}
      className="absolute inset-x-0 top-0"
    >
      {children}
    </div>
  );
});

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
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  if (!entry || !isRenderableButlerEntry(entry)) return null;

  if (entry.role === 'user') {
    return (
      <div className="flex justify-end">
        <div
          className={cn(
            'min-w-0 rounded-[16px] rounded-tr-none [background:var(--ds-butler-user-bg)] px-4 py-2.5 leading-relaxed [color:var(--ds-butler-user-fg)] shadow-card text-pretty',
            mobile ? 'max-w-full text-[14.5px]' : 'max-w-[78%] text-[13.5px]',
          )}
        >
          <MarkdownProse
            content={entry.text.trim()}
            theme={theme}
            tone="inverted"
            breaks
            onOpenUrl={mobile ? undefined : openUrlInBrowser}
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
              'min-w-0 w-fit border border-border/90 px-3.5 py-2.5 leading-relaxed text-foreground shadow-xs text-pretty',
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
              onOpenUrl={mobile ? undefined : openUrlInBrowser}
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
          <p
            className={cn(
              'text-[12px] text-destructive text-pretty',
              mobile ? 'max-w-full' : 'max-w-[92%]',
            )}
          >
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
  const scrollRef = externalScrollRef ?? internalScrollRef;
  const mobile = variant === 'mobile';

  const entryOrder = useButlerStore((s) => s.entryOrder);
  const timelineVersion = useButlerStore((s) => s.timelineVersion);
  const unreadDividerEntryId = useButlerStore((s) => s.sessionUnreadDividerEntryId);
  const hasMore = useButlerStore((s) => s.hasMore);
  const loadingOlder = useButlerStore((s) => s.loadingOlder);
  const hydrated = useButlerStore((s) => s.hydrated);
  const loadOlderEntries = useButlerStore((s) => s.loadOlderEntries);
  const lastEntryId = entryOrder[entryOrder.length - 1];
  const tailEntry = useButlerStore((s) => (lastEntryId ? s.entriesById[lastEntryId] : undefined));

  const items = useMemo(
    () =>
      timelineVersion >= 0
        ? buildButlerVirtualItems(
            entryOrder,
            useButlerStore.getState().entriesById,
            undefined,
            unreadDividerEntryId,
          )
        : [],
    [entryOrder, unreadDividerEntryId, timelineVersion],
  );

  const tailSignature =
    tailEntry?.role === 'assistant'
      ? `${tailEntry.id}:${tailEntry.status}:${tailEntry.bubbles.length}:${tailEntry.bubbles.at(-1)?.text.length ?? 0}:${tailEntry.steps.length}:${tailEntry.entityRefs.length}:${tailEntry.confirmations.length}`
      : `${entryOrder.length}:${tailEntry?.id ?? ''}`;

  const gap = mobile ? 16 : 20;
  const paddingY = mobile ? 16 : 24;

  const {
    visibleItems,
    totalContainerHeight,
    showScrollBottom,
    handleScroll,
    handleUserScrollIntent,
    registerItemNode,
    scrollToBottom,
  } = useButlerVirtualFeed({
    scrollRef,
    items,
    gap,
    paddingTop: paddingY,
    paddingBottom: paddingY,
    hasMore,
    loadingOlder,
    tailSignature,
    onLoadOlder: () => void loadOlderEntries(),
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
              <span className="text-pretty">{prompt}</span>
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
      onScroll={handleScroll}
      onWheel={handleUserScrollIntent}
      onTouchStart={handleUserScrollIntent}
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain',
        mobile ? 'px-3' : 'px-4 md:px-6',
      )}
    >
      <div className="mx-auto w-full max-w-3xl">
        {loadingOlder ? (
          <div className="flex items-center justify-center gap-1.5 pt-3 text-[11.5px] text-muted-foreground">
            <Loader2 className="size-3 motion-safe:animate-spin" />
            <span>加载历史消息…</span>
          </div>
        ) : null}

        <div style={{ height: `${totalContainerHeight}px` }} className="relative w-full">
          {visibleItems.map(({ item, offset }) => (
            <VirtualRowSlot
              key={item.key}
              itemKey={item.key}
              offset={offset}
              registerItemNode={registerItemNode}
            >
              {item.kind === 'date_divider' ? (
                <div className="py-1 text-center text-[11px] text-muted-foreground/80 select-none">
                  {item.label}
                </div>
              ) : item.kind === 'unread_divider' ? (
                <div
                  role="separator"
                  aria-label="新消息"
                  data-butler-unread-divider="true"
                  className="flex items-center gap-3 py-1 select-none"
                >
                  <span className="h-px flex-1 bg-gradient-to-r from-transparent via-primary/35 to-primary/35" />
                  <span className="text-[11px] font-medium tracking-wide text-primary-text">
                    新消息
                  </span>
                  <span className="h-px flex-1 bg-gradient-to-l from-transparent via-primary/35 to-primary/35" />
                </div>
              ) : (
                <ButlerEntryRow
                  entryId={item.entryId}
                  mobile={mobile}
                  onResolveConfirmation={onResolveConfirmation}
                  onOpenEntity={onOpenEntity}
                  onOpenArtifact={onOpenArtifact}
                />
              )}
            </VirtualRowSlot>
          ))}
        </div>
      </div>
    </div>
  );
}
