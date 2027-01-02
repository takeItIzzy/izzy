import { useCallback, useMemo, useRef, useState } from 'react';
import { isSubworkflowNode, type AgentWorkflowNodeDef } from '@izzy/shared';
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import {
  selectNodeArtifactsNewestFirst,
  selectRunAncestryPath,
  selectSubworkflowRuntimeSummary,
} from '@/features/workflows/workflowHierarchySelectors';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileAgentNodeCard } from './MobileAgentNodeCard';
import { MobileExitFork } from './MobileExitFork';
import { MobileNodeArtifactsSheet } from './MobileNodeArtifactsSheet';
import { MobileNodePeekSheet } from './MobileNodePeekSheet';
import { MobileStageHudPill } from './MobileStageHudPill';
import { MobileSubworkflowCard } from './MobileSubworkflowCard';
import { MobileWorkflowCompassOverlay } from './MobileWorkflowCompassOverlay';
import {
  collectLoopEdgesByFrom,
  MobileLoopEdgePills,
  MobileSiblingWings,
  MobileWorkflowEdgeConnector,
  resolveParentSiblingWings,
} from './MobileWorkflowEdgeConnector';
import {
  MobileParentGhostBackdrop,
  MobileWorkflowStatusBanners,
  MobileWorkflowTerminateDialog,
  type MobileWorkflowRunScreenActions,
} from './MobileWorkflowStageChrome';
import { useMobileWorkflowRunActions } from './useMobileWorkflowRunActions';
import { useMobileWorkflowStageMotion } from './useMobileWorkflowStageMotion';

export type { MobileWorkflowRunScreenActions };

const EMPTY_TURNS: never[] = [];

export interface MobileWorkflowRunScreenProps {
  readonly rootRunId: string;
  readonly onOpenArtifact?: (workspaceId: string, artifactId: string) => void;
  readonly actions?: Partial<MobileWorkflowRunScreenActions>;
}

const noop = () => {};

/**
 * Mobile liquid-glass vertical workflow stage with `overflow-clip`, single-layer blurred
 * parent backdrop, pull-down float-up, floating HUD + inline compass, unbroken connectors,
 * sibling wings, live peek hydration/actions, and bottom 54% WAAPI peek sheet.
 */
export function MobileWorkflowRunScreen({
  rootRunId,
  onOpenArtifact,
  actions,
}: MobileWorkflowRunScreenProps) {
  const nav = useWorkbenchNavigation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const parentGhostRef = useRef<HTMLDivElement>(null);

  const [compassOpen, setCompassOpen] = useState(false);
  const [terminateRunId, setTerminateRunId] = useState<string | null>(null);
  const [artifactSheetNodeId, setArtifactSheetNodeId] = useState<string | null>(null);
  const closeCompass = useCallback(() => setCompassOpen(false), []);

  const s = useWorkbenchStore();
  const rootRun = s.workflowRunsById[rootRunId];
  const workspaceId = rootRun?.workspaceId ?? '';
  const rawStack = workspaceId ? s.workflowRunStackByWorkspace[workspaceId] : undefined;
  const rememberedStack = rootRunId ? s.rememberedRunStackByRoot[rootRunId] : undefined;
  const activePeek = workspaceId ? (s.workflowPeekByWorkspace[workspaceId] ?? null) : null;

  const stack = useMemo(() => {
    if (!rootRun) return [];
    if (rawStack && rawStack.length > 0 && rawStack[0] === rootRun.id) {
      const valid = rawStack.filter((id) => Boolean(s.workflowRunsById[id]));
      if (valid.length > 0) return valid;
    }
    if (rememberedStack && rememberedStack.length > 0 && rememberedStack[0] === rootRun.id) {
      const valid = rememberedStack.filter((id) => Boolean(s.workflowRunsById[id]));
      if (valid.length > 0) return valid;
    }
    return selectRunAncestryPath(s.workflowRunsById, rootRun.id);
  }, [rawStack, rememberedStack, rootRun, s.workflowRunsById]);

  const depth = Math.max(0, stack.length - 1);
  const displayedRunId = stack[depth] ?? rootRunId;
  const displayedRun = s.workflowRunsById[displayedRunId];
  const immediateParentRun = depth > 0 ? (s.workflowRunsById[stack[depth - 1]!] ?? null) : null;

  const [prevDisplayedRunId, setPrevDisplayedRunId] = useState(displayedRunId);
  if (displayedRunId !== prevDisplayedRunId) {
    setPrevDisplayedRunId(displayedRunId);
    setArtifactSheetNodeId(null);
  }

  const stagePeekTarget =
    activePeek &&
    displayedRun &&
    activePeek.runId === displayedRun.id &&
    displayedRun.graph.nodes.some((n) => n.id === activePeek.nodeId)
      ? activePeek
      : null;

  useEnsureSessionHydrated({
    sessionId: stagePeekTarget?.sessionId ?? null,
    enabled: Boolean(stagePeekTarget?.sessionId),
  });

  const handlers = useMobileWorkflowRunActions({
    workspaceId,
    rootRunId: stack[0] ?? rootRunId,
    depth,
    actions,
    onCloseCompass: closeCompass,
    onOpenSessionExternal: nav.openSession,
  });

  const motion = useMobileWorkflowStageMotion({
    scrollRef,
    flowRef,
    parentGhostRef,
    displayedRunId,
    parentNodeId: displayedRun?.parentNodeId ?? null,
    depth,
    activePeek,
    onClosePeek: handlers.handleClosePeek,
    onFloatUp: handlers.handleFloatUp,
  });
  const scrollTargetRef = motion.pendingScrollTargetRef;
  const { handleFloatUp } = handlers;
  const floatUpToNode = useCallback(
    (scrollToNodeId?: string) => {
      if (scrollToNodeId) scrollTargetRef.current = scrollToNodeId;
      handleFloatUp();
    },
    [handleFloatUp, scrollTargetRef],
  );

  const loopEdgesByFrom = useMemo(
    () => (displayedRun ? collectLoopEdgesByFrom(displayedRun) : new Map()),
    [displayedRun],
  );
  const parentWings = useMemo(
    () => resolveParentSiblingWings(immediateParentRun, displayedRun?.parentNodeId ?? null),
    [displayedRun?.parentNodeId, immediateParentRun],
  );

  if (!displayedRun) {
    return (
      <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
        未找到工作流运行记录
      </div>
    );
  }

  const nodes = displayedRun.graph.nodes;
  const hasPeekHere = Boolean(stagePeekTarget);
  const renderedPeekNode =
    motion.renderedPeek && motion.renderedPeek.runId === displayedRunId
      ? nodes.find((n) => n.id === motion.renderedPeek!.nodeId)
      : undefined;
  const artifactSheetArtifacts = artifactSheetNodeId
    ? selectNodeArtifactsNewestFirst(
        displayedRun.nodeStates[artifactSheetNodeId]?.artifactIds,
        s.artifactsById,
      )
    : [];
  const terminateRunName = terminateRunId ? s.workflowRunsById[terminateRunId]?.name : undefined;
  const peekSessionId = motion.renderedPeek?.sessionId ?? '';
  const peekUserInput = peekSessionId ? s.pendingUserInputsBySession[peekSessionId] : undefined;

  return (
    <div
      data-mobile-workflow-stage={displayedRun.id}
      data-mobile-depth={depth}
      className="relative flex min-h-0 flex-1 flex-col overflow-clip [background-image:radial-gradient(var(--ds-wf-dot)_1.1px,transparent_1.1px)] [background-size:16px_16px]"
    >
      <MobileParentGhostBackdrop
        immediateParentRun={immediateParentRun}
        parentNodeId={displayedRun.parentNodeId}
        ghostRef={parentGhostRef}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 h-14 bg-gradient-to-b from-surface-panel/85 via-surface-panel/45 to-transparent"
      />
      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-30 flex items-center justify-between gap-2">
        <MobileStageHudPill
          displayedRun={displayedRun}
          immediateParentRun={immediateParentRun}
          depth={depth}
          onFloatUp={() => floatUpToNode(displayedRun.parentNodeId ?? undefined)}
          onStartDraftRun={handlers.handleStartDraftRun}
          onTogglePause={handlers.handleTogglePause}
          onRequestTerminate={setTerminateRunId}
        />
        <MobileWorkflowCompassOverlay
          inline
          mode="graph"
          rootRunId={stack[0] ?? rootRunId}
          viewedRunId={displayedRun.id}
          focusedNodeId={activePeek?.nodeId ?? displayedRun.currentNodeId ?? null}
          focusedSessionId={activePeek?.sessionId ?? null}
          open={compassOpen}
          onOpenChange={setCompassOpen}
          workflowRunsById={s.workflowRunsById}
          onJumpToRun={handlers.handleJumpToRun}
          onSelectNodeInGraph={handlers.handleOpenPeek}
          onSelectNodeSession={handlers.handleExpandSession}
          onAdvanceRun={handlers.handleAdvanceRun}
          onFocusAttentionNode={(targetRunId, nodeId, sid) => {
            if (sid) handlers.handleOpenPeek(targetRunId, nodeId, sid);
            else handlers.handleJumpToRun(targetRunId);
          }}
        />
      </div>
      {compassOpen ? (
        <div
          aria-hidden="true"
          data-mobile-compass-scrim=""
          onClick={() => setCompassOpen(false)}
          className="absolute inset-0 z-20 bg-media-scrim/14 backdrop-blur-[1px]"
        />
      ) : null}

      <div
        ref={scrollRef}
        data-mobile-workflow-scroll=""
        onTouchStart={motion.handleTouchStart}
        onTouchMove={motion.handleTouchMove}
        onTouchEnd={motion.handleTouchEnd}
        onTouchCancel={motion.handleTouchEnd}
        onClick={() => hasPeekHere && handlers.handleClosePeek()}
        className={cn(
          'relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-3.5 pt-[56px] [scrollbar-width:none]',
          hasPeekHere ? 'pb-[62%]' : 'pb-[max(24px,env(safe-area-inset-bottom,0px))]',
        )}
      >
        <div
          ref={flowRef}
          key={displayedRun.id}
          className={cn('flex flex-col', motionStyles.layerFadeIn)}
        >
          <MobileWorkflowStatusBanners
            run={displayedRun}
            onResolveLimit={handlers.handleResolveLimit}
            onRetryNode={handlers.handleRetryNode}
          />
          {nodes.map((node, idx) => {
            const ns = displayedRun.nodeStates[node.id];
            const prevNode = idx > 0 ? nodes[idx - 1]! : null;
            const incomingEdge = prevNode
              ? displayedRun.graph.edges.find((e) => e.from === prevNode.id && e.to === node.id)
              : undefined;
            const isPeekTarget = hasPeekHere && activePeek?.nodeId === node.id;
            const subSummary = selectSubworkflowRuntimeSummary(
              displayedRun,
              node,
              s.workflowRunsById,
            );
            const linkedArts = selectNodeArtifactsNewestFirst(ns?.artifactIds, s.artifactsById);
            const isCurrentWaiting =
              displayedRun.currentNodeId === node.id &&
              (displayedRun.status === 'waiting_input' ||
                displayedRun.status === 'stopped_without_handoff');
            return (
              <div key={node.id} className="flex flex-col">
                {idx > 0 ? (
                  <MobileWorkflowEdgeConnector
                    status={displayedRun.nodeStates[prevNode!.id]?.status ?? 'pending'}
                    label={incomingEdge?.label}
                    loopEdges={loopEdgesByFrom.get(prevNode!.id)}
                    allNodes={nodes}
                    edgeTraversals={displayedRun.edgeTraversals}
                  />
                ) : null}
                <div
                  data-mobile-node-card={node.id}
                  onClick={(e) => {
                    if (hasPeekHere && !isPeekTarget) {
                      e.stopPropagation();
                      handlers.handleClosePeek();
                    }
                  }}
                  className={cn(
                    'transition-opacity duration-200',
                    hasPeekHere && !isPeekTarget && 'opacity-40',
                  )}
                >
                  {isSubworkflowNode(node) ? (
                    <MobileSubworkflowCard
                      surfaceKey={`mwf:${displayedRun.id}:${node.id}`}
                      node={node}
                      subTemplate={s.workflowsById[node.subTemplateId]}
                      round={ns?.round ?? 0}
                      subSummary={subSummary}
                      onDrillIn={handlers.handleDrillIntoRun}
                    />
                  ) : (
                    <MobileAgentNodeCard
                      run={displayedRun}
                      node={node as AgentWorkflowNodeDef}
                      index={idx}
                      nodeState={ns}
                      subSummary={subSummary}
                      linkedArtifacts={linkedArts}
                      theme={s.theme}
                      isCurrentWaiting={isCurrentWaiting}
                      isPeekTarget={isPeekTarget}
                      hasPeekHere={hasPeekHere}
                      onOpenPeek={handlers.handleOpenPeek}
                      onClosePeek={handlers.handleClosePeek}
                      onOpenArtifact={onOpenArtifact ?? noop}
                      onOpenArtifactsOverflow={() => setArtifactSheetNodeId(node.id)}
                      onAdvance={handlers.handleAdvanceRun}
                      onOpenWorkflowRun={(_wsId, childRunId) =>
                        handlers.handleDrillIntoRun(childRunId)
                      }
                    />
                  )}
                </div>
                {idx === nodes.length - 1 ? (
                  <MobileLoopEdgePills
                    status={ns?.status ?? 'pending'}
                    edges={loopEdgesByFrom.get(node.id) ?? []}
                    allNodes={nodes}
                    edgeTraversals={displayedRun.edgeTraversals}
                  />
                ) : null}
              </div>
            );
          })}
          <MobileExitFork
            exits={displayedRun.graph.exits ?? []}
            runCompleted={displayedRun.status === 'completed'}
            completedExitId={displayedRun.completedExitId}
          />
          <MobileSiblingWings
            prevTitle={parentWings?.prevNode?.title}
            nextTitle={parentWings?.nextNode?.title}
            onPrev={() => parentWings?.prevNode && floatUpToNode(parentWings.prevNode.id)}
            onNext={() => parentWings?.nextNode && floatUpToNode(parentWings.nextNode.id)}
          />
        </div>
      </div>

      {motion.renderedPeek && renderedPeekNode ? (
        <MobileNodePeekSheet
          key={`${motion.renderedPeek.runId}:${motion.renderedPeek.nodeId}:${peekSessionId}`}
          rootRunId={stack[0] ?? rootRunId}
          run={displayedRun}
          node={renderedPeekNode}
          nodeState={displayedRun.nodeStates[renderedPeekNode.id]}
          sessionId={peekSessionId}
          sessionStatus={s.sessionsById[peekSessionId]?.status}
          turns={s.turnsBySession[peekSessionId] ?? EMPTY_TURNS}
          isLoadingTurns={Boolean(s.loadingTurnsBySession[peekSessionId])}
          turnLoadError={s.turnLoadErrorBySession[peekSessionId] ?? null}
          theme={s.theme}
          artifactsById={s.artifactsById}
          tasksById={s.tasksById}
          workflowRunsById={s.workflowRunsById}
          sessionsById={s.sessionsById}
          pendingUserInput={peekUserInput}
          userInputAnswers={
            peekUserInput ? s.userInputDraftsByRequestId[peekUserInput.requestId] : undefined
          }
          submittingUserInput={Boolean(s.submittingUserInputBySession[peekSessionId])}
          closing={motion.peekClosing}
          onClose={handlers.handleClosePeek}
          onExpandSession={handlers.handleExpandSession}
          onSendMessage={handlers.handleSendMessage}
          onOpenArtifact={
            onOpenArtifact ? (artId) => onOpenArtifact(displayedRun.workspaceId, artId) : undefined
          }
          onDrillIntoRun={handlers.handleDrillIntoRun}
          onOpenSession={handlers.handleOpenSession}
          onRetryLoadTurns={handlers.handleRetryLoadTurns}
          onChangeUserInputAnswer={handlers.handleChangeUserInputAnswer}
          onResolveUserInput={handlers.handleResolveUserInput}
          onAdvanceRun={handlers.handleAdvanceRun}
          onResolveLimit={handlers.handleResolveLimit}
          onRetryNode={handlers.handleRetryNode}
        />
      ) : null}

      <MobileNodeArtifactsSheet
        open={artifactSheetNodeId !== null && artifactSheetArtifacts.length > 0}
        workspaceId={displayedRun.workspaceId}
        artifacts={artifactSheetArtifacts}
        onClose={() => setArtifactSheetNodeId(null)}
        onOpenArtifact={onOpenArtifact ?? noop}
      />
      <MobileWorkflowTerminateDialog
        terminateRunId={terminateRunId}
        terminateRunName={terminateRunName}
        onOpenChange={(open) => !open && setTerminateRunId(null)}
        onConfirm={(targetId) => {
          setTerminateRunId(null);
          handlers.handleConfirmTerminate(targetId);
        }}
      />
    </div>
  );
}
