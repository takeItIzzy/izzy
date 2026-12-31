import { memo, useEffect, useMemo, useState } from 'react';
import {
  type Annotation,
  type ArtifactVersionMeta,
  type MessageOrigin,
  type Turn,
} from '@izzy/shared';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { openExternalUrl } from '@/api/desktopBridge';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { CopyIconButton } from '@/components/patterns/CopyIconButton';
import { MarkdownProse } from '@/components/patterns/MarkdownProse';
import { InlineArtifactCard } from '@/features/artifacts/InlineArtifactCard';
import { InlineTaskCard } from '@/features/tasks/InlineTaskCard';
import { InlineWorkflowCard } from '@/features/workflows/InlineWorkflowCard';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import {
  collectInlineMediaArtifactIds,
  useWorkspaceMediaAdapter,
} from '@/features/artifacts/useWorkspaceMediaAdapter';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { AnnotatedMarkdownBlock } from './annotations/AnnotatedMarkdownBlock';
import {
  extractAgentCopyText,
  formatRunningWorkDuration,
  formatWorkDuration,
  type JumpToAnchorTarget,
} from './messageTurnUtils';
import { ProcessDisclosure, ToolTrace, TraceItemsList } from './ToolTrace';
import {
  collectTurnReferenceIds,
  resolveOriginTarget,
  selectReferencedSessions,
  selectReferencedWorkflowRuns,
} from './turnReferenceSelectors';
import { partitionTurnSegments } from './turnSegments';
import { TurnUserMessagesBlock } from './TurnUserMessagesBlock';
import { UserInputCapsule } from './UserInputCapsule';
import { UserMessageBubble } from './UserMessageBubble';
import { WorktreeDiffBadge } from './WorktreeDiffBadge';

export type { JumpToAnchorTarget };

const EMPTY_ANNOTATIONS: readonly Annotation[] = [];

function TurnArtifactRefCard({
  artifactId,
  pinnedVersion,
  onOpenArtifact,
}: {
  readonly artifactId: string;
  readonly pinnedVersion?: ArtifactVersionMeta;
  readonly onOpenArtifact?: (artifactId: string) => void;
}) {
  const art = useWorkbenchStore((s) => s.artifactsById[artifactId]);
  if (!art) return null;
  return (
    <InlineArtifactCard
      artifact={art}
      pinnedVersion={pinnedVersion}
      onOpenArtifact={onOpenArtifact}
    />
  );
}

/** Isolated leaf timer so 1s ticks never re-render MessageTurn markdown or annotations. */
function LiveWorkDuration({ createdAt }: { readonly createdAt: number }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [createdAt]);

  const label = formatRunningWorkDuration(createdAt, now);
  if (!label) return null;

  return <span className="tabular-nums select-none">{label}</span>;
}

export const MessageTurn = memo(function MessageTurn({
  turn,
  enableAnnotations = false,
  compact = false,
  diffStat = null,
  onJumpToAnchor,
  onOpenOriginSession,
  onOpenSession,
  onOpenArtifact,
  onOpenWorkflowRun,
  onOpenButler,
  onOpenUrl,
}: {
  turn: Turn;
  enableAnnotations?: boolean;
  compact?: boolean;
  diffStat?: { readonly additions: number; readonly deletions: number } | null;
  onJumpToAnchor?: (target: JumpToAnchorTarget) => void;
  onOpenOriginSession?: (sessionId: string) => void;
  onOpenSession?: (workspaceId: string, sessionId: string) => void;
  onOpenArtifact?: (artifactId: string) => void;
  onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  onOpenButler?: () => void;
  onOpenUrl?: (url: string) => void;
}) {
  const theme = useWorkbenchStore((s) => s.theme);
  const sessionWorkspaceId = useWorkbenchStore((s) => s.sessionsById[turn.sessionId]?.workspaceId);
  const sessionKind = useWorkbenchStore((s) => s.sessionsById[turn.sessionId]?.kind);
  const turnRefIds = useMemo(() => collectTurnReferenceIds(turn), [turn]);
  const referencedSessions = useWorkbenchStore(
    useShallow((s) => selectReferencedSessions(s.sessionsById, turnRefIds.originSessionIds)),
  );
  const referencedWorkflowRuns = useWorkbenchStore(
    useShallow((s) =>
      selectReferencedWorkflowRuns(s.workflowRunsById, turnRefIds.wakeupChildRunIds),
    ),
  );
  const store = useWorkbenchStore.getState();
  const effectiveOpenUrl = onOpenUrl ?? store.openUrlInBrowser;
  const rawTurnAnnotations = useWorkbenchStore((s) =>
    enableAnnotations ? s.annotationsByTurn[turn.id] : undefined,
  );
  const isWaitingInput = useWorkbenchStore(
    (s) => s.pendingUserInputsBySession[turn.sessionId]?.turnId === turn.id,
  );
  const turnAnnotations = useMemo(
    () => rawTurnAnnotations ?? EMPTY_ANNOTATIONS,
    [rawTurnAnnotations],
  );

  const isRunning = turn.status === 'running';
  const turnArtifactVersions = useWorkbenchStore((s) => s.turnArtifactVersionsByTurn[turn.id]);
  const mediaAdapter = useWorkspaceMediaAdapter({
    workspaceId: sessionWorkspaceId,
    readOnly: sessionKind === 'side',
    turnId: turn.id,
    turnIsRunning: isRunning,
  });

  const [processExpanded, setProcessExpanded] = useState(false);
  const [prevTurnStatus, setPrevTurnStatus] = useState(turn.status);

  if (turn.status !== prevTurnStatus) {
    setPrevTurnStatus(turn.status);
    if (prevTurnStatus === 'running' && turn.status === 'completed') {
      setProcessExpanded(false);
    }
  }

  const {
    collapsedProcessSegments,
    visibleSegments,
    processStepCount,
    processHasError,
    hasLazyCollapsedTrace,
    lazyCollapsedOnlyTrace,
  } = useMemo(
    () => partitionTurnSegments(turn.items, turn.status, turn.collapsedTrace),
    [turn.items, turn.status, turn.collapsedTrace],
  );
  const onlyCollapsedTrace =
    collapsedProcessSegments.length === 1 && collapsedProcessSegments[0]?.kind === 'trace'
      ? collapsedProcessSegments[0]
      : null;

  const handleToggleProcess = (nextOpen: boolean) => {
    setProcessExpanded(nextOpen);
    if (nextOpen && turn.collapsedTrace) {
      void store.hydrateTurnItems(turn.sessionId, turn.id).then((ok) => {
        if (!ok) {
          setProcessExpanded(false);
        }
      });
    }
  };

  const inlineArtifactIds = useMemo(() => {
    const texts: string[] = [];
    for (const seg of visibleSegments) {
      if (seg.kind === 'item' && seg.item.type === 'assistant_text') {
        texts.push(seg.item.text);
      }
    }
    return collectInlineMediaArtifactIds(texts, mediaAdapter);
  }, [mediaAdapter, visibleSegments]);

  const userMessages =
    turn.userMessages && turn.userMessages.length > 0
      ? turn.userMessages
      : [
          {
            text: turn.userText,
            attachments: turn.userAttachments,
            annotations: turn.userAnnotations,
            webAnnotations: turn.userWebAnnotations,
            quotes: turn.userQuotes,
            originSessionId: turn.originSessionId,
            origin: turn.origin,
          },
        ];
  const handleOpenOrigin = (origin: MessageOrigin) => {
    const { sessionsById, workflowRunsById } = useWorkbenchStore.getState();
    const target = resolveOriginTarget(
      origin,
      sessionsById,
      workflowRunsById,
      Boolean(onOpenOriginSession),
    );
    if (!target) return;
    if (target.kind === 'side') {
      onOpenOriginSession?.(target.sessionId);
    } else if (target.kind === 'session') {
      if (onOpenSession) onOpenSession(target.workspaceId, target.sessionId);
      else store.openWorkflowNodeSession(target.sessionId);
    } else if (target.kind === 'node') {
      store.openWorkflowNodeSession(target.sessionId);
    } else if (target.kind === 'workflow') {
      if (onOpenWorkflowRun) onOpenWorkflowRun(target.workspaceId, target.runId);
      else
        store.openWorkflowRunPath(
          target.workspaceId,
          selectRunAncestryPath(workflowRunsById, target.runId),
        );
    } else if (onOpenButler) {
      onOpenButler();
    } else {
      store.openButler();
    }
  };
  const hasUserCopyText = userMessages.some((msg) => msg.text.trim().length > 0);
  const agentCopyText = useMemo(
    () => extractAgentCopyText(visibleSegments, turn.items),
    [visibleSegments, turn.items],
  );
  const workDurationLabel = !isRunning
    ? formatWorkDuration(turn.createdAt, turn.completedAt)
    : null;
  const hasAgentBody =
    hasLazyCollapsedTrace ||
    onlyCollapsedTrace !== null ||
    collapsedProcessSegments.length > 0 ||
    visibleSegments.length > 0;
  const hasDiffStat = Boolean(diffStat && (diffStat.additions > 0 || diffStat.deletions > 0));
  const showAgentToolbar =
    isRunning ||
    Boolean(agentCopyText) ||
    Boolean(workDurationLabel) ||
    hasDiffStat ||
    turn.status === 'interrupted';

  return (
    <div className={cn('flex min-w-0 flex-col', hasUserCopyText ? 'gap-2' : 'gap-4')}>
      <TurnUserMessagesBlock
        turnId={turn.id}
        messages={userMessages}
        fallbackOriginSessionId={turn.originSessionId}
        fallbackOrigin={turn.origin}
        fallbackAnnotations={turn.userAnnotations}
        fallbackWebAnnotations={turn.userWebAnnotations}
        fallbackQuotes={turn.userQuotes}
        sessionsById={referencedSessions}
        workflowRunsById={referencedWorkflowRuns}
        compact={compact}
        onPreviewAttachment={store.setLightboxArtifact}
        onJumpToAnchor={onJumpToAnchor}
        onOpenOriginSession={onOpenOriginSession}
        onOpenOrigin={handleOpenOrigin}
      />

      <div data-turn-agent-body={turn.id} className="flex min-w-0 flex-col gap-2">
        {hasAgentBody ? (
          <div className="flex min-w-0 flex-col gap-2.5">
            {hasLazyCollapsedTrace ? (
              <ProcessDisclosure
                open={processExpanded}
                onOpenChange={handleToggleProcess}
                headline={
                  lazyCollapsedOnlyTrace
                    ? `${processStepCount} 步执行`
                    : processStepCount > 0
                      ? `执行过程 · ${processStepCount} 步`
                      : '执行过程'
                }
                hasError={processHasError}
              >
                <div className="flex items-center py-1">
                  <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                </div>
              </ProcessDisclosure>
            ) : onlyCollapsedTrace ? (
              <ToolTrace
                key={onlyCollapsedTrace.key}
                items={onlyCollapsedTrace.items}
                isTurnRunning={false}
                isLatestSegment={false}
                collapseOnComplete={turn.status === 'completed'}
                open={processExpanded}
                onOpenChange={setProcessExpanded}
              />
            ) : collapsedProcessSegments.length > 0 ? (
              <ProcessDisclosure
                open={processExpanded}
                onOpenChange={setProcessExpanded}
                headline={processStepCount > 0 ? `执行过程 · ${processStepCount} 步` : '执行过程'}
                hasError={processHasError}
              >
                {collapsedProcessSegments.map((seg) =>
                  seg.kind === 'trace' ? (
                    <TraceItemsList key={seg.key} items={seg.items} />
                  ) : seg.item.type === 'assistant_text' ? (
                    <div key={seg.key} className="text-[12.5px] text-secondary-foreground">
                      <MarkdownProse
                        content={seg.item.text}
                        theme={theme}
                        mediaAdapter={mediaAdapter}
                        onOpenUrl={effectiveOpenUrl}
                        onOpenExternalUrl={openExternalUrl}
                      />
                    </div>
                  ) : seg.item.type === 'user_input' ? (
                    <UserInputCapsule key={seg.key} item={seg.item} nested />
                  ) : null,
                )}
              </ProcessDisclosure>
            ) : null}

            {visibleSegments.map((seg, segIdx) => {
              if (seg.kind === 'trace') {
                return (
                  <ToolTrace
                    key={seg.key}
                    items={seg.items}
                    isTurnRunning={isRunning}
                    isLatestSegment={segIdx === visibleSegments.length - 1}
                  />
                );
              }

              const { item } = seg;
              if (item.type === 'assistant_text') {
                const canAnnotate = enableAnnotations && turn.status !== 'running';
                return (
                  <div
                    key={seg.key}
                    data-turn-assistant-turn={turn.id}
                    data-turn-assistant-item={item.id}
                  >
                    {canAnnotate ? (
                      <AnnotatedMarkdownBlock
                        turnId={turn.id}
                        turnSeq={turn.seq}
                        itemId={item.id}
                        text={item.text}
                        theme={theme}
                        annotations={turnAnnotations}
                        annotatable
                        mediaAdapter={mediaAdapter}
                        onOpenUrl={effectiveOpenUrl}
                        onOpenExternalUrl={openExternalUrl}
                        onClickAnnotation={store.openAnnotationPopover}
                      />
                    ) : (
                      <MarkdownProse
                        content={item.text}
                        theme={theme}
                        mediaAdapter={mediaAdapter}
                        onOpenUrl={effectiveOpenUrl}
                        onOpenExternalUrl={openExternalUrl}
                      />
                    )}
                  </div>
                );
              }
              if (item.type === 'artifact_ref') {
                if (inlineArtifactIds.has(item.artifactId)) return null;
                return (
                  <TurnArtifactRefCard
                    key={seg.key}
                    artifactId={item.artifactId}
                    pinnedVersion={turnArtifactVersions?.[item.artifactId]}
                    onOpenArtifact={onOpenArtifact}
                  />
                );
              }
              if (item.type === 'task_ref') {
                return <InlineTaskCard key={seg.key} taskId={item.taskId} action={item.action} />;
              }
              if (item.type === 'workflow_run_ref') {
                return (
                  <InlineWorkflowCard
                    key={seg.key}
                    runId={item.runId}
                    compact={compact}
                    onOpenRun={onOpenWorkflowRun}
                  />
                );
              }
              if (item.type === 'user_steer') {
                return (
                  <UserMessageBubble
                    key={seg.key}
                    messages={[
                      {
                        text: item.text,
                        attachments: item.attachments,
                        annotations: item.annotations,
                        webAnnotations: item.webAnnotations,
                      },
                    ]}
                    sessionsById={referencedSessions}
                    compact={compact}
                    onPreviewAttachment={store.setLightboxArtifact}
                    onJumpToAnchor={onJumpToAnchor}
                    onOpenOriginSession={onOpenOriginSession}
                  />
                );
              }
              if (item.type === 'user_input') {
                return <UserInputCapsule key={seg.key} item={item} />;
              }
              if (item.type === 'error') {
                return (
                  <div
                    key={seg.key}
                    className="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-[12px] text-warning-foreground"
                  >
                    <AlertTriangle className="size-4 shrink-0 text-warning" />
                    <span>{item.message}</span>
                  </div>
                );
              }
              return null;
            })}
          </div>
        ) : null}

        {showAgentToolbar ? (
          <div
            role={!isRunning && agentCopyText ? 'toolbar' : undefined}
            aria-label={!isRunning && agentCopyText ? '消息操作' : undefined}
            data-agent-message-toolbar="true"
            className="flex min-h-6 flex-wrap items-center gap-3.5 pt-0.5 text-[11.5px] text-muted-foreground"
          >
            {isRunning ? (
              <>
                <span className="-mr-1 inline-flex size-6 shrink-0 items-center justify-center">
                  {isWaitingInput ? (
                    <span
                      aria-label="等待回答"
                      title="等待回答"
                      className="inline-flex size-2 shrink-0 rounded-full bg-warning"
                    />
                  ) : (
                    <AuraOrbLoader data-agent-running-orb="" label="正在执行" />
                  )}
                </span>
                <LiveWorkDuration createdAt={turn.createdAt} />
                {hasDiffStat && diffStat ? (
                  <WorktreeDiffBadge
                    additions={diffStat.additions}
                    deletions={diffStat.deletions}
                  />
                ) : null}
              </>
            ) : (
              <>
                {agentCopyText ? (
                  <CopyIconButton
                    text={agentCopyText}
                    ariaLabel="复制回复"
                    title="复制"
                    className="-mr-1"
                  />
                ) : null}
                {workDurationLabel ? (
                  <span className="tabular-nums select-none">{workDurationLabel}</span>
                ) : null}
                {hasDiffStat && diffStat ? (
                  <WorktreeDiffBadge
                    additions={diffStat.additions}
                    deletions={diffStat.deletions}
                  />
                ) : null}
                {turn.status === 'interrupted' ? (
                  <span className="select-none text-warning">已中断</span>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
});
