import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Annotation, Turn } from '@izzy/shared';
import { notifyToast } from '@/components/patterns/notifyToast';
import type { AnchorRectSnapshot, JumpAnchorRequest } from '@/store/storeTypes';
import { highlightRegistry } from './annotations/highlightRegistry';
import { resolveAnchorToDomRange } from './annotations/textAnchor';
import { computeTurnScrollTop } from './chatScrollLogic';

const MAX_JUMP_LOAD_PAGES = 5;

export function useChatJumpToAnchor({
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
}: {
  readonly sessionId: string | null;
  readonly turns: readonly Turn[];
  readonly hasMore: boolean;
  readonly jumpRequest: JumpAnchorRequest | null;
  readonly annotationsById: Readonly<Record<string, Annotation>>;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly turnElsRef: RefObject<Map<string, HTMLDivElement>>;
  readonly loadMoreTurns: (sessionId: string) => Promise<boolean | void>;
  readonly hydrateTurnItems: (sessionId: string, turnId: string) => Promise<boolean>;
  readonly clearJumpRequest: () => void;
  readonly openAnnotationPopover: (annotationId: string, rect: AnchorRectSnapshot) => void;
  readonly setManualMode: () => void;
  readonly setActiveTurnId: (turnId: string) => void;
}): void {
  const [jumpProbeTick, setJumpProbeTick] = useState(0);
  const jumpLoadRef = useRef<{
    req: JumpAnchorRequest | null;
    attempts: number;
    loading: boolean;
  }>({ req: null, attempts: 0, loading: false });
  const hydratingTurnRef = useRef<string | null>(null);

  useEffect(() => {
    if (!jumpRequest || !sessionId) return;
    const turnEl = turnElsRef.current.get(jumpRequest.turnId);
    if (!turnEl) {
      if (jumpLoadRef.current.req !== jumpRequest) {
        jumpLoadRef.current = { req: jumpRequest, attempts: 0, loading: false };
      }
      if (jumpLoadRef.current.loading) return;
      if (hasMore && jumpLoadRef.current.attempts < MAX_JUMP_LOAD_PAGES) {
        jumpLoadRef.current.attempts += 1;
        jumpLoadRef.current.loading = true;
        void loadMoreTurns(sessionId).finally(() => {
          if (jumpLoadRef.current.req === jumpRequest) {
            jumpLoadRef.current.loading = false;
            setJumpProbeTick((n) => n + 1);
          }
        });
        return;
      }
      notifyToast('info', '未找到对应的历史消息');
      jumpLoadRef.current = { req: null, attempts: 0, loading: false };
      clearJumpRequest();
      return;
    }

    const ann = jumpRequest.annotationId ? annotationsById[jumpRequest.annotationId] : undefined;
    const targetItemId = ann?.anchor.itemId ?? jumpRequest.itemId;
    const targetTurn = turns.find((t) => t.id === jumpRequest.turnId);
    if (
      targetTurn?.collapsedTrace &&
      targetItemId &&
      !targetTurn.items.some((it) => it.id === targetItemId)
    ) {
      const hydrationKey = `${jumpRequest.nonce}:${targetTurn.id}`;
      if (hydratingTurnRef.current !== hydrationKey) {
        hydratingTurnRef.current = hydrationKey;
        void hydrateTurnItems(sessionId, targetTurn.id).finally(() => {
          if (hydratingTurnRef.current === hydrationKey) {
            hydratingTurnRef.current = null;
          }
          setJumpProbeTick((n) => n + 1);
        });
      }
      return;
    }

    jumpLoadRef.current = { req: null, attempts: 0, loading: false };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scrollBehavior = reducedMotion ? 'auto' : 'smooth';
    setManualMode();
    setActiveTurnId(jumpRequest.turnId);

    const blockEl = targetItemId
      ? turnEl.querySelector<HTMLElement>(
          `[data-annotatable="true"][data-turn-id="${CSS.escape(jumpRequest.turnId)}"][data-item-id="${CSS.escape(targetItemId)}"]`,
        )
      : null;

    const range =
      blockEl && (ann?.anchor || jumpRequest.quote)
        ? resolveAnchorToDomRange(
            blockEl,
            ann?.anchor ?? {
              quote: jumpRequest.quote!,
              prefix: '',
              suffix: '',
              startOffset: 0,
              endOffset: jumpRequest.quote!.length,
            },
          )
        : null;

    if (range) {
      const rangeRect = range.getBoundingClientRect();
      const scrollContainer = scrollRef.current;
      if (scrollContainer && rangeRect.height >= 0) {
        const containerRect = scrollContainer.getBoundingClientRect();
        const targetTop =
          scrollContainer.scrollTop +
          (rangeRect.top - containerRect.top) -
          scrollContainer.clientHeight * 0.35;
        scrollContainer.scrollTo({ top: Math.max(0, targetTop), behavior: scrollBehavior });
      }
      highlightRegistry.flashRange(range, 1200);
      if (jumpRequest.openPopover && jumpRequest.annotationId) {
        const annId = jumpRequest.annotationId;
        window.requestAnimationFrame(() => {
          const fresh = range.getBoundingClientRect();
          openAnnotationPopover(annId, {
            top: fresh.top,
            left: fresh.left,
            bottom: fresh.bottom,
            width: fresh.width,
            height: fresh.height,
          });
        });
      }
    } else {
      const scrollContainer = scrollRef.current;
      if (scrollContainer) {
        const nextTop = computeTurnScrollTop({
          scrollTop: scrollContainer.scrollTop,
          containerTop: scrollContainer.getBoundingClientRect().top,
          targetTop: turnEl.getBoundingClientRect().top,
        });
        scrollContainer.scrollTo({ top: nextTop, behavior: scrollBehavior });
      } else {
        turnEl.scrollIntoView({ behavior: scrollBehavior, block: 'start' });
      }
    }

    clearJumpRequest();
  }, [
    jumpRequest,
    jumpProbeTick,
    sessionId,
    hasMore,
    turns,
    annotationsById,
    scrollRef,
    turnElsRef,
    clearJumpRequest,
    hydrateTurnItems,
    loadMoreTurns,
    openAnnotationPopover,
    setManualMode,
    setActiveTurnId,
  ]);
}
