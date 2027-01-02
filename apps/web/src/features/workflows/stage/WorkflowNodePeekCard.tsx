import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { cn } from '@/lib/utils';
import type { PanCameraTarget } from './useWorkflowStageCamera';
import { startPeekCardWaapiMotion, type CameraVisualFrame } from './useWorkflowStageGestures';
import { prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { WorkflowPeekActionBanner } from '../peek/WorkflowPeekActionBanner';
import { WorkflowPeekTurnList } from '../peek/WorkflowPeekTurnList';
import type { StagePeekTarget } from './WorkflowRuntimeGraphLayer';
import {
  computePeekCardHeight,
  computePeekFocusCamera,
  formatLayerFilter,
  getScreenRect,
  resolveNodeAuraVar,
  resolveRightPeekPosition,
  type StageCamera,
  type StageGraphModel,
} from './workflowStageCamera';

/**
 * Manages the right-locked peek card's 185ms graceful close state, rAF camera-locked positioning,
 * safe-zone auto-pan on open, and WAAPI translate/scale lifecycle (no node-to-card metaball).
 */
export function useStagePeekOverlay(opts: {
  readonly stageRef: React.RefObject<HTMLDivElement | null>;
  readonly peekCardRef: React.RefObject<HTMLDivElement | null>;
  readonly displayedRunId: string;
  readonly peekTarget: StagePeekTarget | null;
  readonly currentModel: StageGraphModel | null;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly getCamera: () => StageCamera;
  readonly panToCamera: (target: PanCameraTarget, durationMs?: number) => void;
}) {
  const { stageRef, peekCardRef, displayedRunId, peekTarget, stageSize, getCamera, panToCamera } =
    opts;
  const cancelMotionRef = useRef<(() => void) | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const motionActiveRef = useRef(false);
  const modelRef = useRef<StageGraphModel | null>(opts.currentModel);
  const runIdRef = useRef(displayedRunId);
  const renderedPeekRef = useRef<StagePeekTarget | null>(null);
  const isClosingRef = useRef(false);
  const stageSizeRef = useRef(stageSize);
  const lastBlendRef = useRef({ childOpacity: 1, childBlurPx: 0 });

  const [closingPeek, setClosingPeek] = useState<StagePeekTarget | null>(null);
  const [prevPeekTarget, setPrevPeekTarget] = useState<StagePeekTarget | null>(peekTarget);
  const peekChanged =
    peekTarget?.runId !== prevPeekTarget?.runId ||
    peekTarget?.nodeId !== prevPeekTarget?.nodeId ||
    peekTarget?.sessionId !== prevPeekTarget?.sessionId;
  if (peekChanged) {
    setPrevPeekTarget(peekTarget);
    setClosingPeek(
      !peekTarget && prevPeekTarget?.runId === displayedRunId && !prefersReducedMotion()
        ? prevPeekTarget
        : null,
    );
  }

  const renderedPeek = peekTarget ?? closingPeek;
  const peekClosing = peekTarget === null && closingPeek !== null;
  const peekKey = renderedPeek
    ? `${renderedPeek.runId}:${renderedPeek.nodeId}:${renderedPeek.sessionId}`
    : null;

  useLayoutEffect(() => {
    modelRef.current = opts.currentModel;
    runIdRef.current = displayedRunId;
    renderedPeekRef.current = renderedPeek;
    isClosingRef.current = peekClosing;
    stageSizeRef.current = stageSize;
  });

  useEffect(() => {
    if (!peekClosing) return;
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setClosingPeek(null);
    }, 185);
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [peekClosing]);

  const syncPeekCardDom = useCallback(
    (frame: CameraVisualFrame) => {
      lastBlendRef.current = { childOpacity: frame.childOpacity, childBlurPx: frame.childBlurPx };
      const cardEl = peekCardRef.current;
      const activePeek = renderedPeekRef.current;
      const model = modelRef.current;
      if (!cardEl || !activePeek || !model || activePeek.runId !== runIdRef.current) return;
      const localNode = model.getNodeRect(activePeek.nodeId);
      if (!localNode) return;
      const pos = resolveRightPeekPosition(getScreenRect(localNode, frame.camera));
      cardEl.style.left = `${pos.left.toFixed(2)}px`;
      cardEl.style.top = `${pos.top.toFixed(2)}px`;
      if (!motionActiveRef.current) {
        cardEl.style.opacity = frame.childOpacity.toFixed(3);
        cardEl.style.filter = formatLayerFilter(frame.childBlurPx);
        cardEl.style.pointerEvents = frame.childOpacity < 0.08 ? 'none' : 'auto';
      }
    },
    [peekCardRef],
  );

  const handleInteractiveCameraMove = useCallback(() => {
    if (isClosingRef.current) {
      cancelMotionRef.current?.();
      cancelMotionRef.current = null;
      motionActiveRef.current = false;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setClosingPeek(null);
      return;
    }
    if (motionActiveRef.current) {
      cancelMotionRef.current?.();
      cancelMotionRef.current = null;
      motionActiveRef.current = false;
    }
  }, []);

  useLayoutEffect(() => {
    cancelMotionRef.current?.();
    cancelMotionRef.current = null;
    motionActiveRef.current = false;
    const activePeek = renderedPeekRef.current;
    const model = modelRef.current;
    const cardEl = peekCardRef.current;
    if (!peekKey || !activePeek || !model || !cardEl || activePeek.runId !== displayedRunId) return;
    const localNode = model.getNodeRect(activePeek.nodeId);
    if (!localNode) return;
    const liveCam = getCamera();
    const initialPos = resolveRightPeekPosition(getScreenRect(localNode, liveCam));
    const cardH = cardEl.offsetHeight || computePeekCardHeight(stageSizeRef.current.h);
    cardEl.style.left = `${initialPos.left.toFixed(2)}px`;
    cardEl.style.top = `${initialPos.top.toFixed(2)}px`;

    if (!peekClosing && stageRef.current) {
      const stageRect = stageRef.current.getBoundingClientRect();
      const compassRect = document
        .querySelector('[data-workflow-compass-card]')
        ?.getBoundingClientRect();
      const compassReserveRight =
        compassRect && compassRect.width > 0
          ? Math.max(248, Math.round(stageRect.right - compassRect.left + 20))
          : 24;
      panToCamera(
        (settledCam) =>
          computePeekFocusCamera({
            localNodeRect: localNode,
            contentRect: model.contentRect,
            currentCam: settledCam,
            stageSize: stageSizeRef.current,
            cardH,
            compassReserveRight,
          }),
        420,
      );
    }

    if (prefersReducedMotion() || typeof cardEl.animate !== 'function') {
      syncPeekCardDom({ camera: getCamera(), ...lastBlendRef.current });
      return;
    }
    motionActiveRef.current = true;
    const cancel = startPeekCardWaapiMotion(cardEl, peekClosing, () => {
      motionActiveRef.current = false;
      cancelMotionRef.current = null;
      syncPeekCardDom({ camera: getCamera(), ...lastBlendRef.current });
    });
    cancelMotionRef.current = cancel;
    return () => {
      cancel();
      if (cancelMotionRef.current === cancel) {
        cancelMotionRef.current = null;
        motionActiveRef.current = false;
      }
    };
  }, [
    displayedRunId,
    getCamera,
    panToCamera,
    peekCardRef,
    peekClosing,
    peekKey,
    stageRef,
    syncPeekCardDom,
  ]);

  return { renderedPeek, peekClosing, peekKey, syncPeekCardDom, handleInteractiveCameraMove };
}

export interface WorkflowNodePeekCardProps {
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
  readonly cardRef?: React.RefObject<HTMLDivElement | null>;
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
 * Right-locked optical frosted-glass live peek card anchored next to an agent node.
 * Transitioned via WAAPI translate/scale only (zero node-to-card metaball).
 */
export function WorkflowNodePeekCard({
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
  cardRef,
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
}: WorkflowNodePeekCardProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevSessionRef = useRef<string | null>(null);
  const prevTurnCountRef = useRef<number>(0);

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
      data-node-peek-card={node.id}
      style={{
        ['--peek-aura' as string]: `var(${resolveNodeAuraVar(status)})`,
      }}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'absolute z-30 flex max-h-[min(388px,48vh)] min-h-[196px] w-[404px] flex-col overflow-hidden rounded-[22px] select-none',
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
        <header className="relative z-10 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/45 px-4">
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
              className="h-6.5 gap-1 rounded-full bg-foreground/[0.045] px-2.5 text-[11px] font-medium text-secondary-foreground hover:bg-foreground/[0.085] hover:text-foreground"
            >
              <Maximize2 className="size-3" />
              <span>展开会话</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-peek-close=""
              aria-label="收起节点卡片"
              onClick={onClose}
              className="size-6.5 rounded-full text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </header>

        <div
          ref={scrollRef}
          data-peek-scroll=""
          className="relative z-10 flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 py-3 [scrollbar-width:thin]"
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

        <div className="relative z-10 mx-3.5 mt-1.5 mb-2 shrink-0 empty:hidden">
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

        <form onSubmit={(e) => void handleSubmit(e)} className="relative z-10 mx-3.5 mb-3 shrink-0">
          <div className="flex items-center gap-1.5 rounded-full bg-secondary/75 p-1 pl-3.5 ring-1 ring-border/65 transition-[background-color,box-shadow] duration-150 focus-within:bg-card/95 focus-within:ring-2 focus-within:ring-primary/30">
            <Input
              type="text"
              value={draft}
              data-peek-input=""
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
              data-peek-send=""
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
