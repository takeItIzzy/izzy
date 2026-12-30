import type {
  ApiErrorResponse,
  AttachmentUploadProgress,
  FileAttachment,
  UploadAttachmentResponse,
  UploadAttachmentsResponse,
} from '@izzy/shared';
import { DaemonApiError } from './httpTransport';

export interface UploadAttachmentsOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: AttachmentUploadProgress) => void;
}

function makeAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError');
  }
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function computePercent(loadedBytes: number, totalBytes: number): number | null {
  if (totalBytes <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((loadedBytes / totalBytes) * 100)));
}

function parseXhrError(xhr: XMLHttpRequest): DaemonApiError {
  try {
    const json = JSON.parse(xhr.responseText) as ApiErrorResponse;
    if (json?.error?.code) {
      return new DaemonApiError(
        xhr.status,
        json.error.code,
        json.error.message,
        json.error.details,
      );
    }
  } catch {
    // Fall back to HTTP status text
  }
  return new DaemonApiError(
    xhr.status,
    'VALIDATION_ERROR',
    `HTTP ${xhr.status} ${xhr.statusText || 'Upload failed'}`,
  );
}

function uploadSingleFileViaXhr(opts: {
  readonly url: string;
  readonly token: string;
  readonly file: File;
  readonly signal?: AbortSignal;
  readonly onFileProgress: (loadedBytes: number) => void;
}): Promise<FileAttachment> {
  if (opts.signal?.aborted) {
    return Promise.reject(makeAbortError());
  }

  return new Promise<FileAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;

    const cleanup = () => {
      opts.signal?.removeEventListener('abort', onAbort);
    };
    const finishResolve = (att: FileAttachment) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(att);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onAbort = () => {
      xhr.abort();
      finishReject(makeAbortError());
    };

    xhr.open('POST', opts.url, true);
    // Same-origin mobile web sends cookies automatically (matching credentials: 'same-origin' in daemonClient);
    // cross-origin desktop uses Authorization: Bearer and must not force credentialed CORS preflight.
    xhr.withCredentials = false;
    if (opts.token) {
      xhr.setRequestHeader('Authorization', `Bearer ${opts.token}`);
    }
    xhr.setRequestHeader('Content-Type', opts.file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-Attachment-Name', encodeURIComponent(opts.file.name || 'attachment'));

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        opts.onFileProgress(Math.min(opts.file.size, Math.max(0, ev.loaded)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as UploadAttachmentResponse;
          if (!parsed?.attachment) {
            finishReject(
              new DaemonApiError(500, 'VALIDATION_ERROR', 'Empty attachment upload response'),
            );
            return;
          }
          finishResolve(parsed.attachment);
        } catch {
          finishReject(
            new DaemonApiError(500, 'VALIDATION_ERROR', 'Invalid attachment upload response'),
          );
        }
        return;
      }
      finishReject(parseXhrError(xhr));
    };

    xhr.onerror = () => {
      finishReject(new Error('附件上传失败，请检查连接后重试'));
    };

    xhr.onabort = () => {
      finishReject(makeAbortError());
    };

    if (opts.signal) {
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    xhr.send(opts.file);
  });
}

export async function uploadWorkspaceAttachments(opts: {
  readonly baseUrl: string;
  readonly token: string;
  readonly workspaceId: string;
  readonly files: readonly File[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: AttachmentUploadProgress) => void;
}): Promise<UploadAttachmentsResponse> {
  const { baseUrl, token, workspaceId, files, signal, onProgress } = opts;
  const totalFiles = files.length;
  const totalBytes = files.reduce((sum, f) => sum + Math.max(0, f.size), 0);
  const uploadUrl = `${baseUrl.replace(/\/+$/, '')}/api/workspaces/${encodeURIComponent(workspaceId)}/attachments/upload`;
  const localIngest =
    typeof window !== 'undefined' ? window.izzyDesktop?.ingestLocalAttachment : undefined;

  const attachments: FileAttachment[] = [];
  let completedBytes = 0;
  let completedFiles = 0;

  for (const file of files) {
    if (signal?.aborted) throw makeAbortError();
    const currentFileName = file.name || 'attachment';

    if (localIngest) {
      onProgress?.({
        loadedBytes: completedBytes,
        totalBytes,
        percent: completedFiles === 0 ? null : computePercent(completedBytes, totalBytes),
        completedFiles,
        totalFiles,
        currentFileName,
      });
      const localRes = await localIngest(workspaceId, file);
      if (signal?.aborted) throw makeAbortError();
      if (localRes.status === 'ok') {
        attachments.push(localRes.attachment);
        completedBytes += Math.max(0, file.size);
        completedFiles += 1;
        onProgress?.({
          loadedBytes: completedBytes,
          totalBytes,
          percent: computePercent(completedBytes, totalBytes),
          completedFiles,
          totalFiles,
          currentFileName,
        });
        continue;
      }
      if (localRes.status === 'error') {
        throw new DaemonApiError(localRes.httpStatus, localRes.code, localRes.message);
      }
      // 'unsupported': fall through to streaming XHR upload
    }

    onProgress?.({
      loadedBytes: completedBytes,
      totalBytes,
      percent: computePercent(completedBytes, totalBytes),
      completedFiles,
      totalFiles,
      currentFileName,
    });

    const attachment = await uploadSingleFileViaXhr({
      url: uploadUrl,
      token,
      file,
      signal,
      onFileProgress: (fileLoaded) => {
        const loadedBytes = completedBytes + fileLoaded;
        onProgress?.({
          loadedBytes,
          totalBytes,
          percent: computePercent(loadedBytes, totalBytes),
          completedFiles,
          totalFiles,
          currentFileName,
        });
      },
    });
    attachments.push(attachment);
    completedBytes += Math.max(0, file.size);
    completedFiles += 1;
    onProgress?.({
      loadedBytes: completedBytes,
      totalBytes,
      percent: computePercent(completedBytes, totalBytes),
      completedFiles,
      totalFiles,
      currentFileName,
    });
  }

  return { attachments };
}
