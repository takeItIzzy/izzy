import type { FileAttachment } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  createPendingAttachment,
  formatOversizedAttachmentMessage,
  partitionValidAttachmentFiles,
  revokePendingAttachment,
  type PendingAttachment,
} from '@/lib/attachments';
import type { WorkbenchState } from './storeTypes';

export interface ComposerAttachmentsSlice {
  composerPendingAttachmentsByKey: Record<string, PendingAttachment[]>;
  composerRestoredAttachmentsByKey: Record<string, FileAttachment[]>;

  addComposerAttachments: (composerKey: string, files: Iterable<File>) => void;
  removeComposerAttachment: (composerKey: string, attachmentId: string) => void;
  addRestoredComposerAttachments: (
    composerKey: string,
    attachments: readonly FileAttachment[],
  ) => void;
  removeRestoredComposerAttachment: (composerKey: string, attachmentId: string) => void;
  clearComposerAttachments: (composerKey: string) => void;
}

export function clearComposerAttachmentsForKeys(
  s: Pick<WorkbenchState, 'composerPendingAttachmentsByKey' | 'composerRestoredAttachmentsByKey'>,
  keys: readonly string[],
): Partial<
  Pick<WorkbenchState, 'composerPendingAttachmentsByKey' | 'composerRestoredAttachmentsByKey'>
> {
  let nextPending: Record<string, PendingAttachment[]> | null = null;
  let nextRestored: Record<string, FileAttachment[]> | null = null;

  for (const key of keys) {
    const pendingList = s.composerPendingAttachmentsByKey[key];
    if (pendingList !== undefined) {
      for (const att of pendingList) {
        revokePendingAttachment(att);
      }
      if (!nextPending) {
        nextPending = { ...s.composerPendingAttachmentsByKey };
      }
      delete nextPending[key];
    }

    if (key in s.composerRestoredAttachmentsByKey) {
      if (!nextRestored) {
        nextRestored = { ...s.composerRestoredAttachmentsByKey };
      }
      delete nextRestored[key];
    }
  }

  if (!nextPending && !nextRestored) {
    return {};
  }

  return {
    ...(nextPending ? { composerPendingAttachmentsByKey: nextPending } : {}),
    ...(nextRestored ? { composerRestoredAttachmentsByKey: nextRestored } : {}),
  };
}

export function createComposerAttachmentsSlice(
  set: StoreApi<WorkbenchState>['setState'],
): ComposerAttachmentsSlice {
  return {
    composerPendingAttachmentsByKey: {},
    composerRestoredAttachmentsByKey: {},

    addComposerAttachments: (composerKey, files) => {
      const { accepted, rejected } = partitionValidAttachmentFiles(files);
      if (rejected.length > 0) {
        notifyToast('error', formatOversizedAttachmentMessage(rejected));
      }
      if (accepted.length === 0) return;
      const created = accepted.map(createPendingAttachment);
      set((s) => {
        const existing = s.composerPendingAttachmentsByKey[composerKey] ?? [];
        return {
          composerPendingAttachmentsByKey: {
            ...s.composerPendingAttachmentsByKey,
            [composerKey]: [...existing, ...created],
          },
        };
      });
    },

    removeComposerAttachment: (composerKey, attachmentId) => {
      set((s) => {
        const existing = s.composerPendingAttachmentsByKey[composerKey];
        if (!existing) return s;
        const target = existing.find((item) => item.id === attachmentId);
        if (!target) return s;
        revokePendingAttachment(target);
        const filtered = existing.filter((item) => item.id !== attachmentId);
        const nextPending = { ...s.composerPendingAttachmentsByKey };
        if (filtered.length > 0) {
          nextPending[composerKey] = filtered;
        } else {
          delete nextPending[composerKey];
        }
        return { composerPendingAttachmentsByKey: nextPending };
      });
    },

    addRestoredComposerAttachments: (composerKey, attachments) => {
      if (attachments.length === 0) return;
      set((s) => {
        const existing = s.composerRestoredAttachmentsByKey[composerKey] ?? [];
        const existingIds = new Set(existing.map((item) => item.id));
        const added = attachments.filter((item) => !existingIds.has(item.id));
        if (added.length === 0) return s;
        return {
          composerRestoredAttachmentsByKey: {
            ...s.composerRestoredAttachmentsByKey,
            [composerKey]: [...existing, ...added],
          },
        };
      });
    },

    removeRestoredComposerAttachment: (composerKey, attachmentId) => {
      set((s) => {
        const existing = s.composerRestoredAttachmentsByKey[composerKey];
        if (!existing) return s;
        const filtered = existing.filter((item) => item.id !== attachmentId);
        if (filtered.length === existing.length) return s;
        const nextRestored = { ...s.composerRestoredAttachmentsByKey };
        if (filtered.length > 0) {
          nextRestored[composerKey] = filtered;
        } else {
          delete nextRestored[composerKey];
        }
        return { composerRestoredAttachmentsByKey: nextRestored };
      });
    },

    clearComposerAttachments: (composerKey) => {
      set((s) => clearComposerAttachmentsForKeys(s, [composerKey]));
    },
  };
}
