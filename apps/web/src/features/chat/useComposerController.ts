import { useCallback, useEffect, useRef, useState } from 'react';
import {
  hasNonEmptyMentionOrText,
  type Annotation,
  type FileAttachment,
  type QueuedMessage,
  type WorkDirectory,
  type WorkflowRun,
} from '@izzy/shared';
import { useShallow } from 'zustand/react/shallow';
import type { PendingAttachment } from '@/lib/attachments';
import { DRAFT_WORKSPACE_COMPOSER_KEY, draftTabComposerKey } from '@/store/sessionTabsSlice';
import {
  resolveActiveMainSessionId,
  resolveActiveSideSessionId,
  resolveDraftModel,
} from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { subscribeMainComposerFocus, type MainComposerFocusMode } from './composerFocusSignal';
import { uploadWorkspaceComposerFiles } from './composerUploadHelper';
import type { MentionEditorHandle } from './mention/mentionTypes';
import { canFocusMainComposerFromStore } from './useComposerKeyboard';
import { useKeyedSubmitting } from './useKeyedSubmitting';
import { useComposerWebAnnotations } from '@/features/web-annotations/useComposerWebAnnotations';

const EMPTY_ANNOTATIONS: readonly Annotation[] = [];
const EMPTY_DIRECTORIES: WorkDirectory[] = [];
const EMPTY_PENDING_ATTACHMENTS: readonly PendingAttachment[] = [];
const EMPTY_RESTORED_ATTACHMENTS: readonly FileAttachment[] = [];

export { canAutoFocusDraftComposer } from './useComposerKeyboard';

export function useComposerController(opts?: {
  readonly onWorkflowLaunched?: (run: WorkflowRun) => void;
}) {
  const [draggingOver, setDraggingOver] = useState(false);
  const [uploadProgressByKey, setUploadProgressByKey] = useState<
    Readonly<Record<string, number | null>>
  >({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<MentionEditorHandle>(null);
  const pendingFocusRafRef = useRef<number | null>(null);

  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const models = useWorkbenchStore((s) => s.models);
  const lastSelectedModel = useWorkbenchStore((s) => s.lastSelectedModel);
  const draftComposer = useWorkbenchStore((s) => s.draftComposer);
  const store = useWorkbenchStore.getState();

  const workspace = useWorkbenchStore((s) =>
    activeWorkspaceId ? s.workspacesById[activeWorkspaceId] : undefined,
  );
  const webAnns = useComposerWebAnnotations(workspace?.id);
  const activeMainSessionId = useWorkbenchStore((s) =>
    resolveActiveMainSessionId({
      workspaceId: activeWorkspaceId,
      workspacesById: s.workspacesById,
      sessionsById: s.sessionsById,
      primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
      workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
    }),
  );
  const session = useWorkbenchStore((s) =>
    activeMainSessionId ? s.sessionsById[activeMainSessionId] : undefined,
  );

  const composerKey = session
    ? session.id
    : workspace
      ? draftTabComposerKey(workspace.id)
      : DRAFT_WORKSPACE_COMPOSER_KEY;
  const text = useWorkbenchStore((s) => s.composerTextBySessionKey[composerKey] ?? '');
  const { submitting, runForKey } = useKeyedSubmitting(composerKey);

  const loadedTurnCount = useWorkbenchStore((s) =>
    session ? (s.turnsBySession[session.id]?.length ?? 0) : 0,
  );
  const sessionQueue = useWorkbenchStore((s) =>
    session ? s.queuesBySession[session.id] : undefined,
  );
  const pendingUserInput = useWorkbenchStore((s) =>
    session ? s.pendingUserInputsBySession[session.id] : undefined,
  );
  const sideChatOpen = useWorkbenchStore((s) =>
    session ? Boolean(s.sideChatOpenBySession[session.id]) : false,
  );
  const sideSessionCount = useWorkbenchStore((s) =>
    session ? (s.sideSessionIdsByParent[session.id]?.length ?? 0) : 0,
  );
  const activeSideSessionId = useWorkbenchStore((s) =>
    session
      ? resolveActiveSideSessionId({
          parentSessionId: session.id,
          sessionsById: s.sessionsById,
          sideSessionIdsByParent: s.sideSessionIdsByParent,
          activeSideSessionByParent: s.activeSideSessionByParent,
        })
      : null,
  );
  const sidePendingUserInput = useWorkbenchStore((s) =>
    activeSideSessionId ? s.pendingUserInputsBySession[activeSideSessionId] : undefined,
  );
  const turnCount = session ? Math.max(session.turnCount, loadedTurnCount) : 0;

  const workspaceHasAnyTurns = useWorkbenchStore((s) => {
    if (!workspace) return false;
    return Object.values(s.sessionsById).some(
      (ses) =>
        ses.workspaceId === workspace.id &&
        (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
        (ses.turnCount > 0 || (s.turnsBySession[ses.id]?.length ?? 0) > 0),
    );
  });

  const pendingAnnotations = useWorkbenchStore(
    useShallow((s) => {
      if (!session) return EMPTY_ANNOTATIONS;
      const ids = s.annotationIdsBySession[session.id];
      if (!ids || ids.length === 0) return EMPTY_ANNOTATIONS;
      const pending = ids
        .map((id) => s.annotationsById[id])
        .filter((ann): ann is Annotation => Boolean(ann && ann.status === 'pending'));
      return pending.length > 0 ? pending : EMPTY_ANNOTATIONS;
    }),
  );

  const isWorkspaceCreationDraft = !workspace;
  const attachments = useWorkbenchStore((s) =>
    isWorkspaceCreationDraft
      ? s.draftPendingAttachments
      : (s.composerPendingAttachmentsByKey[composerKey] ?? EMPTY_PENDING_ATTACHMENTS),
  );
  const restoredAttachments = useWorkbenchStore((s) =>
    isWorkspaceCreationDraft
      ? EMPTY_RESTORED_ATTACHMENTS
      : (s.composerRestoredAttachmentsByKey[composerKey] ?? EMPTY_RESTORED_ATTACHMENTS),
  );
  const isWorkspaceDraftTab = Boolean(workspace && !session);
  const providerLocked = Boolean(session && (session.providerLocked || turnCount > 0));
  const isCenteredDraft = isWorkspaceCreationDraft || isWorkspaceDraftTab || !providerLocked;
  const canAutoFocusDraft = isCenteredDraft && workspace?.status !== 'archived';
  const showDirectoryBar =
    isWorkspaceCreationDraft ||
    (Boolean(workspace && session) && !providerLocked && !workspaceHasAnyTurns);
  const directories = useWorkbenchStore(
    useShallow((s) => {
      if (!showDirectoryBar) return EMPTY_DIRECTORIES;
      return s.directoryOrder
        .map((id) => s.directoriesById[id])
        .filter((d): d is WorkDirectory => Boolean(d));
    }),
  );
  const draftDirectory = useWorkbenchStore((s) =>
    !workspace && draftComposer.directoryId
      ? s.directoriesById[draftComposer.directoryId]
      : undefined,
  );

  const scheduleComposerFocus = useCallback((mode: MainComposerFocusMode = 'draft-only') => {
    if (pendingFocusRafRef.current !== null) {
      window.cancelAnimationFrame(pendingFocusRafRef.current);
    }
    pendingFocusRafRef.current = window.requestAnimationFrame(() => {
      pendingFocusRafRef.current = null;
      const doc = typeof document !== 'undefined' ? document : undefined;
      if (canFocusMainComposerFromStore(useWorkbenchStore.getState(), mode, doc)) {
        editorRef.current?.focus();
      }
    });
  }, []);

  useEffect(() => {
    if (!canAutoFocusDraft) return;
    scheduleComposerFocus('draft-only');
  }, [canAutoFocusDraft, composerKey, scheduleComposerFocus]);

  useEffect(() => subscribeMainComposerFocus(scheduleComposerFocus), [scheduleComposerFocus]);

  useEffect(
    () => () => {
      if (pendingFocusRafRef.current !== null) {
        window.cancelAnimationFrame(pendingFocusRafRef.current);
      }
    },
    [],
  );

  const draftTabState = useWorkbenchStore((s) =>
    workspace ? s.draftTabByWorkspace[workspace.id] : undefined,
  );
  const modelSelection = session
    ? {
        provider: session.provider,
        modelId: session.modelId,
        thinkingLevel: session.thinkingLevel,
      }
    : workspace
      ? resolveDraftModel(models, draftTabState ?? lastSelectedModel ?? draftComposer)
      : {
          provider: draftComposer.provider,
          modelId: draftComposer.modelId,
          thinkingLevel: draftComposer.thinkingLevel,
        };

  const addFiles = (files: Iterable<File>) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    if (isWorkspaceCreationDraft) {
      store.addDraftAttachments(list);
      return;
    }
    store.addComposerAttachments(composerKey, list);
  };

  const removeAttachment = (attId: string) => {
    if (isWorkspaceCreationDraft) {
      store.removeDraftAttachment(attId);
      return;
    }
    store.removeComposerAttachment(composerKey, attId);
  };

  const removeRestoredAttachment = (attId: string) => {
    if (isWorkspaceCreationDraft) return;
    store.removeRestoredComposerAttachment(composerKey, attId);
  };

  const hasComposerContent =
    hasNonEmptyMentionOrText(text) ||
    attachments.length > 0 ||
    restoredAttachments.length > 0 ||
    pendingAnnotations.length > 0 ||
    webAnns.webAnnotationGroups.length > 0;

  const setKeyUploadProgress = (key: string, percent: number | null | undefined) => {
    setUploadProgressByKey((prev) => {
      if (percent === undefined) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (prev[key] === percent) return prev;
      return { ...prev, [key]: percent };
    });
  };

  const uploadWorkspaceFiles = (
    workspaceId: string,
    pendingToUpload: readonly PendingAttachment[],
    restoredToKeep: readonly FileAttachment[],
    submitKey: string,
  ): Promise<string[] | null> =>
    uploadWorkspaceComposerFiles({
      workspaceId,
      pendingToUpload,
      restoredToKeep,
      onProgress: (percent) => setKeyUploadProgress(submitKey, percent),
    });

  const clearComposerInputs = (targetKey = composerKey) => {
    store.setComposerText(targetKey, '');
    store.clearComposerAttachments(targetKey);
  };

  const selectedDraftWorkflowId = useWorkbenchStore((s) =>
    isCenteredDraft ? (s.draftWorkflowIdByComposerKey[composerKey] ?? null) : null,
  );

  const resolvePayloadText = (rawText: string, workflowId?: string | null) =>
    hasNonEmptyMentionOrText(rawText)
      ? rawText.trim()
      : pendingAnnotations.length > 0 || webAnns.webAnnotationGroups.length > 0 || workflowId
        ? ''
        : '请查看附带附件。';

  const handleSend = async (overrideText?: string) => {
    const effectiveText =
      overrideText ?? useWorkbenchStore.getState().composerTextBySessionKey[composerKey] ?? text;
    const webAnnSnapshot = [...webAnns.webAnnotationGroups];
    const hasEffectiveContent =
      hasNonEmptyMentionOrText(effectiveText) ||
      attachments.length > 0 ||
      restoredAttachments.length > 0 ||
      pendingAnnotations.length > 0 ||
      webAnnSnapshot.length > 0;
    if (submitting || (!hasEffectiveContent && !selectedDraftWorkflowId)) return;
    const payloadText = resolvePayloadText(effectiveText, selectedDraftWorkflowId);
    const annotationIds = pendingAnnotations.map((a) => a.id);
    const submitKey = composerKey;
    const pendingSnapshot = [...attachments];
    const restoredSnapshot = [...restoredAttachments];

    if (isCenteredDraft && selectedDraftWorkflowId) {
      await runForKey(submitKey, async () => {
        const attachmentIds = workspace
          ? await uploadWorkspaceFiles(workspace.id, pendingSnapshot, restoredSnapshot, submitKey)
          : [];
        if (workspace && !attachmentIds) return;
        const created = await store.launchWorkflowFromDraft({
          workspaceId: workspace?.id ?? null,
          directoryId: draftComposer.directoryId,
          pendingDirectoryPath: draftComposer.pendingDirectoryPath,
          templateId: selectedDraftWorkflowId,
          goal: payloadText,
          composerKey: submitKey,
          attachmentIds: attachmentIds ?? [],
        });
        if (created) {
          clearComposerInputs(submitKey);
          opts?.onWorkflowLaunched?.(created);
        }
      });
      return;
    }

    if (!workspace) {
      void store.sendDraftMessage(payloadText);
      return;
    }

    await runForKey(submitKey, async () => {
      const attachmentIds = await uploadWorkspaceFiles(
        workspace.id,
        pendingSnapshot,
        restoredSnapshot,
        submitKey,
      );
      if (!attachmentIds) return;
      const preparedWebAnns = await webAnns.prepareForSend(workspace.id, webAnnSnapshot);
      if (!preparedWebAnns) return;
      const mergedIds = [...attachmentIds, ...preparedWebAnns.screenshotAttachmentIds];
      const dispatched = !session
        ? await store.sendNewTabMessage(
            workspace.id,
            payloadText,
            mergedIds,
            undefined,
            preparedWebAnns.webAnnotations,
          )
        : await store.sendMessage(
            session.id,
            payloadText,
            mergedIds,
            undefined,
            annotationIds,
            preparedWebAnns.webAnnotations,
          );

      if (dispatched) {
        if (preparedWebAnns.submittedGroupIds.length > 0)
          webAnns.consumeSubmitted(preparedWebAnns.submittedGroupIds);
        clearComposerInputs(submitKey);
      }
    });
  };

  const handleEnqueue = async (): Promise<'queued' | 'dispatched' | 'failed'> => {
    if (submitting || !workspace || !session || !hasComposerContent) return 'failed';
    const payloadText = resolvePayloadText(text);
    const annotationIds = pendingAnnotations.map((a) => a.id);
    const webAnnSnapshot = [...webAnns.webAnnotationGroups];
    const submitKey = composerKey;
    const pendingSnapshot = [...attachments];
    const restoredSnapshot = [...restoredAttachments];

    const result = await runForKey(
      submitKey,
      async (): Promise<'queued' | 'dispatched' | 'failed'> => {
        const attachmentIds = await uploadWorkspaceFiles(
          workspace.id,
          pendingSnapshot,
          restoredSnapshot,
          submitKey,
        );
        if (!attachmentIds) return 'failed';
        const preparedWebAnns = await webAnns.prepareForSend(workspace.id, webAnnSnapshot);
        if (!preparedWebAnns) return 'failed';
        const mergedIds = [...attachmentIds, ...preparedWebAnns.screenshotAttachmentIds];
        if (useWorkbenchStore.getState().sessionsById[session.id]?.status !== 'running') {
          const sent = await store.sendMessage(
            session.id,
            payloadText,
            mergedIds,
            undefined,
            annotationIds,
            preparedWebAnns.webAnnotations,
          );
          if (sent) {
            if (preparedWebAnns.submittedGroupIds.length > 0)
              webAnns.consumeSubmitted(preparedWebAnns.submittedGroupIds);
            clearComposerInputs(submitKey);
          }
          return sent ? 'dispatched' : 'failed';
        }
        const outcome = await store.enqueueMessage(
          session.id,
          payloadText,
          mergedIds,
          annotationIds,
          preparedWebAnns.webAnnotations,
        );
        if (outcome !== 'failed') {
          if (preparedWebAnns.submittedGroupIds.length > 0)
            webAnns.consumeSubmitted(preparedWebAnns.submittedGroupIds);
          clearComposerInputs(submitKey);
        }
        return outcome;
      },
    );
    return result ?? 'failed';
  };

  const handleEditQueuedMessage = (message: QueuedMessage) => {
    if (!session) return;
    const nextText = text.trim()
      ? message.text
        ? `${text}\n${message.text}`
        : text
      : message.text;
    store.setComposerText(composerKey, nextText);
    if (message.attachments.length > 0) {
      store.addRestoredComposerAttachments(composerKey, message.attachments);
    }
    void store.removeQueuedMessage(session.id, message.id);
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  return {
    workspace,
    session,
    composerKey,
    text,
    setText: (nextText: string) => store.setComposerText(composerKey, nextText),
    attachments,
    restoredAttachments,
    removeRestoredAttachment,
    draggingOver,
    setDraggingOver,
    submitting,
    uploadProgress: uploadProgressByKey[composerKey],
    fileInputRef,
    editorRef,
    directories,
    draftDirectory,
    sessionQueue,
    pendingUserInput,
    sideChatOpen,
    sideSessionCount,
    activeSideSessionId,
    sidePendingUserInput,
    draftComposer,
    pendingAnnotations,
    webAnnotationGroups: webAnns.webAnnotationGroups,
    deleteWebAnnotationComment: webAnns.deleteComment,
    clearWebAnnotations: webAnns.clearAll,
    isCenteredDraft,
    showDirectoryBar,
    providerLocked,
    modelSelection,
    selectedDraftWorkflowId,
    hasComposerContent: hasComposerContent || Boolean(selectedDraftWorkflowId),
    addFiles,
    removeAttachment,
    handleSend,
    handleEnqueue,
    handleEditQueuedMessage,
    setSessionModel: store.setSessionModel,
    setDraftTabModel: store.setDraftTabModel,
    setDraftComposerModel: store.setDraftComposerModel,
    updateDraftWorkspaceTarget: store.updateDraftWorkspaceTarget,
    updateDraftComposerTarget: store.updateDraftComposerTarget,
    replaceSessionQueue: store.replaceSessionQueue,
    directSendQueuedMessage: store.directSendQueuedMessage,
    removeQueuedMessage: store.removeQueuedMessage,
    resumeSessionQueue: store.resumeSessionQueue,
    stopGeneration: store.stopGeneration,
    unarchiveWorkspace: store.unarchiveWorkspace,
    setLightboxArtifact: store.setLightboxArtifact,
    deleteAnnotation: store.deleteAnnotation,
    clearPendingAnnotations: store.clearPendingAnnotations,
    requestJumpToAnchor: store.requestJumpToAnchor,
    setTabSideChatOpen: store.setTabSideChatOpen,
    selectSideSession: store.selectSideSession,
  };
}
