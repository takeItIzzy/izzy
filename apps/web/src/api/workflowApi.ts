import type {
  AdoptWorkflowSessionRequest,
  AdoptWorkflowSessionResponse,
  AdvanceWorkflowRunRequest,
  CreateWorkflowRunRequest,
  CreateWorkflowRunResponse,
  CreateWorkflowTemplateRequest,
  ListWorkflowRunsResponse,
  ListWorkflowTemplatesResponse,
  PatchWorkflowRunGraphRequest,
  PatchWorkflowRunRequest,
  PatchWorkflowRunTabRequest,
  PatchWorkflowTemplateRequest,
  ResolveWorkflowLimitRequest,
  SaveWorkflowRunAsTemplateRequest,
  SaveWorkflowRunAsTemplateResponse,
  StartWorkflowRunResponse,
  WorkflowRunResponse,
  WorkflowTemplateResponse,
} from '@izzy/shared';
import { daemonClient } from './daemonClient';

export const workflowApi = {
  listTemplates(): Promise<ListWorkflowTemplatesResponse> {
    return daemonClient.requestJson('/api/workflows');
  },

  createTemplate(input: CreateWorkflowTemplateRequest): Promise<WorkflowTemplateResponse> {
    return daemonClient.requestJson('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  patchTemplate(
    templateId: string,
    input: PatchWorkflowTemplateRequest,
  ): Promise<WorkflowTemplateResponse> {
    return daemonClient.requestJson(`/api/workflows/${encodeURIComponent(templateId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  duplicateTemplate(templateId: string): Promise<WorkflowTemplateResponse> {
    return daemonClient.requestJson(`/api/workflows/${encodeURIComponent(templateId)}/duplicate`, {
      method: 'POST',
    });
  },

  deleteTemplate(templateId: string): Promise<void> {
    return daemonClient.requestVoid(`/api/workflows/${encodeURIComponent(templateId)}`, {
      method: 'DELETE',
    });
  },

  listRuns(workspaceId?: string): Promise<ListWorkflowRunsResponse> {
    const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : '';
    return daemonClient.requestJson(`/api/workflow-runs${qs}`);
  },

  createRun(input: CreateWorkflowRunRequest): Promise<CreateWorkflowRunResponse> {
    return daemonClient.requestJson('/api/workflow-runs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  adoptSession(input: AdoptWorkflowSessionRequest): Promise<AdoptWorkflowSessionResponse> {
    return daemonClient.requestJson('/api/workflow-runs/adopt', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  startRun(runId: string): Promise<StartWorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/start`, {
      method: 'POST',
    });
  },

  patchRunGraph(runId: string, input: PatchWorkflowRunGraphRequest): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/graph`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  pauseRun(runId: string): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/pause`, {
      method: 'POST',
    });
  },

  resumeRun(runId: string): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/resume`, {
      method: 'POST',
    });
  },

  terminateRun(runId: string): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/terminate`, {
      method: 'POST',
    });
  },

  advanceRun(runId: string, input: AdvanceWorkflowRunRequest): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/advance`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  resolveLimit(runId: string, input: ResolveWorkflowLimitRequest): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(
      `/api/workflow-runs/${encodeURIComponent(runId)}/resolve-limit`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  saveRunAsTemplate(
    runId: string,
    input: SaveWorkflowRunAsTemplateRequest = {},
  ): Promise<SaveWorkflowRunAsTemplateResponse> {
    return daemonClient.requestJson(
      `/api/workflow-runs/${encodeURIComponent(runId)}/save-template`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  patchRun(runId: string, input: PatchWorkflowRunRequest): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  patchRunTab(runId: string, input: PatchWorkflowRunTabRequest): Promise<WorkflowRunResponse> {
    return daemonClient.requestJson(`/api/workflow-runs/${encodeURIComponent(runId)}/tab`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },
};
