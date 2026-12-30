import type {
  ButlerMemoryResponse,
  ButlerStateResponse,
  CreateButlerMemoryRequest,
  ListButlerEntriesResponse,
  ListButlerMemoriesResponse,
  PatchButlerDispatchModelRequest,
  PatchButlerDispatchModelResponse,
  PatchButlerMemoryRequest,
  PatchButlerModelRequest,
  PatchButlerModelResponse,
  ResolveButlerConfirmationRequest,
  ResolveButlerConfirmationResponse,
  SendButlerMessageRequest,
  SendButlerMessageResponse,
} from '@izzy/shared';
import { daemonClient } from './daemonClient';

export const butlerApi = {
  getState(limit = 40): Promise<ButlerStateResponse> {
    return daemonClient.requestJson(`/api/butler/state?limit=${encodeURIComponent(String(limit))}`);
  },

  listEntries(beforeSeq?: number, limit = 40): Promise<ListButlerEntriesResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (beforeSeq !== undefined) params.set('beforeSeq', String(beforeSeq));
    return daemonClient.requestJson(`/api/butler/entries?${params.toString()}`);
  },

  sendMessage(input: SendButlerMessageRequest): Promise<SendButlerMessageResponse> {
    return daemonClient.requestJson('/api/butler/messages', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  interrupt(): Promise<{ ok: true }> {
    return daemonClient.requestJson('/api/butler/interrupt', { method: 'POST' });
  },

  updateModel(input: PatchButlerModelRequest): Promise<PatchButlerModelResponse> {
    return daemonClient.requestJson('/api/butler/model', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  updateDispatchModel(
    input: PatchButlerDispatchModelRequest,
  ): Promise<PatchButlerDispatchModelResponse> {
    return daemonClient.requestJson('/api/butler/dispatch-model', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  resolveConfirmation(
    confirmationId: string,
    input: ResolveButlerConfirmationRequest,
  ): Promise<ResolveButlerConfirmationResponse> {
    return daemonClient.requestJson(
      `/api/butler/confirmations/${encodeURIComponent(confirmationId)}/resolve`,
      { method: 'POST', body: JSON.stringify(input) },
    );
  },

  listMemories(): Promise<ListButlerMemoriesResponse> {
    return daemonClient.requestJson('/api/butler/memories');
  },

  createMemory(input: CreateButlerMemoryRequest): Promise<ButlerMemoryResponse> {
    return daemonClient.requestJson('/api/butler/memories', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateMemory(id: string, input: PatchButlerMemoryRequest): Promise<ButlerMemoryResponse> {
    return daemonClient.requestJson(`/api/butler/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteMemory(id: string): Promise<void> {
    return daemonClient.requestVoid(`/api/butler/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
