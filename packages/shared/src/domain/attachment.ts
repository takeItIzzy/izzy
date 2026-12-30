export const MAX_ATTACHMENT_BYTES = 500 * 1024 * 1024;
export const MAX_ATTACHMENT_LIMIT_LABEL = '500 MiB';

export interface AttachmentUploadProgress {
  readonly loadedBytes: number;
  readonly totalBytes: number;
  readonly percent: number | null;
  readonly completedFiles: number;
  readonly totalFiles: number;
  readonly currentFileName?: string;
}
