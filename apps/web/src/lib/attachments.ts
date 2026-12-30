import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LIMIT_LABEL,
  type AttachmentKind,
} from '@izzy/shared';

export interface PendingAttachment {
  readonly id: string;
  readonly file: File;
  readonly kind: AttachmentKind;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly previewUrl?: string;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function partitionValidAttachmentFiles(
  files: Iterable<File>,
  maxBytes = MAX_ATTACHMENT_BYTES,
): { readonly accepted: File[]; readonly rejected: File[] } {
  const accepted: File[] = [];
  const rejected: File[] = [];
  for (const file of files) {
    if (file.size > maxBytes) {
      rejected.push(file);
    } else {
      accepted.push(file);
    }
  }
  return { accepted, rejected };
}

export function formatOversizedAttachmentMessage(rejected: readonly File[]): string {
  if (rejected.length === 0) return '';
  const first = rejected[0]?.name || '未命名文件';
  if (rejected.length === 1) {
    return `附件「${first}」超过 ${MAX_ATTACHMENT_LIMIT_LABEL} 上限`;
  }
  return `${first} 等 ${rejected.length} 个附件超过 ${MAX_ATTACHMENT_LIMIT_LABEL} 上限`;
}

export function createPendingAttachment(file: File): PendingAttachment {
  const id = `att_${Math.random().toString(36).slice(2, 10)}`;
  const name = file.name || (file.type.startsWith('image/') ? 'pasted-image.png' : 'untitled');
  const mimeType = file.type || 'application/octet-stream';
  const kind: AttachmentKind = mimeType.startsWith('image/') ? 'image' : 'file';
  const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;

  return {
    id,
    file,
    kind,
    name,
    mimeType,
    sizeBytes: file.size,
    previewUrl,
  };
}

export function revokePendingAttachment(att: PendingAttachment): void {
  if (att.previewUrl) {
    URL.revokeObjectURL(att.previewUrl);
  }
}
