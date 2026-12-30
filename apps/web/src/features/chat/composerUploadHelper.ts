import type { FileAttachment } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import type { PendingAttachment } from '@/lib/attachments';

export async function uploadWorkspaceComposerFiles(opts: {
  readonly workspaceId: string;
  readonly pendingToUpload: readonly PendingAttachment[];
  readonly restoredToKeep: readonly FileAttachment[];
  readonly onProgress: (percent: number | null | undefined) => void;
}): Promise<string[] | null> {
  const ids = opts.restoredToKeep.map((a) => a.id);
  if (opts.pendingToUpload.length === 0) return ids;
  opts.onProgress(null);
  try {
    const uploaded = await daemonClient.uploadAttachments(
      opts.workspaceId,
      opts.pendingToUpload.map((a) => a.file),
      {
        onProgress: (progress) => opts.onProgress(progress.percent),
      },
    );
    return [...ids, ...uploaded.attachments.map((a) => a.id)];
  } catch (err) {
    notifyToast('error', err instanceof Error ? err.message : '附件上传失败');
    return null;
  } finally {
    opts.onProgress(undefined);
  }
}
