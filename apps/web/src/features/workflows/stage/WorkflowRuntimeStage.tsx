import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isSubworkflowNode,
  type PendingUserInputRequest,
  type Turn,
  type UserInputAnswer,
  type WorkflowNodeDef,
  type WorkflowRun,
} from '@izzy/shared';
import { CanvasZoomBar } from '@/components/patterns/CanvasZoomBar';
import { selectSubworkflowRuntimeSummary } from '@/features/workflows/workflowHierarchySelectors';
import { useWorkflowStageCamera, type CameraVisualFrame } from './useWorkflowStageCamera';
import {
  useStagePeekOverlay,
  WorkflowNodePeekCard,
  type WorkflowNodePeekCardProps,
} from './WorkflowNodePeekCard';
import {
  WorkflowRuntimeGraphLayer,
  type StagePeekTarget,
  type WorkflowRuntimeGraphLayerProps,
} from './WorkflowRuntimeGraphLayer';
import {
  computeCoupledParentCamera,
  computeOpticalBlend,
  computeWingsRect,
  getScreenRect,
} from './workflowStageCamera';
import { ParentWingButton, WorkflowStageHudPill } from './WorkflowStageHudPill';

const DEFAULT_STAGE_SIZE = { w: 1180, h: 800 };
const EMPTY_TURNS: readonly Turn[] = [];

export type StagePeekFeedProps = Pick<
  WorkflowNodePeekCardProps,
  | 'tasksById'
  | 'sessionsById'
  | 'onExpandSession'
  | 'onSendMessage'
  | 'onOpenSession'
  | 'onRetryLoadTurns'
  | 'onChangeUserInputAnswer'
  | 'onResolveUserInput'
  | 'onAdvanceRun'
  | 'onResolveLimit'
  | 'onRetryNode'
>;

export interface WorkflowRuntimeStageProps extends Pick<
  WorkflowRuntimeGraphLayerProps,
  | 'theme'
  | 'selectedTarget'
  | 'workflowRunsById'
  | 'workflowsById'
  | 'artifactsById'
  | 'onSelectNode'
  | 'onOpenPeek'
  | 'onDrillIntoRun'
  | 'onUpdateEdge'
  | 'onDeleteEdge'
> {
  readonly displayedRun: WorkflowRun;
  readonly immediateParentRun: WorkflowRun | null;
  readonly depth: number;
  readonly peekTarget: StagePeekTarget | null;
  readonly peekFeed: StagePeekFeedProps;
  readonly turnsBySession: Readonly<Record<string, readonly Turn[]>>;
  readonly loadingTurnsBySession?: Readonly<Record<string, boolean>>;
  readonly turnLoadErrorBySession?: Readonly<Record<string, string | undefined>>;
  readonly pendingUserInputsBySession: Readonly<Record<string, PendingUserInputRequest>>;
  readonly userInputDraftsByRequestId?: Readonly<Record<string, Record<string, UserInputAnswer>>>;
  readonly submittingUserInputBySession?: Readonly<Record<string, boolean>>;
  readonly onStageWidthChange?: (width: number) => void;
  readonly onFloatUpCommit: () => void;
  readonly onClosePeek: () => void;
  readonly onClearSelection: () => void;
  readonly onOpenArtifact?: (artifactId: string, nodeId?: string) => void;
  readonly onStartDraftRun: (runId: string) => void;
  readonly onTogglePause: (runId: string) => void;
  readonly onRequestTerminate: (runId: string) => void;
  readonly onAddNode: () => void;
  readonly onAddEdge: () => void;
  readonly onSaveTemplate: (runId: string) => void;
}

/**
 * Single-parent optical deep-dive runtime stage assembling the active and blurred parent layers,
 * dashed-stem-free sibling wing capsules, shared-anchor FLIP HUD pill, right-locked peek card,
 * and bottom-right zoom bar.
 */
export function WorkflowRuntimeStage(props: WorkflowRuntimeStageProps) {
  const {
    displayedRun,
    immediateParentRun,
    depth,
    peekTarget,
    peekFeed,
    theme,
    selectedTarget,
    workflowRunsById,
    workflowsById,
    artifactsById,
    turnsBySession,
    loadingTurnsBySession,
    turnLoadErrorBySession,
    pendingUserInputsBySession,
    userInputDraftsByRequestId,
    submittingUserInputBySession,
    onStageWidthChange,
    onDrillIntoRun,
    onFloatUpCommit,
    onOpenPeek,
    onClosePeek,
    onSelectNode,
    onClearSelection,
    onOpenArtifact,
    onUpdateEdge,
    onDeleteEdge,
    onStartDraftRun,
    onTogglePause,
    onRequestTerminate,
    onAddNode,
    onAddEdge,
    onSaveTemplate,
  } = props;

  const stageRef = useRef<HTMLDivElement>(null);
  const activeLayerRef = useRef<HTMLDivElement | null>(null);
  const activeTransformRef = useRef<HTMLDivElement | null>(null);
  const parentLayerRef = useRef<HTMLDivElement | null>(null);
  const parentTransformRef = useRef<HTMLDivElement | null>(null);
  const wingsRef = useRef<HTMLDivElement | null>(null);
  const peekCardRef = useRef<HTMLDivElement>(null);
  const wasDragRef = useRef(false);
  const syncPeekRef = useRef<(frame: CameraVisualFrame) => void>(() => {});
  const interactiveMoveRef = useRef<() => void>(() => {});

  const [stageSize, setStageSize] = useState(DEFAULT_STAGE_SIZE);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      onStageWidthChange?.(Math.round(r.width));
      setStageSize((prev) =>
        Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
          ? prev
          : { w: r.width, h: r.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [onStageWidthChange]);

  const resolveSubNodeCountFor = useCallback(
    (run: WorkflowRun | undefined) => (node: WorkflowNodeDef) => {
      if (!run || !isSubworkflowNode(node)) return 0;
      const summary = selectSubworkflowRuntimeSummary(run, node, workflowRunsById);
      return (
        summary?.activeChildRun?.graph.nodes.length ??
        workflowsById[node.subTemplateId]?.graph.nodes.length ??
        0
      );
    },
    [workflowRunsById, workflowsById],
  );

  const onCameraVisualUpdate = useCallback((frame: CameraVisualFrame) => {
    syncPeekRef.current(frame);
  }, []);
  const onInteractiveCameraMove = useCallback(() => {
    interactiveMoveRef.current();
  }, []);

  const {
    camera,
    currentModel,
    parentModel,
    coupling,
    fadeParentOnMount,
    zoomByFactor,
    requestAnimatedFloatUp,
    handleFitView,
    panToCamera,
    getCamera,
  } = useWorkflowStageCamera({
    stageRef,
    activeLayerRef,
    activeTransformRef,
    parentLayerRef,
    parentTransformRef,
    wingsRef,
    wasDragRef,
    displayedRun,
    immediateParentRun,
    depth,
    stageSize,
    theme,
    hasPeekNode: Boolean(peekTarget),
    resolveSubNodeCountFor,
    onClosePeek,
    onFloatUpCommit,
    onCameraVisualUpdate,
    onInteractiveCameraMove,
  });

  const { renderedPeek, peekClosing, peekKey, syncPeekCardDom, handleInteractiveCameraMove } =
    useStagePeekOverlay({
      stageRef,
      peekCardRef,
      displayedRunId: displayedRun.id,
      peekTarget,
      currentModel,
      stageSize,
      getCamera,
      panToCamera,
    });

  useEffect(() => {
    syncPeekRef.current = syncPeekCardDom;
    interactiveMoveRef.current = handleInteractiveCameraMove;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && peekTarget) onClosePeek();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClosePeek, peekTarget]);

  const parentWings = useMemo(() => {
    if (!immediateParentRun || !displayedRun.parentNodeId) return null;
    const pid = displayedRun.parentNodeId;
    const prevEdge = immediateParentRun.graph.edges.find((e) => e.to === pid);
    const nextEdge = immediateParentRun.graph.edges.find((e) => e.from === pid && e.to !== null);
    return {
      prevNode: prevEdge
        ? immediateParentRun.graph.nodes.find((n) => n.id === prevEdge.from)
        : null,
      nextNode: nextEdge ? immediateParentRun.graph.nodes.find((n) => n.id === nextEdge.to) : null,
    };
  }, [displayedRun.parentNodeId, immediateParentRun]);

  if (!currentModel) return null;

  const peekNodeDef =
    renderedPeek?.runId === displayedRun.id
      ? displayedRun.graph.nodes.find((n) => n.id === renderedPeek.nodeId)
      : undefined;
  const peekPendingInput = renderedPeek
    ? pendingUserInputsBySession[renderedPeek.sessionId]
    : undefined;
  const blend = coupling ? computeOpticalBlend(camera.scale, coupling, theme) : null;
  const parentCamera = coupling ? computeCoupledParentCamera(camera, coupling) : camera;
  const contentScreenRect = getScreenRect(currentModel.contentRect, camera);
  const wRect = computeWingsRect(currentModel.contentRect, camera, stageSize);
  const sharedLayerProps = {
    theme,
    workflowRunsById,
    workflowsById,
    artifactsById,
    onSelectNode,
    onOpenPeek,
    onOpenArtifact,
    onDrillIntoRun,
    onUpdateEdge,
    onDeleteEdge,
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>, isBackdrop: boolean) => {
    if (isBackdrop) e.stopPropagation();
    if (wasDragRef.current) {
      wasDragRef.current = false;
      return;
    }
    if (peekTarget) onClosePeek();
    else if (isBackdrop && depth > 0) requestAnimatedFloatUp();
    else onClearSelection();
  };

  return (
    <div
      ref={stageRef}
      data-workflow-runtime-stage={displayedRun.id}
      onClick={(e) => handleStageClick(e, false)}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden [background-image:radial-gradient(circle,var(--ds-wf-dot)_1px,transparent_1px)] [background-size:22px_22px]"
    >
      <div className="absolute inset-0 overflow-hidden">
        {immediateParentRun && parentModel && coupling ? (
          <WorkflowRuntimeGraphLayer
            {...sharedLayerProps}
            key={immediateParentRun.id}
            run={immediateParentRun}
            model={parentModel}
            role="parent"
            camera={parentCamera}
            opacity={blend?.parentOpacity ?? 0.3}
            blurPx={blend?.parentBlurPx ?? 3.0}
            portalNodeId={displayedRun.parentNodeId}
            portalMiniOpacity={blend?.portalMiniOpacity ?? 0}
            fadeInOnMount={fadeParentOnMount}
            layerRef={parentLayerRef}
            transformRef={parentTransformRef}
            selectedTarget={null}
            peekTarget={null}
            peekClosing={false}
            onBackdropClick={(e) => handleStageClick(e, true)}
          />
        ) : null}

        <WorkflowRuntimeGraphLayer
          {...sharedLayerProps}
          key={displayedRun.id}
          run={displayedRun}
          model={currentModel}
          role="active"
          camera={camera}
          opacity={blend?.childOpacity ?? 1}
          blurPx={blend?.childBlurPx ?? 0}
          portalMiniOpacity={1}
          layerRef={activeLayerRef}
          transformRef={activeTransformRef}
          selectedTarget={selectedTarget}
          peekTarget={renderedPeek}
          peekClosing={peekClosing}
        />
      </div>

      {parentWings && (parentWings.prevNode || parentWings.nextNode) ? (
        <div
          ref={wingsRef}
          style={{
            left: `${wRect.left}px`,
            top: `${wRect.top}px`,
            width: `${wRect.width}px`,
            opacity: blend?.childOpacity ?? 1,
          }}
          className="pointer-events-none absolute z-10 flex items-center justify-between gap-3 px-1"
        >
          <div>
            {parentWings.prevNode ? (
              <ParentWingButton
                side="prev"
                title={parentWings.prevNode.title}
                onClick={() => requestAnimatedFloatUp(parentWings.prevNode!.id)}
              />
            ) : null}
          </div>
          <div>
            {parentWings.nextNode ? (
              <ParentWingButton
                side="next"
                title={parentWings.nextNode.title}
                onClick={() => requestAnimatedFloatUp(parentWings.nextNode!.id)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <WorkflowStageHudPill
        displayedRun={displayedRun}
        immediateParentRun={immediateParentRun}
        depth={depth}
        onFloatUp={() => requestAnimatedFloatUp()}
        onStartDraftRun={onStartDraftRun}
        onTogglePause={onTogglePause}
        onRequestTerminate={onRequestTerminate}
        onAddNode={onAddNode}
        onAddEdge={onAddEdge}
        onSaveTemplate={onSaveTemplate}
      />

      {renderedPeek && peekNodeDef && peekKey ? (
        <WorkflowNodePeekCard
          {...peekFeed}
          key={peekKey}
          run={displayedRun}
          node={peekNodeDef}
          nodeState={displayedRun.nodeStates[renderedPeek.nodeId]}
          sessionId={renderedPeek.sessionId}
          sessionStatus={peekFeed.sessionsById[renderedPeek.sessionId]?.status}
          turns={turnsBySession[renderedPeek.sessionId] ?? EMPTY_TURNS}
          isLoadingTurns={Boolean(loadingTurnsBySession?.[renderedPeek.sessionId])}
          turnLoadError={turnLoadErrorBySession?.[renderedPeek.sessionId] ?? null}
          theme={theme}
          artifactsById={artifactsById}
          workflowRunsById={workflowRunsById}
          pendingUserInput={peekPendingInput}
          userInputAnswers={
            peekPendingInput ? userInputDraftsByRequestId?.[peekPendingInput.requestId] : undefined
          }
          submittingUserInput={Boolean(submittingUserInputBySession?.[renderedPeek.sessionId])}
          cardRef={peekCardRef}
          onClose={onClosePeek}
          onOpenArtifact={
            onOpenArtifact ? (artifactId) => onOpenArtifact(artifactId, peekNodeDef.id) : undefined
          }
          onDrillIntoRun={onDrillIntoRun}
        />
      ) : null}

      <CanvasZoomBar
        zoom={camera.scale}
        onZoomOut={() => zoomByFactor(0.8, { x: contentScreenRect.cx, y: contentScreenRect.cy })}
        onZoomIn={() => zoomByFactor(1.25, { x: contentScreenRect.cx, y: contentScreenRect.cy })}
        onFitView={handleFitView}
      />
    </div>
  );
}
