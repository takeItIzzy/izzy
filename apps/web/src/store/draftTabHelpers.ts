import { clearComposerAttachmentsForKeys } from './composerAttachmentsSlice';
import type { WorkbenchState } from './storeTypes';

export const DRAFT_WORKSPACE_COMPOSER_KEY = '__draft_ws__';

export function draftTabComposerKey(workspaceId: string): string {
  return `__draft_tab__:${workspaceId}`;
}

export function clearDraftTabState(
  s: Pick<
    WorkbenchState,
    | 'draftTabByWorkspace'
    | 'composerTextBySessionKey'
    | 'draftWorkflowIdByComposerKey'
    | 'composerPendingAttachmentsByKey'
    | 'composerRestoredAttachmentsByKey'
  >,
  workspaceId: string,
): Pick<
  WorkbenchState,
  'draftTabByWorkspace' | 'composerTextBySessionKey' | 'draftWorkflowIdByComposerKey'
> &
  Partial<
    Pick<WorkbenchState, 'composerPendingAttachmentsByKey' | 'composerRestoredAttachmentsByKey'>
  > {
  const composerKey = draftTabComposerKey(workspaceId);
  const nextDraftTabs = { ...s.draftTabByWorkspace };
  delete nextDraftTabs[workspaceId];
  const nextTexts = { ...s.composerTextBySessionKey };
  delete nextTexts[composerKey];
  const nextDraftWorkflows = { ...s.draftWorkflowIdByComposerKey };
  delete nextDraftWorkflows[composerKey];
  return {
    draftTabByWorkspace: nextDraftTabs,
    composerTextBySessionKey: nextTexts,
    draftWorkflowIdByComposerKey: nextDraftWorkflows,
    ...clearComposerAttachmentsForKeys(s, [composerKey]),
  };
}
