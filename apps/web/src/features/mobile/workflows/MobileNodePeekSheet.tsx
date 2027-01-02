import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ArtifactMeta,
  PendingUserInputRequest,
  Session,
  Task,
  Turn,
  UserInputAnswer,
  WorkflowNodeDef,
  WorkflowNodeRunState,
  WorkflowRun,
} from '@izzy/shared';
import { AlertCircle, AlertTriangle, ArrowUp, Check, Maximize2, X } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WorkflowPeekActionBanner } from '@/features/workflows/peek/WorkflowPeekActionBanner';
import { WorkflowPeekTurnList } from '@/features/workflows/peek/WorkflowPeekTurnList';
import { resolveNodeAuraVar } from '@/features/workflows/stage/workflowStageCamera';
import { FLIP_EASE, prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';

export const EXPAND_DRAG_THRESHOLD_PX = -52;
export const CLOSE_DRAG_THRESHOLD_PX = 58;

export function resolvePeekDragOutcome(dy: number): 'expand' | 'close' | 'snap' {
  if (dy <= EXPAND_DRAG_THRESHOLD_PX) return 'expand';
  if (dy >= CLOSE_DRAG_THRESHOLD_PX) return 'close';
  return 'snap';
}

export interface MobileNodePeekSheetProps {
  readonly rootRunId: string;
  readonly run: WorkflowRun;
  readonly node: WorkflowNodeDef;
  readonly nodeState: WorkflowNodeRunState | undefined;
  readonly sessionId: string;
  readonly sessionStatus?: Session['status'];
  readonly turns: readonly Turn[];
  readonly isLoadingTurns?: boolean;
  readonly turnLoadError?: string | null;
  readonly theme: 'light' | 'dark';
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly tasksById: Readonly<Record<string, Task>>;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly pendingUserInput?: PendingUserInputRequest;
  readonly userInputAnswers?: Record<string, UserInputAnswer>;
  readonly submittingUserInput?: boolean;
  readonly closing?: boolean;
  readonly onClose: () => void;
  readonly onExpandSession: (sessionId: string) => void;
  readonly onSendMessage: (
    sessionId: string,
    text: string,
    isRunning: boolean,
  ) => void | boolean | Promise<void | boolean>;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (runId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onRetryLoadTurns?: (sessionId: string) => void;
  readonly onChangeUserInputAnswer?: (
    requestId: string,
    questionId: string,
    answer: UserInputAnswer,
  ) => void;
  readonly onResolveUserInput?: (
    sessionId: string,
    requestId: string,
    action: 'submit' | 'skip',
    answers?: Record<string, UserInputAnswer>,
  ) => void;
  readonly onAdvanceRun?: (runId: string, explicitEdgeId?: string) => void;
  readonly onResolveLimit?: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onRetryNode?: (runId: string) => void;
}

/**
 * Half-height (~54%) frosted-glass mobile peek sheet sliding smoothly up from the bottom
 * via pure WAAPI (300ms in / 205ms out from drag release offset, zero metaball).
 */
export function MobileNodePeekSheet({
  rootRunId,
  run,
  node,
  nodeState,
  sessionId,
  sessionStatus,
  turns,
  isLoadingTurns = false,
  turnLoadError = null,
  theme,
  artifactsById,
  tasksById,
  workflowRunsById,
  sessionsById,
  pendingUserInput,
  userInputAnswers,
  submittingUserInput = false,
  closing = false,
  onClose,
  onExpandSession,
  onSendMessage,
  onOpenArtifact,
  onDrillIntoRun,
  onOpenSession,
  onRetryLoadTurns,
  onChangeUserInputAnswer,
  onResolveUserInput,
  onAdvanceRun,
  onResolveLimit,
  onRetryNode,
}: MobileNodePeekSheetProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeStartYRef = useRef(0);
  const dragRef = useRef<{ active: boolean; startY: number; dy: number }>({
    active: false,
    startY: 0,
    dy: 0,
  });
  const prevSessionRef = useRef<string | null>(null);
  const prevTurnCountRef = useRef<number>(0);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
    const anim = closing
      ? el.animate(
          [
            {
              transform: `translate3d(0, ${closeStartYRef.current.toFixed(1)}px, 0)`,
              opacity: 1,
            },
            { transform: 'translate3d(0, calc(100% + 16px), 0)', opacity: 0.45 },
          ],
          { duration: 205, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' },
        )
      : el.animate(
          [
            { transform: 'translate3d(0, calc(100% + 16px), 0)', opacity: 0.5 },
            { transform: 'translate3d(0, 0, 0)', opacity: 1 },
          ],
          { duration: 300, easing: FLIP_EASE },
        );
    return () => anim.cancel();
  }, [closing]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevSessionRef.current !== sessionId) {
      prevSessionRef.current = sessionId;
      prevTurnCountRef.current = turns.length;
      el.scrollTop = 0;
      return;
    }
    if (turns.length > prevTurnCountRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevTurnCountRef.current = turns.length;
  }, [sessionId, turns.length]);

  const handleHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { active: true, startY: e.clientY, dy: 0 };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture failure */
    }
  };

  const handleHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || !cardRef.current) return;
    const rawDy = e.clientY - dragRef.current.startY;
    dragRef.current.dy = rawDy;
    const resisted = rawDy < 0 ? rawDy * 0.42 : rawDy * 0.85;
    cardRef.current.style.transition = 'none';
    cardRef.current.style.transform = `translate3d(0, ${resisted.toFixed(1)}px, 0)`;
  };

  const handleHandleEnd = () => {
    if (!dragRef.current.active) return;
    const dy = dragRef.current.dy;
    dragRef.current.active = false;
    dragRef.current.dy = 0;
    const el = cardRef.current;
    if (el) {
      el.style.transition = '';
      el.style.transform = '';
    }
    const outcome = resolvePeekDragOutcome(dy);
    if (outcome === 'expand') {
      onExpandSession(sessionId);
    } else if (outcome === 'close') {
      closeStartYRef.current = Math.max(0, dy * 0.85);
      onClose();
    }
  };

  const status = nodeState?.status ?? 'pending';
  const isNodeRunning = status === 'running';
  const isSessionRunning = sessionStatus ? sessionStatus === 'running' : isNodeRunning;
  const isWaiting = status === 'waiting_input';
  const isError = status === 'error';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      const result = await onSendMessage(sessionId, trimmed, isSessionRunning);
      if (result !== false) {
        setDraft('');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      ref={cardRef}
      data-mobile-peek-sheet={node.id}
      data-mobile-peek-root={rootRunId}
      style={{
        ['--peek-aura' as string]: `var(${resolveNodeAuraVar(status)})`,
      }}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'absolute inset-x-2.5 bottom-2.5 z-30 flex h-[54%] max-h-[452px] min-h-[276px] flex-col overflow-hidden rounded-[24px] select-none',
        motionStyles.peekCard,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 h-16',
          motionStyles.peekAuraTop,
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 rounded-[inherit]',
          motionStyles.peekSheen,
        )}
      />

      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <div
          data-mobile-peek-handle=""
          onPointerDown={handleHandleDown}
          onPointerMove={handleHandleMove}
          onPointerUp={handleHandleEnd}
          onPointerCancel={handleHandleEnd}
          className="flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1"
        >
          <span className="h-1 w-9 rounded-full bg-border-strong/75" />
        </div>

        <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/45 px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {isNodeRunning ? (
              <AuraOrbLoader size="xs" className="shrink-0" />
            ) : isWaiting ? (
              <AlertTriangle className="size-3.5 shrink-0 text-warning" />
            ) : isError ? (
              <AlertCircle className="size-3.5 shrink-0 text-destructive" />
            ) : status === 'done' ? (
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
                <Check className="size-2.5 stroke-[2.6]" />
              </span>
            ) : (
              <span className="size-2 shrink-0 rounded-full bg-muted-foreground/50" />
            )}
            <span className="truncate text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              {node.title}
            </span>
            {nodeState && nodeState.round > 1 ? (
              <span className="shrink-0 rounded-full bg-secondary/85 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-muted-foreground tabular-nums">
                R{nodeState.round}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-peek-expand=""
              onClick={() => onExpandSession(sessionId)}
              className="h-7 gap-1 rounded-full bg-foreground/[0.045] px-2.5 text-[11px] font-medium text-secondary-foreground hover:bg-foreground/[0.085] hover:text-foreground"
            >
              <Maximize2 className="size-3" />
              <span>展开会话</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-peek-close=""
              aria-label="收起节点浮卡"
              onClick={() => {
                closeStartYRef.current = 0;
                onClose();
              }}
              className="size-7 rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </header>

        <div
          ref={scrollRef}
          data-mobile-peek-scroll=""
          className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain px-3.5 py-3 [scrollbar-width:thin]"
        >
          <WorkflowPeekTurnList
            turns={turns}
            theme={theme}
            isLoading={isLoadingTurns}
            loadError={turnLoadError}
            artifactsById={artifactsById}
            tasksById={tasksById}
            workflowRunsById={workflowRunsById}
            sessionsById={sessionsById}
            onOpenArtifact={onOpenArtifact}
            onDrillIntoRun={onDrillIntoRun}
            onOpenSession={onOpenSession}
            onRetryLoad={onRetryLoadTurns ? () => onRetryLoadTurns(sessionId) : undefined}
          />
        </div>

        <div className="mx-3 mt-1.5 mb-2 shrink-0 empty:hidden">
          <WorkflowPeekActionBanner
            run={run}
            node={node}
            nodeState={nodeState}
            sessionId={sessionId}
            pendingUserInput={pendingUserInput}
            userInputAnswers={userInputAnswers}
            submittingUserInput={submittingUserInput}
            onChangeUserInputAnswer={onChangeUserInputAnswer}
            onResolveUserInput={onResolveUserInput}
            onAdvanceRun={onAdvanceRun}
            onResolveLimit={onResolveLimit}
            onRetryNode={onRetryNode}
            onExpandSession={onExpandSession}
          />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mx-3 mb-3 shrink-0">
          <div className="flex items-center gap-1.5 rounded-full bg-secondary/75 p-1 pl-3.5 ring-1 ring-border/65 transition-[background-color,box-shadow] duration-150 focus-within:bg-card/95 focus-within:ring-2 focus-within:ring-primary/30">
            <Input
              type="text"
              value={draft}
              data-mobile-peek-input=""
              onChange={(e) => setDraft(e.target.value)}
              placeholder={isSessionRunning ? '排队补充指令...' : '发送补充指令...'}
              aria-label={isSessionRunning ? '排队补充指令' : '发送补充指令'}
              className="h-7 flex-1 select-text border-0 bg-transparent px-0 text-[12px] shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
            />
            <Button
              type="submit"
              size="icon-xs"
              disabled={!draft.trim() || sending}
              aria-label="发送"
              data-mobile-peek-send=""
              className="size-7 shrink-0 rounded-full"
            >
              <ArrowUp className="size-3.5" />
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
