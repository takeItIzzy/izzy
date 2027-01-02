import { useEffect, useMemo, useRef, useState } from 'react';
import { TabSideChatPanel } from '@/features/sidechat/TabSideChatPanel';
import {
  shouldCompactWorkflowCompass,
  WorkflowCompass,
} from '@/features/workflows/compass/WorkflowCompass';
import {
  findRootRunId,
  parseWorkflowNodeRunLink,
  selectRunAncestryPath,
} from '@/features/workflows/workflowHierarchySelectors';
import { WorkflowRunView } from '@/features/workflows/WorkflowRunView';
import { cn } from '@/lib/utils';
import { MIN_MAIN_CHAT_WIDTH } from '@/store/sideChatLayout';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ChatView } from './ChatView';
import { Composer } from './Composer';
import { WorkspaceCreationView } from './WorkspaceCreationView';

export interface TabStageProps {
  readonly onSelectWorkflowNodeSession?: (sessionId: string) => void;
  readonly onJumpToWorkflowRun?: (runId: string) => void;
  readonly onAdvanceWorkflowRun?: (runId: string, explicitEdgeId?: string) => void;
}

/**
 * Main tab stage housing the active main chat stream, node-chat WorkflowCompass overlay, and
 * the tab-scoped sliding SideChat drawer.
 */
export function TabStage({
  onSelectWorkflowNodeSession,
  onJumpToWorkflowRun,
  onAdvanceWorkflowRun,
}: TabStageProps = {}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stageWidthRef = useRef(1000);
  const [stageWidth, setStageWidth] = useState(1000);
  const [previewSideWidth, setPreviewSideWidth] = useState<number | null>(null);
  const [overlayMode, setOverlayMode] = useState(false);

  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const activeWorkflowRunId = useWorkbenchStore((s) =>
    s.activeWorkspaceId ? (s.activeWorkflowRunIdByWorkspace[s.activeWorkspaceId] ?? null) : null,
  );
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const sideChatOpenBySession = useWorkbenchStore((s) => s.sideChatOpenBySession);
  const sideChatWidth = useWorkbenchStore((s) => s.sideChatWidth);
  const sideSessionIdsByParent = useWorkbenchStore((s) => s.sideSessionIdsByParent);
  const toggleTabSideChat = useWorkbenchStore((s) => s.toggleTabSideChat);
  const setSideChatWidth = useWorkbenchStore((s) => s.setSideChatWidth);
  const openWorkflowNodeSessionPreview = useWorkbenchStore((s) => s.openWorkflowNodeSessionPreview);
  const openWorkflowRunPath = useWorkbenchStore((s) => s.openWorkflowRunPath);
  const advanceWorkflowRun = useWorkbenchStore((s) => s.advanceWorkflowRun);

  const effectiveWidth = previewSideWidth ?? sideChatWidth;
  const thresholdRef = useRef(MIN_MAIN_CHAT_WIDTH + effectiveWidth);

  useEffect(() => {
    const nextThreshold = MIN_MAIN_CHAT_WIDTH + effectiveWidth;
    thresholdRef.current = nextThreshold;
    const nextOverlay = stageWidthRef.current < nextThreshold;
    setOverlayMode((prev) => (prev === nextOverlay ? prev : nextOverlay));
  }, [effectiveWidth]);

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const activeMainSessionId = useWorkbenchStore((s) =>
    resolveActiveMainSessionId({ ...s, workspaceId: workspace?.id ?? null }),
  );

  const isArchived = workspace?.status === 'archived';
  const isActiveCreationJob = Boolean(
    workspaceCreationJob &&
    ((workspaceCreationJob.workspaceId === null && activeWorkspaceId === null) ||
      (workspaceCreationJob.workspaceId !== null &&
        workspaceCreationJob.workspaceId === activeWorkspaceId)),
  );
  const activeWorkflowRun =
    activeWorkflowRunId && workflowRunsById[activeWorkflowRunId]
      ? workflowRunsById[activeWorkflowRunId]
      : undefined;

  const activeSession = activeMainSessionId ? sessionsById[activeMainSessionId] : undefined;
  const chatCompassTarget = useMemo(() => {
    if (isActiveCreationJob || activeWorkflowRun || !workspace || !activeSession) return null;
    if (activeSession.kind !== 'workflow_node') return null;
    const link = parseWorkflowNodeRunLink(activeSession.workflowNodeRunId);
    if (!link || !workflowRunsById[link.runId]) return null;
    return {
      rootRunId: findRootRunId(workflowRunsById, link.runId),
      runId: link.runId,
      nodeId: link.nodeId,
      sessionId: activeSession.id,
    };
  }, [activeSession, activeWorkflowRun, isActiveCreationJob, workflowRunsById, workspace]);

  const sideChatOpen = Boolean(
    !isActiveCreationJob &&
    !activeWorkflowRun &&
    workspace &&
    activeMainSessionId &&
    sideChatOpenBySession[activeMainSessionId],
  );

  const sideChatCount = useMemo(() => {
    if (!activeMainSessionId) return 0;
    const indexed = sideSessionIdsByParent[activeMainSessionId];
    if (indexed) {
      let count = 0;
      for (const id of indexed) {
        if (sessionsById[id]?.kind === 'side') count += 1;
      }
      return count;
    }
    let count = 0;
    for (const ses of Object.values(sessionsById)) {
      if (ses.kind === 'side' && ses.parentSessionId === activeMainSessionId) count += 1;
    }
    return count;
  }, [activeMainSessionId, sideSessionIdsByParent, sessionsById]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const measure = () => {
      const nextWidth = Math.round(el.getBoundingClientRect().width);
      if (nextWidth > 0) {
        stageWidthRef.current = nextWidth;
        setStageWidth((prev) => (prev === nextWidth ? prev : nextWidth));
        const nextOverlay = nextWidth < thresholdRef.current;
        setOverlayMode((prev) => (prev === nextOverlay ? prev : nextOverlay));
      }
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }

    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  const isResizing = previewSideWidth !== null;
  const mainPaddingRight = sideChatOpen && !overlayMode ? `${effectiveWidth}px` : undefined;
  const mainPaneWidth = Math.max(
    320,
    stageWidth - (sideChatOpen && !overlayMode ? effectiveWidth : 0),
  );

  const compactChatCompass = Boolean(
    chatCompassTarget &&
    workspace &&
    shouldCompactWorkflowCompass({ mode: 'chat', containerWidth: mainPaneWidth }),
  );

  return (
    <div ref={stageRef} className="relative flex min-h-0 flex-1 overflow-x-clip">
      <div
        data-main-chat="true"
        style={{ paddingRight: mainPaddingRight }}
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col',
          !isResizing &&
            'transition-[padding-right] duration-[var(--ds-duration-panel)] ease-[cubic-bezier(0.22,1,0.36,1)]',
        )}
      >
        {isActiveCreationJob && workspaceCreationJob ? (
          <WorkspaceCreationView
            key={workspaceCreationJob.clientJobId}
            job={workspaceCreationJob}
          />
        ) : activeWorkflowRun ? (
          <WorkflowRunView runId={activeWorkflowRun.id} />
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <ChatView topOverlayInset={compactChatCompass} />
            <Composer />
            {chatCompassTarget && workspace ? (
              <WorkflowCompass
                mode="chat"
                containerWidth={mainPaneWidth}
                workspaceId={workspace.id}
                rootRunId={chatCompassTarget.rootRunId}
                viewedRunId={chatCompassTarget.runId}
                focusedNodeId={chatCompassTarget.nodeId}
                focusedSessionId={chatCompassTarget.sessionId}
                onSelectNodeSession={(sid) =>
                  onSelectWorkflowNodeSession
                    ? onSelectWorkflowNodeSession(sid)
                    : openWorkflowNodeSessionPreview(sid)
                }
                onJumpToRun={(targetRunId) => {
                  if (onJumpToWorkflowRun) {
                    onJumpToWorkflowRun(targetRunId);
                    return;
                  }
                  const path = selectRunAncestryPath(
                    useWorkbenchStore.getState().workflowRunsById,
                    targetRunId,
                  );
                  if (path.length > 0) openWorkflowRunPath(workspace.id, path);
                }}
                onAdvanceRun={(targetRunId, explicitEdgeId) => {
                  if (onAdvanceWorkflowRun) {
                    onAdvanceWorkflowRun(targetRunId, explicitEdgeId);
                    return;
                  }
                  void advanceWorkflowRun(targetRunId, explicitEdgeId);
                }}
              />
            ) : null}
          </div>
        )}
      </div>

      {!isActiveCreationJob && !activeWorkflowRun && workspace && activeMainSessionId ? (
        <TabSideChatPanel
          workspaceId={workspace.id}
          parentSessionId={activeMainSessionId}
          isArchived={Boolean(isArchived)}
          open={sideChatOpen}
          width={sideChatWidth}
          sideChatCount={sideChatCount}
          overlay={overlayMode}
          onToggle={() => void toggleTabSideChat(activeMainSessionId)}
          onResize={setSideChatWidth}
          onPreviewWidth={setPreviewSideWidth}
        />
      ) : null}
    </div>
  );
}
