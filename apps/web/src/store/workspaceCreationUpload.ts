import type {
  AttachmentUploadProgress,
  SendTurnResponse,
  WebAnnotationGroupRef,
} from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  createPendingAttachment,
  formatFileSize,
  formatOversizedAttachmentMessage,
  partitionValidAttachmentFiles,
  revokePendingAttachment,
} from '@/lib/attachments';
import type { WorkbenchState } from './storeTypes';
import { DRAFT_WEB_ANNOTATION_WORKSPACE_KEY } from './webAnnotationStoreSlice';

const jobAbortControllers = new Map<string, AbortController>();
const jobCompletionTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function replaceJobAbortController(clientJobId: string): AbortController {
  const controller = new AbortController();
  jobAbortControllers.get(clientJobId)?.abort();
  jobAbortControllers.set(clientJobId, controller);
  return controller;
}

export function abortJobController(clientJobId: string): void {
  jobAbortControllers.get(clientJobId)?.abort();
}

export function releaseJobAbortController(clientJobId: string, controller: AbortController): void {
  if (jobAbortControllers.get(clientJobId) === controller) {
    jobAbortControllers.delete(clientJobId);
  }
}

export function setCompletionTimer(
  clientJobId: string,
  timer: ReturnType<typeof setTimeout>,
): void {
  clearCompletionTimer(clientJobId);
  jobCompletionTimers.set(clientJobId, timer);
}

export function deleteCompletionTimer(clientJobId: string): void {
  jobCompletionTimers.delete(clientJobId);
}

export function clearCompletionTimer(clientJobId: string): void {
  const timer = jobCompletionTimers.get(clientJobId);
  if (timer !== undefined) {
    globalThis.clearTimeout(timer);
    jobCompletionTimers.delete(clientJobId);
  }
}

export function formatAttachmentUploadDetail(progress: AttachmentUploadProgress): string {
  const fileIndex =
    progress.totalFiles > 1
      ? ` (${Math.min(progress.completedFiles + 1, progress.totalFiles)}/${progress.totalFiles})`
      : '';
  const name = progress.currentFileName ? `${progress.currentFileName}${fileIndex}` : '上传附件';
  if (progress.totalBytes > 0) {
    const loaded = formatFileSize(Math.min(progress.loadedBytes, progress.totalBytes));
    const total = formatFileSize(progress.totalBytes);
    return `${name} · ${loaded} / ${total}`;
  }
  return name;
}

export function applyAttachmentUploadProgress(
  state: WorkbenchState,
  clientJobId: string,
  progress: AttachmentUploadProgress,
): WorkbenchState | Partial<WorkbenchState> {
  const cur = state.workspaceCreationJob;
  if (!cur || cur.clientJobId !== clientJobId || cur.phase !== 'provisioning') {
    return state;
  }
  const detail = formatAttachmentUploadDetail(progress);
  const label = progress.percent !== null ? `${Math.round(progress.percent)}% · ${detail}` : detail;
  const steps = cur.steps.map((step) =>
    step.key === 'attachments'
      ? {
          ...step,
          state: 'running' as const,
          detail,
          startedAt: step.startedAt ?? Date.now(),
          progress: { percent: progress.percent, label },
        }
      : step,
  );
  return {
    workspaceCreationJob: {
      ...cur,
      steps,
    },
  };
}

export async function uploadDraftWebAnnotationsForNewWorkspace(opts: {
  readonly workspaceId: string;
  readonly getState: () => WorkbenchState;
  readonly signal?: AbortSignal;
}): Promise<{
  readonly webAnnotations: WebAnnotationGroupRef[];
  readonly attachmentIds: string[];
  readonly submittedGroupIds: string[];
}> {
  const groups =
    opts.getState().webAnnotationsByWorkspace[DRAFT_WEB_ANNOTATION_WORKSPACE_KEY] ?? [];
  if (groups.length === 0) {
    return { webAnnotations: [], attachmentIds: [], submittedGroupIds: [] };
  }
  const files: File[] = [];
  const fileGroupIndex: number[] = [];
  groups.forEach((group, idx) => {
    if (group.screenshot) {
      files.push(
        new File([group.screenshot.blob], `web-annotation-${idx + 1}.jpg`, {
          type: group.screenshot.blob.type || 'image/jpeg',
        }),
      );
      fileGroupIndex.push(idx);
    }
  });
  const attachmentIdByGroupIdx = new Map<number, string>();
  const uploadedIds: string[] = [];
  if (files.length > 0) {
    const uploaded = await daemonClient.uploadAttachments(opts.workspaceId, files, {
      signal: opts.signal,
    });
    uploaded.attachments.forEach((att, i) => {
      uploadedIds.push(att.id);
      const groupIdx = fileGroupIndex[i];
      if (groupIdx !== undefined) attachmentIdByGroupIdx.set(groupIdx, att.id);
    });
  }
  const webAnnotations: WebAnnotationGroupRef[] = groups.map((g, idx) => {
    const shotId = attachmentIdByGroupIdx.get(idx);
    return {
      id: g.id,
      source: g.source,
      anchor: g.anchor,
      comments: [...g.comments],
      ...(shotId ? { screenshotAttachmentId: shotId } : {}),
    };
  });
  return {
    webAnnotations,
    attachmentIds: uploadedIds,
    submittedGroupIds: groups.map((g) => g.id),
  };
}

export async function sendDraftTurnWithWebAnnotations(opts: {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  readonly forceEvictWorkspaceId?: string;
  readonly getState: () => WorkbenchState;
  readonly signal?: AbortSignal;
}): Promise<SendTurnResponse> {
  const wa = await uploadDraftWebAnnotationsForNewWorkspace({
    workspaceId: opts.workspaceId,
    getState: opts.getState,
    signal: opts.signal,
  });
  const res = await daemonClient.sendTurn(opts.sessionId, {
    text: opts.text,
    attachmentIds: [...opts.attachmentIds, ...wa.attachmentIds],
    ...(wa.webAnnotations.length > 0 ? { webAnnotations: wa.webAnnotations } : {}),
    ...(opts.forceEvictWorkspaceId ? { forceEvictWorkspaceId: opts.forceEvictWorkspaceId } : {}),
  });
  if (wa.submittedGroupIds.length > 0) {
    opts
      .getState()
      .consumeSubmittedWebAnnotations(DRAFT_WEB_ANNOTATION_WORKSPACE_KEY, wa.submittedGroupIds);
  }
  return res;
}

export function createDraftAttachmentActions(
  set: StoreApi<WorkbenchState>['setState'],
): Pick<WorkbenchState, 'addDraftAttachments' | 'removeDraftAttachment' | 'clearDraftAttachments'> {
  return {
    addDraftAttachments: (files) => {
      const { accepted, rejected } = partitionValidAttachmentFiles(files);
      if (rejected.length > 0) {
        notifyToast('error', formatOversizedAttachmentMessage(rejected));
      }
      if (accepted.length === 0) return;
      const created = accepted.map(createPendingAttachment);
      set((s) => ({ draftPendingAttachments: [...s.draftPendingAttachments, ...created] }));
    },
    removeDraftAttachment: (attachmentId) => {
      set((s) => {
        const target = s.draftPendingAttachments.find((a) => a.id === attachmentId);
        if (target) revokePendingAttachment(target);
        return {
          draftPendingAttachments: s.draftPendingAttachments.filter((a) => a.id !== attachmentId),
        };
      });
    },
    clearDraftAttachments: () => {
      set((s) => {
        for (const att of s.draftPendingAttachments) revokePendingAttachment(att);
        return { draftPendingAttachments: [] };
      });
    },
  };
}
