import type { ServerWsEvent } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { emitMobileDevicesUpdated, getActivelyViewedSessionId } from '@/api/wsSessionBridge';
import { notifyToast } from '@/components/patterns/notifyToast';
import { useButlerStore } from './butlerStore';
import { isButlerWsEvent } from './butlerWsReducer';
import { clearComposerAttachmentsForKeys } from './composerAttachmentsSlice';
import { reduceServerWsEvent } from './entitiesSlice';
import { removeWorkspaceRightDrawerPref } from './rightDrawerPreferences';
import { applyShareWsEvent } from './shareStoreSlice';
import { draftTabComposerKey } from './sessionTabsSlice';
import type { WorkbenchState } from './storeTypes';
import { applyTaskWsEvent } from './taskStoreSlice';
import { applyWorkflowWsEventWithDrawer } from './workflowStoreSlice';

function clearDeletedDirectoryUiRefs(
  s: WorkbenchState,
  directoryId: string,
): Partial<WorkbenchState> {
  return {
    ...(s.draftComposer.directoryId === directoryId
      ? { draftComposer: { ...s.draftComposer, directoryId: null } }
      : {}),
    ...(s.taskDirectoryFilter === directoryId ? { taskDirectoryFilter: 'all' as const } : {}),
  };
}

export function dispatchServerWsEvent(
  event: ServerWsEvent,
  deps: {
    readonly set: StoreApi<WorkbenchState>['setState'];
    readonly get: StoreApi<WorkbenchState>['getState'];
    readonly getPinnedSessionIdsForState: (s: WorkbenchState) => string[];
    readonly syncSubscribedSessions: () => void;
  },
): void {
  const { set, get, getPinnedSessionIdsForState, syncSubscribedSessions } = deps;

  if (event.type === 'resync_required') {
    void get().initialize();
    void useButlerStore.getState().resync();
    return;
  }
  if (isButlerWsEvent(event)) {
    useButlerStore.getState().applyWsEvent(event);
    return;
  }
  if (event.type === 'mobile_devices_updated') {
    emitMobileDevicesUpdated();
    return;
  }
  if (event.type === 'toast') {
    notifyToast(event.tone, event.message);
    return;
  }
  if (event.type === 'workspace_setup_progress') {
    get().applyWorkspaceSetupProgress(event);
    return;
  }
  if (event.type === 'directory_deleted') {
    set((s) => ({
      ...reduceServerWsEvent(s, event, getPinnedSessionIdsForState(s)),
      ...clearDeletedDirectoryUiRefs(s, event.directoryId),
    }));
    return;
  }
  if (event.type === 'workspace_deleted') {
    set((s) => {
      const reduced = reduceServerWsEvent(s, event, getPinnedSessionIdsForState(s));
      const prunedTasks = applyTaskWsEvent(s, event);
      const prunedWorkflows = applyWorkflowWsEventWithDrawer(s, event);
      const nextPrefs = removeWorkspaceRightDrawerPref(s.rightDrawerPrefs, event.workspaceId);
      let activeArtifactPatch: Partial<WorkbenchState> = {};
      if (event.workspaceId in s.activeArtifactIdByWorkspace) {
        const nextActiveArtifacts = { ...s.activeArtifactIdByWorkspace };
        delete nextActiveArtifacts[event.workspaceId];
        activeArtifactPatch = {
          ...activeArtifactPatch,
          activeArtifactIdByWorkspace: nextActiveArtifacts,
        };
      }
      if (event.workspaceId in s.ephemeralPreviewByWorkspace) {
        const nextEphemeral = { ...s.ephemeralPreviewByWorkspace };
        delete nextEphemeral[event.workspaceId];
        activeArtifactPatch = {
          ...activeArtifactPatch,
          ephemeralPreviewByWorkspace: nextEphemeral,
        };
      }
      const deletedDirPatch = event.removedDirectoryId
        ? clearDeletedDirectoryUiRefs(s, event.removedDirectoryId)
        : {};
      const deletedComposerKeys = [
        draftTabComposerKey(event.workspaceId),
        ...Object.values(s.sessionsById)
          .filter((ses) => ses.workspaceId === event.workspaceId)
          .map((ses) => ses.id),
      ];
      const clearedAttachmentsPatch = clearComposerAttachmentsForKeys(s, deletedComposerKeys);
      const clearButlerPreview =
        s.butlerPreviewArtifactId !== null &&
        s.artifactsById[s.butlerPreviewArtifactId]?.workspaceId === event.workspaceId;
      const butlerPreviewPatch: Partial<WorkbenchState> = clearButlerPreview
        ? {
            butlerPreviewArtifactId: null,
            ...(s.mainView === 'butler' && s.rightDrawerMode === 'artifacts'
              ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
              : {}),
          }
        : {};
      const isCancelingCreation =
        s.workspaceCreationJob?.phase === 'canceling' &&
        s.workspaceCreationJob.workspaceId === event.workspaceId;
      return s.activeWorkspaceId === event.workspaceId && !isCancelingCreation
        ? {
            ...reduced,
            ...prunedTasks,
            ...prunedWorkflows,
            ...activeArtifactPatch,
            ...butlerPreviewPatch,
            ...deletedDirPatch,
            ...clearedAttachmentsPatch,
            activeWorkspaceId: null,
            ...(s.mainView === 'workspace'
              ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
              : {}),
            rightDrawerPrefs: nextPrefs,
          }
        : {
            ...reduced,
            ...prunedTasks,
            ...prunedWorkflows,
            ...activeArtifactPatch,
            ...butlerPreviewPatch,
            ...deletedDirPatch,
            ...clearedAttachmentsPatch,
            rightDrawerPrefs: nextPrefs,
          };
    });
    get().evictWorkspaceBrowser(event.workspaceId);
    syncSubscribedSessions();
    return;
  }
  if (event.type === 'browser_ensure_mounted') {
    get().ensureWorkspaceBrowserMounted(event.workspaceId);
    return;
  }
  if (event.type === 'browser_activity_updated') {
    get().applyBrowserActivity(event);
    return;
  }
  if (event.type === 'workspace_updated' && event.workspace.status === 'archived') {
    get().evictWorkspaceBrowser(event.workspace.id);
  }
  if (
    event.type === 'share_upserted' ||
    event.type === 'share_deleted' ||
    event.type === 'share_comment_upserted' ||
    event.type === 'share_comments_deleted'
  ) {
    set((s) => applyShareWsEvent(s, event));
    if (event.type === 'share_comment_upserted' && event.comment.unread) {
      const openSurfaces = Object.values(get().openCommentsShareIdBySurface);
      if (!openSurfaces.includes(event.share.id)) {
        notifyToast('info', `${event.comment.authorName} 在「${event.share.title}」留了评论`);
      }
    }
    return;
  }
  if (
    event.type === 'task_upserted' ||
    event.type === 'tasks_batch_updated' ||
    event.type === 'task_deleted'
  ) {
    set((s) => applyTaskWsEvent(s, event));
    return;
  }
  if (
    event.type === 'workflow_template_upserted' ||
    event.type === 'workflow_template_deleted' ||
    event.type === 'workflow_run_upserted' ||
    event.type === 'workflow_runs_batch_upserted' ||
    event.type === 'workflow_run_deleted'
  ) {
    set((s) => applyWorkflowWsEventWithDrawer(s, event));
    return;
  }
  if (
    event.type === 'turn_item_delta' ||
    event.type === 'turn_item_upsert' ||
    event.type === 'turn_finished'
  ) {
    get().onSessionStreamActivityForCreation(event.sessionId);
  }
  const readOpts = { activelyViewedSessionId: getActivelyViewedSessionId() };
  set((s) => reduceServerWsEvent(s, event, getPinnedSessionIdsForState(s), readOpts));
  if (
    event.type === 'workspace_updated' &&
    event.workspace.directoryId !== null &&
    !get().directoriesById[event.workspace.directoryId]
  ) {
    void get().initialize();
  }
}
