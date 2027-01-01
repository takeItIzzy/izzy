import { useCallback, useState } from 'react';
import type { MessageOrigin, Turn } from '@izzy/shared';
import { ChevronLeft, FileBox, Folder, Globe, MoreHorizontal, Workflow } from 'lucide-react';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { Button } from '@/components/ui/button';
import { useComposerController } from '@/features/chat/useComposerController';
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
import { WorkspaceCreationView } from '@/features/chat/WorkspaceCreationView';
import {
  useWorkbenchNavigation,
  WorkbenchNavigationOverride,
} from '@/features/navigation/WorkbenchNavigationContext';
import { useVisualViewportInset } from '@/lib/visualViewport';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { shouldOpenWorkflowRunAfterLaunch } from '@/features/workflows/inlineWorkflowCardHelpers';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileDirectoryBrowserSheet } from '../workspaces/MobileDirectoryBrowserSheet';
import { MobileAnnotationSheets } from './MobileAnnotationSheets';
import { MobileChatStream } from './MobileChatStream';
import { MobileComposerDock } from './MobileComposerDock';
import { MobileDraftWorkflowSheet } from './MobileDraftWorkflowSheet';
import { MobileMentionStrip } from './MobileMentionStrip';
import { MobileModelSheet } from '../shared/MobileModelSheet';
import { MobileQueueSheet } from './MobileQueueSheet';
import { MobileSessionTabBar } from './MobileSessionTabBar';
import { MobileSideChatSheet } from './MobileSideChatSheet';
import { MobileTabSheet } from './MobileTabSheet';
import { MobileWorkspaceMoreSheet } from './MobileWorkspaceMoreSheet';

const EMPTY_TURNS: readonly Turn[] = [];

export interface MobileChatScreenProps {
  readonly workspaceId: string | null;
  readonly onBack: () => void;
  readonly onOpenArtifacts?: (workspaceId: string) => void;
  readonly onOpenBrowser?: (workspaceId: string, url?: string) => void;
  readonly onOpenAnnotationsSheet?: () => void;
  readonly onOpenSideChatSheet?: () => void;
  readonly workflowRunSlot?: React.ReactNode;
  readonly draftExtrasSlot?: React.ReactNode;
  readonly selectionHostRef?: React.RefObject<HTMLDivElement | null>;
  readonly selectionOverlaySlot?: React.ReactNode;
  readonly extraOverlaysSlot?: React.ReactNode;
}

export function MobileChatScreen({
  workspaceId,
  onBack,
  onOpenArtifacts,
  onOpenBrowser,
  onOpenAnnotationsSheet,
  onOpenSideChatSheet,
  workflowRunSlot,
  draftExtrasSlot,
  selectionHostRef,
  selectionOverlaySlot,
  extraOverlaysSlot,
}: MobileChatScreenProps) {
  useVisualViewportInset(true);
  const nav = useWorkbenchNavigation();
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [tabSheetOpen, setTabSheetOpen] = useState(false);
  const [queueSheetOpen, setQueueSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [dirSheetOpen, setDirSheetOpen] = useState(false);
  const [draftWfSheetOpen, setDraftWfSheetOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [annotationTrayOpen, setAnnotationTrayOpen] = useState(false);
  const [webAnnotationTrayOpen, setWebAnnotationTrayOpen] = useState(false);
  const [sideChatOpen, setSideChatOpen] = useState(false);

  const controller = useComposerController({
    onWorkflowLaunched: (run) => {
      const activeRuns = useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace;
      if (shouldOpenWorkflowRunAfterLaunch(run.workspaceId, run.id, activeRuns)) {
        nav.openWorkflowRun(run.workspaceId, run.id);
      }
    },
  });
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const ws = useWorkbenchStore((s) => (workspaceId ? s.workspacesById[workspaceId] : undefined));
  const wsDirName = useWorkbenchStore((s) =>
    ws?.directoryId ? s.directoriesById[ws.directoryId]?.name : undefined,
  );
  const activeMainSessionId = useWorkbenchStore((s) =>
    resolveActiveMainSessionId({
      workspaceId,
      workspacesById: s.workspacesById,
      sessionsById: s.sessionsById,
      primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
      workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
    }),
  );
  const activeMainSession = useWorkbenchStore((s) =>
    activeMainSessionId ? s.sessionsById[activeMainSessionId] : undefined,
  );
  const rawTurns = useWorkbenchStore((s) =>
    activeMainSessionId ? s.turnsBySession[activeMainSessionId] : undefined,
  );
  const hasMoreTurns = useWorkbenchStore((s) =>
    activeMainSessionId ? Boolean(s.hasMoreTurnsBySession[activeMainSessionId]) : false,
  );
  const isLoadingTurnsFlag = useWorkbenchStore((s) =>
    activeMainSessionId ? Boolean(s.loadingTurnsBySession[activeMainSessionId]) : false,
  );
  const turnLoadError = useWorkbenchStore((s) =>
    activeMainSessionId ? s.turnLoadErrorBySession[activeMainSessionId] : undefined,
  );
  const artifactCount = useWorkbenchStore((s) =>
    workspaceId ? (s.artifactIdsByWorkspace[workspaceId]?.length ?? 0) : 0,
  );
  const openSessionCount = useWorkbenchStore((s) => {
    if (!workspaceId) return 0;
    let count = 0;
    for (const ses of Object.values(s.sessionsById)) {
      if (
        ses.workspaceId === workspaceId &&
        (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
        ses.closedAt === undefined
      ) {
        count += 1;
      }
    }
    return count;
  });
  const openWfCount = useWorkbenchStore((s) =>
    workspaceId ? (s.openWorkflowRunTabsByWorkspace[workspaceId]?.length ?? 0) : 0,
  );
  const previewCount = useWorkbenchStore((s) => {
    const groups = workspaceId ? s.workflowTabGroupByWorkspace[workspaceId] : undefined;
    if (!groups || !workspaceId) return 0;
    return Object.values(groups).filter((g) => {
      const ses = g?.previewSessionId ? s.sessionsById[g.previewSessionId] : undefined;
      return ses && ses.workspaceId === workspaceId && ses.closedAt !== undefined;
    }).length;
  });
  const hasWorkflowTemplates = useWorkbenchStore((s) => s.workflowOrder.length > 0);
  const selectedDraftTemplateName = useWorkbenchStore((s) =>
    controller.selectedDraftWorkflowId
      ? s.workflowsById[controller.selectedDraftWorkflowId]?.name
      : undefined,
  );
  const setDraftWorkflowId = useWorkbenchStore((s) => s.setDraftWorkflowId);
  const loadMoreTurns = useWorkbenchStore((s) => s.loadMoreTurns);
  const retrySessionTurns = useWorkbenchStore((s) => s.retrySessionTurns);
  const openDraftTab = useWorkbenchStore((s) => s.openDraftTab);
  const selectSideSession = useWorkbenchStore((s) => s.selectSideSession);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);

  const dirName = ws?.directoryId ? (wsDirName ?? '工作目录') : '临时项目';
  useEnsureSessionHydrated({ sessionId: activeMainSessionId });
  const turns = rawTurns ?? EMPTY_TURNS;
  const hasExpectedTurns = Boolean(
    activeMainSession && (activeMainSession.providerLocked || activeMainSession.turnCount > 0),
  );
  const isLoadingTurns = Boolean(
    activeMainSessionId &&
    turns.length === 0 &&
    (isLoadingTurnsFlag || (rawTurns === undefined && !turnLoadError && hasExpectedTurns)),
  );
  const hasMultipleTabs = openSessionCount + previewCount + openWfCount >= 2;
  const isActiveCreationJob = Boolean(
    workspaceCreationJob &&
    ((workspaceId === null &&
      (workspaceCreationJob.workspaceId === null ||
        workspaceCreationJob.workspaceId === activeWorkspaceId)) ||
      (workspaceId !== null && workspaceCreationJob.workspaceId === workspaceId)),
  );
  const effectiveWorkflowRunSlot = workflowRunSlot ?? null;

  const handleLoadMore = useCallback(() => {
    if (activeMainSessionId) return loadMoreTurns(activeMainSessionId);
    return undefined;
  }, [activeMainSessionId, loadMoreTurns]);
  const handleRetry = useCallback(() => {
    if (activeMainSessionId) void retrySessionTurns(activeMainSessionId);
  }, [activeMainSessionId, retrySessionTurns]);
  const handleOpenSideSession = useCallback(
    (originSessionId: string) => {
      const targetSes = useWorkbenchStore.getState().sessionsById[originSessionId];
      if (targetSes?.kind === 'side' && activeMainSessionId) {
        void selectSideSession(activeMainSessionId, originSessionId);
        setSideChatOpen(true);
      } else if (targetSes) {
        nav.openSession(targetSes.workspaceId, targetSes.id);
      }
    },
    [activeMainSessionId, nav, selectSideSession],
  );
  const handleOpenSideChat = useCallback(() => setSideChatOpen(true), []);
  const handleCloseSideChat = useCallback(() => setSideChatOpen(false), []);

  const openOrigin = (origin: MessageOrigin) => {
    if (origin.kind === 'session_message') {
      handleOpenSideSession(origin.sourceSessionId);
      return;
    }
    const { sessionsById, workflowRunsById } = useWorkbenchStore.getState();
    if (origin.kind === 'workflow_handoff') {
      const sourceSes = origin.sourceSessionId ? sessionsById[origin.sourceSessionId] : undefined;
      if (sourceSes) {
        nav.openSession(sourceSes.workspaceId, sourceSes.id);
        return;
      }
      const sourceRun = workflowRunsById[origin.sourceRunId];
      if (sourceRun) nav.openWorkflowRun(sourceRun.workspaceId, sourceRun.id);
      return;
    }
    if (origin.kind === 'subworkflow_wakeup') {
      const child = workflowRunsById[origin.childRunId];
      if (child) nav.openWorkflowRun(child.workspaceId, child.id);
      return;
    }
    if (origin.kind === 'butler_dispatch') nav.openButler();
  };

  const applyDraftTarget = (target: Parameters<typeof controller.updateDraftComposerTarget>[0]) => {
    if (controller.workspace) {
      void controller.updateDraftWorkspaceTarget(controller.workspace.id, target);
    } else {
      controller.updateDraftComposerTarget(target);
    }
  };

  const draftDirLabel = controller.draftComposer.pendingDirectoryPath
    ? (controller.draftComposer.pendingDirectoryPath.replace(/\/+$/, '').split('/').pop() ?? '目录')
    : (controller.draftDirectory?.name ?? '临时项目');

  return (
    <WorkbenchNavigationOverride openSideSession={handleOpenSideSession}>
      <div
        style={{ paddingBottom: 'var(--mobile-kb-inset, 0px)' }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header
          className={cn(
            'flex h-11 shrink-0 items-center justify-between gap-1.5 px-2',
            !hasMultipleTabs && 'border-b border-border/65',
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="返回"
            onClick={onBack}
            className="size-10"
          >
            <ChevronLeft className="size-5" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            onClick={() => setTabSheetOpen(true)}
            disabled={!ws || isActiveCreationJob}
            className="flex h-10 min-w-0 flex-1 flex-col items-start justify-center gap-0 rounded-xl px-1.5 text-left active:translate-y-0"
          >
            <span className="w-full truncate text-[14px] leading-tight font-semibold tracking-tight text-foreground">
              {ws ? ws.title : '新工作区'}
            </span>
            <span className="w-full truncate text-[11px] leading-tight font-normal text-muted-foreground">
              {isActiveCreationJob && workspaceCreationJob
                ? workspaceCreationJob.targetLabel
                : ws
                  ? `${dirName}${openSessionCount > 1 ? ` · ${openSessionCount}` : ''}`
                  : draftDirLabel}
            </span>
          </Button>

          {ws && !isActiveCreationJob ? (
            <div className="flex shrink-0 items-center gap-1">
              {onOpenArtifacts || onOpenBrowser ? (
                <SegmentedTabsGroup size="default" aria-label="右侧面板">
                  {onOpenArtifacts ? (
                    <SegmentedTabButton
                      iconOnly={artifactCount === 0}
                      title={`产物 (${artifactCount})`}
                      aria-label={`产物 ${artifactCount}`}
                      onClick={() => onOpenArtifacts(ws.id)}
                      className={artifactCount > 0 ? 'gap-1 px-2' : undefined}
                    >
                      <FileBox className="size-3.5" />
                      {artifactCount > 0 ? (
                        <span className="font-mono text-[10.5px] tabular-nums">
                          {artifactCount}
                        </span>
                      ) : null}
                    </SegmentedTabButton>
                  ) : null}
                  {onOpenBrowser ? (
                    <SegmentedTabButton
                      iconOnly
                      title="浏览器"
                      aria-label="浏览器"
                      onClick={() => onOpenBrowser(ws.id)}
                    >
                      <Globe className="size-3.5" />
                    </SegmentedTabButton>
                  ) : null}
                </SegmentedTabsGroup>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-circle"
                aria-label="更多操作"
                onClick={() => setMoreSheetOpen(true)}
                className="size-9 text-secondary-foreground"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </div>
          ) : null}
        </header>

        {workspaceId && !isActiveCreationJob ? (
          <MobileSessionTabBar
            workspaceId={workspaceId}
            onSelectWorkflowRun={(runId) => nav.openWorkflowRun(workspaceId, runId)}
            onNewTab={() => openDraftTab(workspaceId)}
          />
        ) : null}

        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {isActiveCreationJob && workspaceCreationJob ? (
            <WorkspaceCreationView
              key={workspaceCreationJob.clientJobId}
              job={workspaceCreationJob}
            />
          ) : effectiveWorkflowRunSlot ? (
            effectiveWorkflowRunSlot
          ) : controller.isCenteredDraft && turns.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <img src="./izzy-logo.svg" alt="Izzy" className="size-10" />
              <span className="text-[15px] font-semibold text-foreground">
                {ws ? ws.title : '新工作区'}
              </span>
              <div className="flex flex-wrap justify-center gap-1.5">
                {controller.showDirectoryBar ? (
                  <Button
                    type="button"
                    variant="surface"
                    size="xs"
                    onClick={() => setDirSheetOpen(true)}
                    className="h-8 gap-1.5 px-3"
                  >
                    <Folder className="size-3.5 text-muted-foreground" />
                    <span>{ws ? dirName : draftDirLabel}</span>
                  </Button>
                ) : null}
                {draftExtrasSlot ??
                  (hasWorkflowTemplates ? (
                    <Button
                      type="button"
                      variant="surface"
                      size="xs"
                      onClick={() => setDraftWfSheetOpen(true)}
                      className="h-8 gap-1.5 px-3"
                    >
                      <Workflow className="size-3.5 text-workflow-text" />
                      <span>{selectedDraftTemplateName ?? '工作流'}</span>
                    </Button>
                  ) : null)}
              </div>
            </div>
          ) : (
            <MobileChatStream
              workspaceId={workspaceId}
              sessionId={activeMainSessionId}
              turns={turns}
              hasMore={hasMoreTurns}
              onLoadMore={activeMainSessionId ? handleLoadMore : undefined}
              isLoading={isLoadingTurns}
              loadError={turnLoadError}
              onRetry={activeMainSessionId ? handleRetry : undefined}
              selectionHostRef={selectionHostRef}
              selectionOverlaySlot={selectionOverlaySlot}
              onOpenSideChat={handleOpenSideChat}
            />
          )}
        </main>

        {!effectiveWorkflowRunSlot && !isActiveCreationJob ? (
          <MobileComposerDock
            controller={controller}
            onOpenModelSheet={() => setModelSheetOpen(true)}
            onOpenQueueSheet={() => setQueueSheetOpen(true)}
            onOpenAnnotationsSheet={onOpenAnnotationsSheet ?? (() => setAnnotationTrayOpen(true))}
            onOpenWebAnnotationsSheet={() => setWebAnnotationTrayOpen(true)}
            onOpenSideChatSheet={onOpenSideChatSheet ?? (() => setSideChatOpen(true))}
            onToggleMentionStrip={() => setMentionOpen((v) => !v)}
            mentionSlot={
              <MobileMentionStrip
                open={mentionOpen}
                onInsert={(token) => controller.setText(`${controller.text}${token}`)}
                onClose={() => setMentionOpen(false)}
              />
            }
          />
        ) : null}

        <MobileModelSheet
          open={modelSheetOpen}
          selection={controller.modelSelection}
          providerLocked={controller.providerLocked}
          onSelect={(provider, modelId, thinkingLevel) => {
            if (controller.session) {
              void controller.setSessionModel(
                controller.session.id,
                provider,
                modelId,
                thinkingLevel,
              );
            } else if (controller.workspace) {
              controller.setDraftTabModel(
                controller.workspace.id,
                provider,
                modelId,
                thinkingLevel,
              );
            } else {
              controller.setDraftComposerModel(provider, modelId, thinkingLevel);
            }
          }}
          onClose={() => setModelSheetOpen(false)}
        />

        <MobileTabSheet
          open={tabSheetOpen}
          workspaceId={workspaceId}
          onOpenWorkflowRun={nav.openWorkflowRun}
          onClose={() => setTabSheetOpen(false)}
        />
        <MobileQueueSheet
          open={queueSheetOpen}
          controller={controller}
          onOpenOrigin={openOrigin}
          onClose={() => setQueueSheetOpen(false)}
        />
        <MobileWorkspaceMoreSheet
          open={moreSheetOpen}
          workspaceId={workspaceId}
          activeSessionId={activeMainSessionId}
          lastTurn={turns.at(-1)}
          onClose={() => setMoreSheetOpen(false)}
          onArchived={onBack}
          onOpenWorkflowRun={nav.openWorkflowRun}
        />
        <MobileDirectoryBrowserSheet
          open={dirSheetOpen}
          selectedDirectoryId={ws ? ws.directoryId : controller.draftComposer.directoryId}
          hasPendingPath={!ws && Boolean(controller.draftComposer.pendingDirectoryPath)}
          onClose={() => setDirSheetOpen(false)}
          onSelectExistingDirectory={(directoryId) =>
            applyDraftTarget({ kind: 'directory', directoryId })
          }
          onSelectScratch={() => applyDraftTarget({ kind: 'scratch' })}
          onSelectHostPath={(path) => applyDraftTarget({ kind: 'path', path })}
        />
        <MobileAnnotationSheets
          sessionId={activeMainSessionId}
          trayOpen={annotationTrayOpen}
          onCloseTray={() => setAnnotationTrayOpen(false)}
          webTrayOpen={webAnnotationTrayOpen}
          onCloseWebTray={() => setWebAnnotationTrayOpen(false)}
          webAnnotationGroups={controller.webAnnotationGroups}
          onDeleteWebComment={controller.deleteWebAnnotationComment}
          onClearWebAnnotations={controller.clearWebAnnotations}
          onPreviewImage={setLightboxArtifact}
        />
        <MobileSideChatSheet
          open={sideChatOpen}
          workspaceId={workspaceId}
          parentSessionId={activeMainSessionId}
          onClose={handleCloseSideChat}
        />
        <MobileDraftWorkflowSheet
          open={draftWfSheetOpen}
          selectedWorkflowId={controller.selectedDraftWorkflowId}
          onSelect={(wfId) => setDraftWorkflowId(controller.composerKey, wfId)}
          onClose={() => setDraftWfSheetOpen(false)}
        />
        {extraOverlaysSlot}
      </div>
    </WorkbenchNavigationOverride>
  );
}
