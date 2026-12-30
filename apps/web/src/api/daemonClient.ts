import type {
  ActivateWorkspaceRequest,
  ActivateWorkspaceResponse,
  ArchiveWorkspaceRequest,
  ArchiveWorkspaceResponse,
  ArtifactContentResponse,
  BootstrapResponse,
  CancelWorkspaceSetupRequest,
  CancelWorkspaceSetupResponse,
  ClearPendingAnnotationsResponse,
  CloseSessionRequest,
  CloseSessionResponse,
  CreateAnnotationRequest,
  CreateAnnotationResponse,
  CreateDirectoryRequest,
  CreateDirectoryResponse,
  CreatePrimarySessionRequest,
  CreateSideSessionRequest,
  CreateWorkspaceRequest,
  CreateWorkspaceResponse,
  DaemonConnectionInfo,
  DirectSendQueuedMessageRequest,
  EnqueueMessageRequest,
  GetTurnItemsResponse,
  InterruptTurnResponse,
  ListAnnotationsResponse,
  ListArtifactsResponse,
  ListTurnsMode,
  ListTurnsResponse,
  PatchAnnotationRequest,
  PatchAnnotationResponse,
  PatchArtifactsCanvasLayoutRequest,
  PatchArtifactsCanvasLayoutResponse,
  PatchDirectoryRequest,
  PatchDirectoryResponse,
  PatchSessionModelRequest,
  PatchSessionModelResponse,
  PatchSessionRequest,
  PatchSessionResponse,
  PatchWorkspaceRequest,
  PatchWorkspaceResponse,
  RefreshModelsRequest,
  RefreshModelsResponse,
  ReopenSessionResponse,
  ReplaceQueueRequest,
  ResolveLocalPathRequest,
  ResolveLocalPathResponse,
  ResolveUserInputRequest,
  ResolveUserInputResponse,
  ResolveWorkspaceMediaRequest,
  ResolveWorkspaceMediaResponse,
  ResumeSessionRequest,
  SendTurnRequest,
  SendTurnResponse,
  SessionQueueResponse,
  UnarchiveWorkspaceRequest,
  UnarchiveWorkspaceResponse,
  UploadAttachmentsResponse,
  WorkspaceDiffStatResponse,
} from '@izzy/shared';

import { uploadWorkspaceAttachments, type UploadAttachmentsOptions } from './attachmentUpload';
import { DEFAULT_READ_TIMEOUT_MS, fetchWithTimeout, parseApiErrorResponse } from './httpTransport';

export { DaemonApiError, HttpTimeoutError, isAbortError } from './httpTransport';
export type { UploadAttachmentsOptions };

type RequestOptions = RequestInit & { readonly timeoutMs?: number };

export class DaemonClient {
  private connection: DaemonConnectionInfo = { baseUrl: '', token: '' };

  setConnection(conn: DaemonConnectionInfo): void {
    this.connection = conn;
  }

  getConnection(): DaemonConnectionInfo {
    return this.connection;
  }

  resolveAssetUrl(relativePath: string, options?: { readonly thumbWidth?: number }): string {
    if (!relativePath || /^(?:https?:|blob:|data:)/i.test(relativePath)) {
      return relativePath;
    }
    const cleanBase = this.connection.baseUrl.replace(/\/+$/, '');
    if (!relativePath.startsWith('/api/')) {
      return `${cleanBase}${relativePath}`;
    }
    const params: string[] = [];
    const thumbWidth = options?.thumbWidth;
    if (thumbWidth && Number.isFinite(thumbWidth) && thumbWidth > 0) {
      params.push(`w=${Math.round(thumbWidth)}`);
    }
    if (this.connection.token) {
      params.push(`token=${encodeURIComponent(this.connection.token)}`);
    }
    const querySuffix =
      params.length > 0 ? `${relativePath.includes('?') ? '&' : '?'}${params.join('&')}` : '';
    return `${cleanBase}${relativePath}${querySuffix}`;
  }

  bootstrap(): Promise<BootstrapResponse> {
    return this.requestJson('/api/bootstrap');
  }

  refreshModels(input: RefreshModelsRequest = {}): Promise<RefreshModelsResponse> {
    return this.requestJson('/api/models/refresh', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  addDirectory(
    input: CreateDirectoryRequest,
    signal?: AbortSignal,
  ): Promise<CreateDirectoryResponse> {
    return this.requestJson('/api/directories', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    });
  }

  patchDirectory(id: string, input: PatchDirectoryRequest): Promise<PatchDirectoryResponse> {
    return this.requestJson(`/api/directories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  removeDirectory(id: string): Promise<void> {
    return this.requestVoid(`/api/directories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  createWorkspace(
    input: CreateWorkspaceRequest,
    signal?: AbortSignal,
  ): Promise<CreateWorkspaceResponse> {
    return this.requestJson('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    });
  }

  cancelWorkspaceSetup(
    id: string,
    input: CancelWorkspaceSetupRequest = {},
  ): Promise<CancelWorkspaceSetupResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}/cancel-setup`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  patchWorkspace(id: string, input: PatchWorkspaceRequest): Promise<PatchWorkspaceResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  activateWorkspace(
    id: string,
    input: ActivateWorkspaceRequest = {},
  ): Promise<ActivateWorkspaceResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}/activate`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  archiveWorkspace(
    id: string,
    input: ArchiveWorkspaceRequest = {},
  ): Promise<ArchiveWorkspaceResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}/archive`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  unarchiveWorkspace(
    id: string,
    input: UnarchiveWorkspaceRequest = {},
  ): Promise<UnarchiveWorkspaceResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}/unarchive`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  getWorkspaceDiffStat(id: string): Promise<WorkspaceDiffStatResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(id)}/diff-stat`);
  }

  listTurns(
    sessionId: string,
    beforeSeq?: number,
    limit = 20,
    options?: { readonly mode?: ListTurnsMode; readonly signal?: AbortSignal },
  ): Promise<ListTurnsResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (beforeSeq !== undefined) params.set('beforeSeq', String(beforeSeq));
    if (options?.mode) params.set('mode', options.mode);
    return this.requestJson(
      `/api/sessions/${encodeURIComponent(sessionId)}/turns?${params.toString()}`,
      { signal: options?.signal },
    );
  }

  getTurnItems(turnId: string, signal?: AbortSignal): Promise<GetTurnItemsResponse> {
    return this.requestJson(`/api/turns/${encodeURIComponent(turnId)}/items`, { signal });
  }

  createPrimarySession(
    workspaceId: string,
    input: CreatePrimarySessionRequest,
  ): Promise<SendTurnResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  patchSession(sessionId: string, input: PatchSessionRequest): Promise<PatchSessionResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  closeSession(
    sessionId: string,
    input: CloseSessionRequest = { scope: 'single' },
  ): Promise<CloseSessionResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/close`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  reopenSession(sessionId: string): Promise<ReopenSessionResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/reopen`, {
      method: 'POST',
    });
  }

  updateSessionModel(
    sessionId: string,
    input: PatchSessionModelRequest,
  ): Promise<PatchSessionModelResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/model`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  sendTurn(
    sessionId: string,
    input: SendTurnRequest,
    signal?: AbortSignal,
  ): Promise<SendTurnResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/turns`, {
      method: 'POST',
      body: JSON.stringify(input),
      signal,
    });
  }

  interruptTurn(sessionId: string): Promise<InterruptTurnResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/interrupt`, {
      method: 'POST',
    });
  }

  resolveUserInput(
    sessionId: string,
    input: ResolveUserInputRequest,
  ): Promise<ResolveUserInputResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/user-input`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  enqueueMessage(sessionId: string, input: EnqueueMessageRequest): Promise<SessionQueueResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/queue`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  replaceQueue(sessionId: string, input: ReplaceQueueRequest): Promise<SessionQueueResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/queue`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  }

  resumeQueue(sessionId: string): Promise<SessionQueueResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/queue/resume`, {
      method: 'POST',
    });
  }

  directSendQueuedMessage(
    sessionId: string,
    input: DirectSendQueuedMessageRequest,
  ): Promise<SendTurnResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/queue/direct-send`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  uploadAttachments(
    workspaceId: string,
    files: readonly File[],
    signalOrOpts?: AbortSignal | UploadAttachmentsOptions,
  ): Promise<UploadAttachmentsResponse> {
    const opts: UploadAttachmentsOptions =
      signalOrOpts instanceof AbortSignal ? { signal: signalOrOpts } : (signalOrOpts ?? {});
    return uploadWorkspaceAttachments({
      baseUrl: this.connection.baseUrl,
      token: this.connection.token,
      workspaceId,
      files,
      signal: opts.signal,
      onProgress: opts.onProgress,
    });
  }

  listArtifacts(workspaceId: string): Promise<ListArtifactsResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/artifacts`);
  }

  patchArtifactsCanvasLayout(
    workspaceId: string,
    input: PatchArtifactsCanvasLayoutRequest,
  ): Promise<PatchArtifactsCanvasLayoutResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/artifacts/layout`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  resolveWorkspaceMedia(
    workspaceId: string,
    input: ResolveWorkspaceMediaRequest,
  ): Promise<ResolveWorkspaceMediaResponse> {
    return this.requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/artifacts/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  }

  resolveLocalPath(
    workspaceId: string,
    input: ResolveLocalPathRequest,
  ): Promise<ResolveLocalPathResponse> {
    return this.requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/local-path/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  }

  getArtifactContent(artifactId: string, versionId?: string): Promise<ArtifactContentResponse> {
    const encodedId = encodeURIComponent(artifactId);
    const urlPath = versionId
      ? `/api/artifacts/${encodedId}/versions/${encodeURIComponent(versionId)}/content`
      : `/api/artifacts/${encodedId}/content`;
    return this.requestJson(urlPath);
  }

  listAnnotations(sessionId: string): Promise<ListAnnotationsResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/annotations`);
  }

  createAnnotation(
    sessionId: string,
    input: CreateAnnotationRequest,
  ): Promise<CreateAnnotationResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/annotations`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  patchAnnotation(
    annotationId: string,
    input: PatchAnnotationRequest,
  ): Promise<PatchAnnotationResponse> {
    return this.requestJson(`/api/annotations/${encodeURIComponent(annotationId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  deleteAnnotation(annotationId: string): Promise<void> {
    return this.requestVoid(`/api/annotations/${encodeURIComponent(annotationId)}`, {
      method: 'DELETE',
    });
  }

  clearPendingAnnotations(sessionId: string): Promise<ClearPendingAnnotationsResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/annotations/pending`, {
      method: 'DELETE',
    });
  }

  createSideSession(
    workspaceId: string,
    input: CreateSideSessionRequest,
  ): Promise<SendTurnResponse> {
    return this.requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/side-sessions`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  resumeSession(sessionId: string, input: ResumeSessionRequest = {}): Promise<SendTurnResponse> {
    return this.requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  private buildUrl(urlPath: string): string {
    return `${this.connection.baseUrl.replace(/\/+$/, '')}${urlPath}`;
  }

  private authHeaders(extra?: HeadersInit): Headers {
    const headers = new Headers(extra);
    if (this.connection.token) {
      headers.set('Authorization', `Bearer ${this.connection.token}`);
    }
    return headers;
  }

  async requestJson<T>(urlPath: string, init: RequestOptions = {}): Promise<T> {
    const headers = this.authHeaders(init.headers);
    if (init.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    const method = (init.method ?? 'GET').toUpperCase();
    const timeoutMs = init.timeoutMs ?? (method === 'GET' ? DEFAULT_READ_TIMEOUT_MS : undefined);
    const res = await fetchWithTimeout(this.buildUrl(urlPath), {
      ...init,
      timeoutMs,
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw await parseApiErrorResponse(res);
    }
    return (await res.json()) as T;
  }

  async requestVoid(urlPath: string, init: RequestOptions = {}): Promise<void> {
    const headers = this.authHeaders(init.headers);
    if (init.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const method = (init.method ?? 'GET').toUpperCase();
    const timeoutMs = init.timeoutMs ?? (method === 'GET' ? DEFAULT_READ_TIMEOUT_MS : undefined);
    const res = await fetchWithTimeout(this.buildUrl(urlPath), {
      ...init,
      timeoutMs,
      credentials: 'same-origin',
      headers,
    });
    if (!res.ok) {
      throw await parseApiErrorResponse(res);
    }
  }
}

export const daemonClient = new DaemonClient();
