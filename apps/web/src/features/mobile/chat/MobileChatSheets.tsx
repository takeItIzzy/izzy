import type { MessageOrigin, Turn, Workspace } from '@izzy/shared';
import type { useComposerController } from '@/features/chat/useComposerController';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileModelSheet } from '../shared/MobileModelSheet';
import { MobileDirectoryBrowserSheet } from '../workspaces/MobileDirectoryBrowserSheet';
import { MobileAnnotationSheets } from './MobileAnnotationSheets';
import { MobileDraftWorkflowSheet } from './MobileDraftWorkflowSheet';
import { MobileQueueSheet } from './MobileQueueSheet';
import { MobileSideChatSheet } from './MobileSideChatSheet';
import { MobileTabSheet } from './MobileTabSheet';
import { MobileWorkspaceMoreSheet } from './MobileWorkspaceMoreSheet';

export type MobileChatSheetKey =
  | 'model'
  | 'tab'
  | 'queue'
  | 'more'
  | 'dir'
  | 'draftWf'
  | 'annotation'
  | 'webAnnotation'
  | 'sideChat';

export interface MobileChatSheetsProps {
  readonly workspaceId: string | null;
  readonly ws: Workspace | undefined;
  readonly activeMainSessionId: string | null;
  readonly lastTurn: Turn | undefined;
  readonly controller: ReturnType<typeof useComposerController>;
  readonly activeSheet: MobileChatSheetKey | null;
  readonly onCloseSheet: () => void;
  readonly onArchived: () => void;
  readonly onOpenSideSession: (sessionId: string) => void;
  readonly onOpenWorkflowRun: (workspaceId: string, runId: string) => void;
}

/**
 * Grouped bottom sheets for `MobileChatScreen`. `MobileTabSheet` intentionally omits
 * `onOpenWorkflowRun` so workflow/node switching stays strictly inside the single workspace layer.
 */
export function MobileChatSheets({
  workspaceId,
  ws,
  activeMainSessionId,
  lastTurn,
  controller,
  activeSheet,
  onCloseSheet,
  onArchived,
  onOpenSideSession,
  onOpenWorkflowRun,
}: MobileChatSheetsProps) {
  const nav = useWorkbenchNavigation();
  const setDraftWorkflowId = useWorkbenchStore((s) => s.setDraftWorkflowId);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);

  const openOrigin = (origin: MessageOrigin) => {
    if (origin.kind === 'session_message') {
      onOpenSideSession(origin.sourceSessionId);
      return;
    }
    const { sessionsById: liveSessions, workflowRunsById: liveRuns } = useWorkbenchStore.getState();
    if (origin.kind === 'workflow_handoff') {
      const sourceSes = origin.sourceSessionId ? liveSessions[origin.sourceSessionId] : undefined;
      if (sourceSes) {
        nav.openSession(sourceSes.workspaceId, sourceSes.id);
        return;
      }
      const sourceRun = liveRuns[origin.sourceRunId];
      if (sourceRun) nav.openWorkflowRun(sourceRun.workspaceId, sourceRun.id);
      return;
    }
    if (origin.kind === 'subworkflow_wakeup') {
      const child = liveRuns[origin.childRunId];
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

  return (
    <>
      <MobileModelSheet
        open={activeSheet === 'model'}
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
            controller.setDraftTabModel(controller.workspace.id, provider, modelId, thinkingLevel);
          } else {
            controller.setDraftComposerModel(provider, modelId, thinkingLevel);
          }
        }}
        onClose={onCloseSheet}
      />

      <MobileTabSheet
        open={activeSheet === 'tab'}
        workspaceId={workspaceId}
        onClose={onCloseSheet}
      />
      <MobileQueueSheet
        open={activeSheet === 'queue'}
        controller={controller}
        onOpenOrigin={openOrigin}
        onClose={onCloseSheet}
      />
      <MobileWorkspaceMoreSheet
        open={activeSheet === 'more'}
        workspaceId={workspaceId}
        activeSessionId={activeMainSessionId}
        lastTurn={lastTurn}
        onClose={onCloseSheet}
        onArchived={onArchived}
        onOpenWorkflowRun={onOpenWorkflowRun}
      />
      <MobileDirectoryBrowserSheet
        open={activeSheet === 'dir'}
        selectedDirectoryId={ws ? ws.directoryId : controller.draftComposer.directoryId}
        hasPendingPath={!ws && Boolean(controller.draftComposer.pendingDirectoryPath)}
        onClose={onCloseSheet}
        onSelectExistingDirectory={(directoryId) =>
          applyDraftTarget({ kind: 'directory', directoryId })
        }
        onSelectScratch={() => applyDraftTarget({ kind: 'scratch' })}
        onSelectHostPath={(path) => applyDraftTarget({ kind: 'path', path })}
      />
      <MobileAnnotationSheets
        sessionId={activeMainSessionId}
        trayOpen={activeSheet === 'annotation'}
        onCloseTray={onCloseSheet}
        webTrayOpen={activeSheet === 'webAnnotation'}
        onCloseWebTray={onCloseSheet}
        webAnnotationGroups={controller.webAnnotationGroups}
        onDeleteWebComment={controller.deleteWebAnnotationComment}
        onClearWebAnnotations={controller.clearWebAnnotations}
        onPreviewImage={setLightboxArtifact}
      />
      <MobileSideChatSheet
        open={activeSheet === 'sideChat'}
        workspaceId={workspaceId}
        parentSessionId={activeMainSessionId}
        onClose={onCloseSheet}
      />
      <MobileDraftWorkflowSheet
        open={activeSheet === 'draftWf'}
        selectedWorkflowId={controller.selectedDraftWorkflowId}
        onSelect={(wfId) => setDraftWorkflowId(controller.composerKey, wfId)}
        onClose={onCloseSheet}
      />
    </>
  );
}
