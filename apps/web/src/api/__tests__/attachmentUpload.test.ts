import type { AttachmentUploadProgress, FileAttachment } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadWorkspaceAttachments } from '../attachmentUpload';
import { DaemonApiError } from '../httpTransport';

interface FakeXhrInstance {
  method: string;
  url: string;
  withCredentials: boolean;
  headers: Record<string, string>;
  status: number;
  statusText: string;
  responseText: string;
  aborted: boolean;
  sentBody: unknown;
  upload: {
    onprogress: ((ev: { lengthComputable: boolean; loaded: number; total: number }) => void) | null;
  };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: unknown): void;
  abort(): void;
}

function makeAttachment(id: string, name: string, sizeBytes: number): FileAttachment {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'file',
    name,
    mimeType: 'application/zip',
    sizeBytes,
    localPath: `/tmp/${id}.zip`,
    assetUrl: `/api/attachments/${id}/raw`,
  };
}

describe('uploadWorkspaceAttachments', () => {
  const createdXhrs: FakeXhrInstance[] = [];
  const origXhr = globalThis.XMLHttpRequest;
  const origWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    createdXhrs.length = 0;
    class FakeXmlHttpRequest implements FakeXhrInstance {
      method = '';
      url = '';
      withCredentials = false;
      headers: Record<string, string> = {};
      status = 0;
      statusText = '';
      responseText = '';
      aborted = false;
      sentBody: unknown = null;
      upload = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;

      constructor() {
        createdXhrs.push(this);
      }
      open(method: string, url: string) {
        this.method = method;
        this.url = url;
      }
      setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
      }
      send(body: unknown) {
        this.sentBody = body;
      }
      abort() {
        this.aborted = true;
        this.onabort?.();
      }
    }
    globalThis.XMLHttpRequest = FakeXmlHttpRequest as unknown as typeof XMLHttpRequest;
    (globalThis as { window?: unknown }).window = {};
  });

  afterEach(() => {
    globalThis.XMLHttpRequest = origXhr;
    (globalThis as { window?: unknown }).window = origWindow;
    vi.restoreAllMocks();
  });

  it('streams via XHR with encoded filename header and reports cumulative progress', async () => {
    const file = new File([new Uint8Array(1000)], '归档.zip', { type: 'application/zip' });
    const progressEvents: AttachmentUploadProgress[] = [];

    const promise = uploadWorkspaceAttachments({
      baseUrl: 'http://127.0.0.1:41931',
      token: 'tok-1',
      workspaceId: 'ws_1',
      files: [file],
      onProgress: (p) => progressEvents.push(p),
    });

    const xhr = createdXhrs[0]!;
    expect(xhr.method).toBe('POST');
    expect(xhr.url).toBe('http://127.0.0.1:41931/api/workspaces/ws_1/attachments/upload');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.headers['Authorization']).toBe('Bearer tok-1');
    expect(xhr.headers['X-Attachment-Name']).toBe(encodeURIComponent('归档.zip'));
    expect(xhr.sentBody).toBe(file);

    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 400, total: 1000 });
    xhr.status = 201;
    xhr.responseText = JSON.stringify({ attachment: makeAttachment('att_1', '归档.zip', 1000) });
    xhr.onload?.();

    const res = await promise;
    expect(res.attachments).toHaveLength(1);
    expect(res.attachments[0]?.id).toBe('att_1');
    expect(progressEvents.some((e) => e.percent === 40 && e.loadedBytes === 400)).toBe(true);
    expect(progressEvents.at(-1)?.percent).toBe(100);
  });

  it('aborts active XHR when AbortSignal triggers', async () => {
    const file = new File([new Uint8Array(500)], 'big.zip', { type: 'application/zip' });
    const controller = new AbortController();

    const promise = uploadWorkspaceAttachments({
      baseUrl: 'http://127.0.0.1:41931',
      token: 'tok-1',
      workspaceId: 'ws_1',
      files: [file],
      signal: controller.signal,
    });

    const xhr = createdXhrs[0]!;
    controller.abort();
    expect(xhr.aborted).toBe(true);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('uses desktop local ingest fast path, falls back on unsupported, and propagates error', async () => {
    const fileOk = new File([new Uint8Array(200)], 'local.zip', { type: 'application/zip' });
    const filePaste = new File([new Uint8Array(100)], 'pasted.png', { type: 'image/png' });
    const ingestLocalAttachment = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'ok',
        attachment: makeAttachment('att_local', 'local.zip', 200),
      })
      .mockResolvedValueOnce({ status: 'unsupported' });

    (globalThis as { window?: unknown }).window = { izzyDesktop: { ingestLocalAttachment } };

    const promise = uploadWorkspaceAttachments({
      baseUrl: 'http://127.0.0.1:41931',
      token: 'tok-1',
      workspaceId: 'ws_1',
      files: [fileOk, filePaste],
    });

    await Promise.resolve();
    await Promise.resolve();
    const xhr = createdXhrs[0]!;
    expect(xhr).toBeTruthy();
    xhr.status = 201;
    xhr.responseText = JSON.stringify({ attachment: makeAttachment('att_xhr', 'pasted.png', 100) });
    xhr.onload?.();

    const res = await promise;
    expect(res.attachments.map((a) => a.id)).toEqual(['att_local', 'att_xhr']);

    // Error propagation from desktop local ingest
    ingestLocalAttachment.mockResolvedValueOnce({
      status: 'error',
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
      message: 'Too large',
    });
    await expect(
      uploadWorkspaceAttachments({
        baseUrl: 'http://127.0.0.1:41931',
        token: 'tok-1',
        workspaceId: 'ws_1',
        files: [fileOk],
      }),
    ).rejects.toBeInstanceOf(DaemonApiError);
  });
});
