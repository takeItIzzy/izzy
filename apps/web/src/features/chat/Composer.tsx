import { useMemo } from 'react';
import { ArchiveRestore, AtSign, Lock, Paperclip } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { ComposerActionButton } from '@/components/patterns/ComposerActionButton';
import { ComposerShell } from '@/components/patterns/ComposerShell';
import { VoiceDictationButton } from '@/components/patterns/VoiceDictationButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useComposerVoice } from '@/features/speech/useComposerVoice';
import { InlineTaskMentionPill } from '@/features/tasks/InlineTaskMentionPill';
import { useTaskMentionSource } from '@/features/tasks/useTaskMentionSource';
import {
  DraftWorkflowChainPreview,
  DraftWorkflowPicker,
} from '@/features/workflows/DraftWorkflowPicker';
import { InlineWorkflowMentionPill } from '@/features/workflows/InlineWorkflowMentionPill';
import {
  useWorkflowRunMentionSource,
  useWorkflowTemplateMentionSource,
} from '@/features/workflows/useWorkflowMentionSources';
import {
  isSessionWaitingForSubworkflow,
  selectRunAncestryPath,
} from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { PendingAnnotationTray } from './annotations/PendingAnnotationTray';
import { WebAnnotationComposerTray } from '@/features/web-annotations/WebAnnotationComposerTray';
import { ComposerAttachmentStrip } from './ComposerAttachmentStrip';
import { ComposerDirectoryBar, resolveComposerDirectoryTarget } from './ComposerDirectoryBar';
import { requestMainComposerFocus } from './composerFocusSignal';
import { ComposerModelControls } from './ComposerModelControls';
import { MentionEditor } from './mention/MentionEditor';
import { ComposerQueueTray } from './queue/ComposerQueueTray';
import { resolveUserInputKeyboardOwner, SessionUserInputDock } from './SessionUserInputDock';
import { useComposerController } from './useComposerController';
import { useComposerKeyboard } from './useComposerKeyboard';

const EMPTY_SESSION_TITLES: Readonly<Record<string, string>> = {};

export function Composer() {
  const ctrl = useComposerController();
  const taskMentionSource = useTaskMentionSource();
  const workflowTemplateMentionSource = useWorkflowTemplateMentionSource();
  const workflowRunMentionSource = useWorkflowRunMentionSource();
  const mentionSources = useMemo(
    () => [taskMentionSource, workflowTemplateMentionSource, workflowRunMentionSource],
    [taskMentionSource, workflowTemplateMentionSource, workflowRunMentionSource],
  );
  const { workspace, session } = ctrl;
  const lastTurnStatus = useWorkbenchStore((s) => {
    if (!session) return undefined;
    const turns = s.turnsBySession[session.id];
    return turns && turns.length > 0 ? turns[turns.length - 1]!.status : undefined;
  });
  const resumeSession = useWorkbenchStore((s) => s.resumeSession);
  const openWorkflowNodeSession = useWorkbenchStore((s) => s.openWorkflowNodeSession);
  const openWorkflowRunPath = useWorkbenchStore((s) => s.openWorkflowRunPath);
  const openButler = useWorkbenchStore((s) => s.openButler);
  const isWaitingSubworkflow = useWorkbenchStore((s) =>
    isSessionWaitingForSubworkflow(session, s.workflowRunsById),
  );
  const originSessionTitles = useWorkbenchStore(
    useShallow((s) => {
      const batches = ctrl.sessionQueue?.batches;
      if (!batches || batches.length === 0) return EMPTY_SESSION_TITLES;
      const out: Record<string, string> = {};
      for (const batch of batches) {
        for (const msg of batch.messages) {
          if (msg.originSessionId && !(msg.originSessionId in out)) {
            const title = s.sessionsById[msg.originSessionId]?.title;
            if (title) out[msg.originSessionId] = title;
          }
        }
      }
      return out;
    }),
  );
  const mainPaneHidden = useWorkbenchStore(
    (s) => s.mainView !== 'workspace' || (s.rightDrawerMode !== 'closed' && s.mainPaneCollapsed),
  );
  const hasActiveAnnotationPopover = useWorkbenchStore((s) => s.activeAnnotationPopover !== null);

  const isArchived = workspace?.status === 'archived';
  const scopedPendingUserInputs = {
    ...(session && ctrl.pendingUserInput ? { [session.id]: ctrl.pendingUserInput } : {}),
    ...(ctrl.activeSideSessionId && ctrl.sidePendingUserInput
      ? { [ctrl.activeSideSessionId]: ctrl.sidePendingUserInput }
      : {}),
  };
  const keyboardOwner = resolveUserInputKeyboardOwner({
    sideChatOpen: ctrl.sideChatOpen,
    primarySessionId: session?.id,
    sideSessionId: ctrl.activeSideSessionId,
    pendingUserInputsBySession: scopedPendingUserInputs,
  });
  const isRunning = session?.status === 'running';
  const voice = useComposerVoice({
    enabled: !isArchived && !ctrl.submitting,
    getText: () =>
      useWorkbenchStore.getState().composerTextBySessionKey[ctrl.composerKey] ?? ctrl.text,
    setText: ctrl.setText,
    onFocusInput: () => ctrl.editorRef.current?.focus(),
    onAutoSend: (finalText) => {
      void ctrl.handleSend(finalText);
    },
  });
  const canSubmit = ctrl.hasComposerContent && !ctrl.submitting;
  const canEnqueue = Boolean(isRunning && workspace && session && canSubmit);

  useComposerKeyboard({
    enabled:
      !isArchived &&
      !mainPaneHidden &&
      !hasActiveAnnotationPopover &&
      keyboardOwner === 'none' &&
      canSubmit,
    canSubmit,
    canEnqueue,
    scope: 'main',
    onSend: () => {
      void ctrl.handleSend();
    },
    onEnqueue: () => {
      void ctrl.handleEnqueue();
    },
  });

  if (workspace && isArchived) {
    return (
      <div className="shrink-0 px-4 pt-2 pb-2 md:px-6">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2.5 shadow-card">
          <div className="flex items-center gap-2 text-[12.5px] text-secondary-foreground">
            <Lock className="size-3.5 shrink-0 text-muted-foreground" />
            <span>已归档</span>
          </div>
          <Button
            variant="soft"
            size="xs"
            onClick={() => void ctrl.unarchiveWorkspace(workspace.id)}
            className="h-auto shrink-0 gap-1.5 rounded-xl border border-primary/40 px-3 py-1 text-[12px]"
          >
            <ArchiveRestore className="size-3.5" />
            恢复
          </Button>
        </div>
      </div>
    );
  }

  const canResume = Boolean(
    session &&
    !isRunning &&
    !ctrl.pendingUserInput &&
    (session.status === 'error' || lastTurnStatus === 'failed' || lastTurnStatus === 'interrupted'),
  );
  const handleResume = () => {
    if (!session) return;
    void resumeSession(session.id);
  };
  const directoryTarget = resolveComposerDirectoryTarget({
    workspace,
    draftDirectory: ctrl.draftDirectory,
    pendingDirectoryPath: ctrl.draftComposer.pendingDirectoryPath,
  });

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    ctrl.setDraggingOver(false);
    if (e.dataTransfer.files.length > 0) {
      ctrl.addFiles(e.dataTransfer.files);
      requestMainComposerFocus('any');
    }
  };

  return (
    <div
      className={
        ctrl.isCenteredDraft
          ? 'flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 pt-6 pb-16 md:px-6'
          : 'shrink-0 px-4 pt-2 pb-2 md:px-6'
      }
    >
      <div className={ctrl.isCenteredDraft ? 'w-full max-w-3xl' : 'mx-auto max-w-3xl'}>
        {ctrl.showDirectoryBar || ctrl.isCenteredDraft ? (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {ctrl.showDirectoryBar ? (
              <ComposerDirectoryBar
                target={directoryTarget}
                directories={ctrl.directories}
                onChangeTarget={(target) => {
                  if (workspace) {
                    void ctrl.updateDraftWorkspaceTarget(workspace.id, target);
                  } else {
                    ctrl.updateDraftComposerTarget(target);
                  }
                }}
              />
            ) : null}
            {ctrl.isCenteredDraft ? (
              <DraftWorkflowPicker
                composerKey={ctrl.composerKey}
                onAfterSelect={() => requestMainComposerFocus('any')}
              />
            ) : null}
          </div>
        ) : null}

        {ctrl.isCenteredDraft ? <DraftWorkflowChainPreview composerKey={ctrl.composerKey} /> : null}

        {workspace && session && ctrl.sessionQueue && ctrl.sessionQueue.batches.length > 0 ? (
          <ComposerQueueTray
            batches={ctrl.sessionQueue.batches}
            paused={ctrl.sessionQueue.paused}
            resolveOriginLabel={(originSessionId) =>
              originSessionTitles[originSessionId] ?? '来自侧边会话'
            }
            onOpenOriginSession={(originSessionId) => {
              const targetSes = useWorkbenchStore.getState().sessionsById[originSessionId];
              if (targetSes?.kind === 'side') {
                void ctrl.selectSideSession(session.id, originSessionId);
                void ctrl.setTabSideChatOpen(session.id, true);
              } else {
                openWorkflowNodeSession(originSessionId);
              }
            }}
            onOpenOrigin={(origin) => {
              const { sessionsById, workflowRunsById } = useWorkbenchStore.getState();
              if (origin.kind === 'session_message') {
                const targetSes = sessionsById[origin.sourceSessionId];
                if (targetSes?.kind === 'side') {
                  void ctrl.selectSideSession(session.id, origin.sourceSessionId);
                  void ctrl.setTabSideChatOpen(session.id, true);
                } else {
                  openWorkflowNodeSession(origin.sourceSessionId);
                }
                return;
              }
              if (origin.kind === 'workflow_handoff') {
                if (origin.sourceSessionId && sessionsById[origin.sourceSessionId]) {
                  openWorkflowNodeSession(origin.sourceSessionId);
                  return;
                }
                const sourceRun = workflowRunsById[origin.sourceRunId];
                if (sourceRun) {
                  openWorkflowRunPath(
                    sourceRun.workspaceId,
                    selectRunAncestryPath(workflowRunsById, sourceRun.id),
                  );
                }
                return;
              }
              if (origin.kind === 'subworkflow_wakeup') {
                const child = workflowRunsById[origin.childRunId];
                if (child) {
                  openWorkflowRunPath(
                    child.workspaceId,
                    selectRunAncestryPath(workflowRunsById, child.id),
                  );
                }
                return;
              }
              if (origin.kind === 'butler_dispatch') {
                openButler();
              }
            }}
            onReplaceQueue={(nextBatches) => void ctrl.replaceSessionQueue(session.id, nextBatches)}
            onEditMessage={ctrl.handleEditQueuedMessage}
            onDirectSendMessage={(msgId) => void ctrl.directSendQueuedMessage(session.id, msgId)}
            onRemoveMessage={(msgId) => void ctrl.removeQueuedMessage(session.id, msgId)}
            onResumeQueue={() => void ctrl.resumeSessionQueue(session.id)}
          />
        ) : null}

        {session ? (
          <PendingAnnotationTray
            annotations={ctrl.pendingAnnotations}
            onLocate={(ann) =>
              ctrl.requestJumpToAnchor({
                turnId: ann.anchor.turnId,
                itemId: ann.anchor.itemId,
                annotationId: ann.id,
                quote: ann.anchor.quote,
              })
            }
            onEdit={(ann) =>
              ctrl.requestJumpToAnchor({
                turnId: ann.anchor.turnId,
                itemId: ann.anchor.itemId,
                annotationId: ann.id,
                quote: ann.anchor.quote,
                openPopover: true,
              })
            }
            onDelete={(annId) => void ctrl.deleteAnnotation(annId)}
            onClearAll={() => void ctrl.clearPendingAnnotations(session.id)}
          />
        ) : null}

        <WebAnnotationComposerTray
          groups={ctrl.webAnnotationGroups}
          onDeleteComment={ctrl.deleteWebAnnotationComment}
          onClearAll={ctrl.clearWebAnnotations}
          onPreviewImage={ctrl.setLightboxArtifact}
        />

        <SessionUserInputDock
          sessionId={session?.id}
          keyboardEnabled={keyboardOwner === 'primary'}
        />

        <ComposerShell
          surface="desktop"
          draggingOver={ctrl.draggingOver}
          voiceAura={voice.shellAura}
          className="composer-mention-anchor"
          onDragOver={(e) => {
            e.preventDefault();
            ctrl.setDraggingOver(true);
          }}
          onDragLeave={() => ctrl.setDraggingOver(false)}
          onDrop={handleDrop}
          header={
            <>
              {isWaitingSubworkflow ? (
                <div
                  data-composer-suspended-bar
                  className="flex items-center gap-2 border-b border-border/70 bg-secondary/50 px-3 py-1.5 text-[11.5px] text-secondary-foreground"
                >
                  <AuraOrbLoader pulseSeq={1} className="shrink-0" />
                  <span className="truncate">挂起等待子流完成 · 可直接发消息插话</span>
                </div>
              ) : null}
              <ComposerAttachmentStrip
                restoredAttachments={ctrl.restoredAttachments}
                pendingAttachments={ctrl.attachments}
                submitting={ctrl.submitting}
                onPreviewImage={ctrl.setLightboxArtifact}
                onRemoveRestored={ctrl.removeRestoredAttachment}
                onRemovePending={ctrl.removeAttachment}
              />
            </>
          }
          leading={
            <>
              <Input
                ref={ctrl.fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    ctrl.addFiles(e.target.files);
                    requestMainComposerFocus('any');
                  }
                  e.target.value = '';
                }}
              />
              <Button
                variant="ghost"
                size="icon-xs"
                title="添加附件"
                aria-label="添加附件"
                onClick={() => ctrl.fileInputRef.current?.click()}
                className="size-7 rounded-xl text-secondary-foreground hover:text-foreground"
              >
                <Paperclip className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                title="引用任务 (@)"
                aria-label="引用任务"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => ctrl.editorRef.current?.insertTriggerAtCaret()}
                className="size-7 rounded-xl text-secondary-foreground hover:text-foreground"
              >
                <AtSign className="size-3.5" />
              </Button>

              <ComposerModelControls
                selection={ctrl.modelSelection}
                providerLocked={ctrl.providerLocked}
                isCenteredDraft={ctrl.isCenteredDraft}
                onChangeModel={(provider, modelId, thinkingLevel) => {
                  if (session) {
                    void ctrl.setSessionModel(session.id, provider, modelId, thinkingLevel);
                  } else if (workspace) {
                    ctrl.setDraftTabModel(workspace.id, provider, modelId, thinkingLevel);
                  } else {
                    ctrl.setDraftComposerModel(provider, modelId, thinkingLevel);
                  }
                }}
              />
            </>
          }
          trailing={
            <>
              {voice.available ? <VoiceDictationButton voice={voice} /> : null}
              <ComposerActionButton
                hasContent={ctrl.hasComposerContent}
                isRunning={Boolean(isRunning)}
                hasPendingUserInput={Boolean(ctrl.pendingUserInput)}
                canInterrupt={Boolean(session)}
                canResume={canResume}
                submitting={ctrl.submitting}
                uploadProgress={ctrl.uploadProgress}
                onSend={() => void ctrl.handleSend()}
                onStop={() => {
                  if (session) void ctrl.stopGeneration(session.id);
                }}
                onResume={handleResume}
              />
            </>
          }
        >
          <MentionEditor
            ref={ctrl.editorRef}
            value={ctrl.text}
            onChange={ctrl.setText}
            sources={mentionSources}
            renderPill={(ref, opts) =>
              ref.kind === 'task' ? (
                <InlineTaskMentionPill
                  taskId={ref.id}
                  removable={opts.removable}
                  onRemove={opts.onRemove}
                />
              ) : (
                <InlineWorkflowMentionPill
                  kind={ref.kind}
                  id={ref.id}
                  removable={opts.removable}
                  onRemove={opts.onRemove}
                />
              )
            }
            onPasteFiles={ctrl.addFiles}
            onSubmit={({ metaOrCtrl }) => {
              if (isRunning && metaOrCtrl) {
                void ctrl.handleEnqueue();
              } else {
                void ctrl.handleSend();
              }
            }}
            placeholder={
              ctrl.draggingOver
                ? '松开添加附件'
                : isWaitingSubworkflow
                  ? '向挂起中的节点补充指令…'
                  : ctrl.selectedDraftWorkflowId
                    ? '输入任务目标，键入 @ 引用任务或工作流...'
                    : '输入消息，键入 @ 引用任务或工作流...'
            }
            className={cn(
              ctrl.attachments.length > 0 || ctrl.restoredAttachments.length > 0 ? 'pt-2' : 'pt-3',
            )}
          />
        </ComposerShell>
      </div>
    </div>
  );
}
