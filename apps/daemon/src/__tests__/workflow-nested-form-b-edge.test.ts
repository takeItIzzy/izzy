import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, WorkflowRun } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

const TEST_TOKEN = 'tok-wf-form-b-edge';

function authReq(urlPath: string, init: RequestInit = {}): Request {
  return new Request(`http://127.0.0.1${urlPath}`, {
    ...init,
    headers: {
      authorization: `Bearer ${TEST_TOKEN}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
}

function makeManualAdapter(): ProviderAdapter {
  const model: ModelDescriptor = {
    id: 'claude-sonnet-4-6',
    provider: 'antigravity',
    label: 'Claude Sonnet 4.6',
    familyLabel: 'Antigravity',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };
  return {
    id: 'antigravity',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => ({
      provider: 'antigravity',
      providerSessionId: `prov_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn() {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'assistant_delta', itemId: 'm', delta: 'ok' });
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

function agentNode(id: string, title = id, mode: 'manual' | 'auto' = 'manual') {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode,
    reentry: 'reuse' as const,
    provider: 'antigravity' as const,
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high' as const,
    sop: `SOP for ${title}`,
  };
}

describe('Form B edge cases: resumeTree reconciliation payload, HTTP ref protection, and depth-aware patchRunGraph', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });

  async function boot(): Promise<DaemonContainer> {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-formb-edge-'));
    const config = loadDaemonConfig({
      izzyHome: tmpRoot,
      dbPath: path.join(tmpRoot, 'izzy.sqlite'),
      token: TEST_TOKEN,
    });
    const container = createDaemonContainer(config, { adapters: { antigravity: makeManualAdapter() } });
    await container.mcpBridge.start();
    cleanups.push(async () => {
      await container.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });
    return container;
  }

  it('preserves child summary and artifactIds when resumeTree reconciles a completed Form B child', async () => {
    const container = await boot();
    const childTpl = container.workflowTemplateService.createTemplate({
      name: 'Child Summary Flow',
      description: '',
      graph: { nodes: [agentNode('c1', 'Build')], edges: [] },
    });
    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent Reconcile Flow',
      description: '',
      graph: {
        nodes: [
          { id: 'n_sub', kind: 'subworkflow', title: 'Sub', reentry: 'reuse', subTemplateId: childTpl.id },
          agentNode('n_next', 'Ship'),
        ],
        edges: [
          { id: 'e_next', from: 'n_sub', to: 'n_next', label: 'next', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const created = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'reconcile summary',
      mode: 'start',
      attachmentIds: [],
    });
    const childId = created.run.nodeStates.n_sub!.childRunIds![0]!;
    const childRun = container.workflowRunRepo.findById(childId)!;
    const c1Sid = childRun.nodeStates.c1!.sessionIds[0]!;
    await container.orchestrator.waitForIdle(c1Sid);
    await new Promise((r) => setTimeout(r, 25));
    const parentRun = container.workflowRunRepo.findById(created.run.id)!;

    // Persist an artifact and simulate crash right after child completed before parent settled
    const now = Date.now();
    const art = container.artifactRepo.upsert({
      id: 'art_child_summary',
      workspaceId: created.workspace.id,
      sessionId: c1Sid,
      kind: 'markdown',
      title: 'Summary Doc',
      sourcePath: path.join(created.workspace.sourcePath, 'summary.md'),
      snapshotPath: path.join(created.workspace.sourcePath, 'summary.md'),
      mimeType: 'text/markdown',
      sizeBytes: 12,
      rawUrl: '/api/artifacts/art_child_summary/raw',
      contentUrl: '/api/artifacts/art_child_summary/content',
      createdAt: now,
      updatedAt: now,
    });
    container.workflowRunRepo.update({
      ...childRun,
      status: 'completed',
      currentNodeId: null,
      nodeStates: {
        ...childRun.nodeStates,
        c1: {
          ...childRun.nodeStates.c1!,
          status: 'done',
          summary: 'Child final summary',
          artifactIds: [art.id],
        },
      },
    });
    container.workflowRunRepo.update({ ...parentRun, status: 'paused' });

    await container.workflowRunService.resumeRunTree(parentRun.id);
    const after = container.workflowRunRepo.findById(parentRun.id)!;
    expect(after.currentNodeId).toBe('n_next');
    expect(after.nodeStates.n_sub?.summary).toContain('Child final summary');
    expect(after.nodeStates.n_sub?.artifactIds).toContain(art.id);
    const nextSid = after.nodeStates.n_next?.sessionIds[0];
    if (nextSid) {
      await new Promise((r) => setTimeout(r, 25));
      await container.orchestrator.waitForIdle(nextSid);
    }
  });

  it('returns 409 details.referencedBy on template delete/exit removal, affectedRuns on cascade pause, and rejects depth=1 patchRunGraph exceeding max depth', async () => {
    const container = await boot();
    const leafTpl = container.workflowTemplateService.createTemplate({
      name: 'Leaf',
      description: '',
      graph: { nodes: [agentNode('l1', 'Leaf')], edges: [] },
    });
    const childTpl = container.workflowTemplateService.createTemplate({
      name: 'Child With Exit',
      description: '',
      graph: {
        nodes: [agentNode('c1', 'Step')],
        exits: [{ id: 'exit_ok', label: '通过' }],
        edges: [{ id: 'e_ok', from: 'c1', to: null, targetExitId: 'exit_ok', label: '通过', maxTraversals: null, onLimitReached: 'pause' }],
      },
    });
    const twoLevelTpl = container.workflowTemplateService.createTemplate({
      name: 'Two Level',
      description: '',
      graph: {
        nodes: [{ id: 'm_sub', kind: 'subworkflow', title: 'Leaf Sub', reentry: 'reuse', subTemplateId: leafTpl.id }],
        edges: [],
      },
    });
    const rootTpl = container.workflowTemplateService.createTemplate({
      name: 'Root Caller',
      description: '',
      graph: {
        nodes: [
          { id: 'r_sub', kind: 'subworkflow', title: 'Child Sub', reentry: 'reuse', subTemplateId: childTpl.id },
          agentNode('r_done', 'Done'),
        ],
        edges: [{ id: 'e_r', from: 'r_sub', sourceExitId: 'exit_ok', to: 'r_done', label: 'done', maxTraversals: null, onLimitReached: 'pause' }],
      },
    });

    // DELETE template returns 409 with details.referencedBy
    const delRes = await container.app.request(
      authReq(`/api/workflows/${childTpl.id}`, { method: 'DELETE' }),
    );
    expect(delRes.status).toBe(409);
    const delBody = (await delRes.json()) as {
      error: { code: string; details?: { referencedBy?: Array<{ id: string; name: string }> } };
    };
    expect(delBody.error.details?.referencedBy).toEqual([{ id: rootTpl.id, name: 'Root Caller' }]);

    // PATCH template removing referenced exit returns 409 with details.referencedBy
    const patchTplRes = await container.app.request(
      authReq(`/api/workflows/${childTpl.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ graph: { nodes: [agentNode('c1', 'Step')], exits: [], edges: [] } }),
      }),
    );
    expect(patchTplRes.status).toBe(409);
    const patchTplBody = (await patchTplRes.json()) as {
      error: { details?: { referencedBy?: Array<{ id: string; name: string }> } };
    };
    expect(patchTplBody.error.details?.referencedBy).toEqual([{ id: rootTpl.id, name: 'Root Caller' }]);

    // Start run & call HTTP POST /workflow-runs/:id/pause -> returns affectedRuns
    const created = await container.workflowRunService.createRun({
      templateId: rootTpl.id,
      goal: 'http cascade test',
      mode: 'start',
      attachmentIds: [],
    });
    const childId = created.run.nodeStates.r_sub!.childRunIds![0]!;
    const c1Sid = container.workflowRunRepo.findById(childId)!.nodeStates.c1!.sessionIds[0]!;
    await new Promise((r) => setTimeout(r, 25));
    await container.orchestrator.waitForIdle(c1Sid);
    const pauseRes = await container.app.request(
      authReq(`/api/workflow-runs/${created.run.id}/pause`, { method: 'POST' }),
    );
    expect(pauseRes.status).toBe(200);
    const pauseBody = (await pauseRes.json()) as { run: WorkflowRun; affectedRuns: WorkflowRun[] };
    expect(pauseBody.affectedRuns.map((r) => r.id).sort()).toEqual([created.run.id, childId].sort());

    // patchRunGraph on depth=1 child adding a 2-level subworkflow (total depth = 4 > 3) MUST fail 400
    const childRun = container.workflowRunRepo.findById(childId)!;
    expect(() =>
      container.workflowRunService.patchRunGraph(childRun.id, {
        nodes: [
          ...childRun.graph.nodes,
          { id: 'c_deep', kind: 'subworkflow', title: 'Too Deep', reentry: 'reuse', subTemplateId: twoLevelTpl.id },
        ],
        exits: childRun.graph.exits,
        edges: childRun.graph.edges,
      }),
    ).toThrow(/cannot exceed 3/i);
  });

  it('hands off terminal node n2 summary and artifact on 2-node no-exit child resumeTree reconciliation', async () => {
    const container = await boot();
    const childTpl = container.workflowTemplateService.createTemplate({
      name: 'Two Node No Exit',
      description: '',
      graph: {
        nodes: [agentNode('n1', 'Step 1'), agentNode('n2', 'Step 2')],
        edges: [{ id: 'e12', from: 'n1', to: 'n2', label: 'next', maxTraversals: null, onLimitReached: 'pause' }],
      },
    });
    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent Two Node Reconcile',
      description: '',
      graph: {
        nodes: [
          { id: 'n_sub', kind: 'subworkflow', title: 'Sub', reentry: 'reuse', subTemplateId: childTpl.id },
          agentNode('n_ship', 'Ship'),
        ],
        edges: [{ id: 'e_ship', from: 'n_sub', to: 'n_ship', label: 'go', maxTraversals: null, onLimitReached: 'pause' }],
      },
    });
    const created = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'two node settle',
      mode: 'start',
      attachmentIds: [],
    });
    const childId = created.run.nodeStates.n_sub!.childRunIds![0]!;
    const childRun = container.workflowRunRepo.findById(childId)!;
    const n1Sid = childRun.nodeStates.n1!.sessionIds[0]!;
    await new Promise((r) => setTimeout(r, 25));
    await container.orchestrator.waitForIdle(n1Sid);

    const now = Date.now();
    const makeArt = (id: string, title: string, file: string) =>
      container.artifactRepo.upsert({
        id,
        workspaceId: created.workspace.id,
        sessionId: n1Sid,
        kind: 'markdown',
        title,
        sourcePath: path.join(created.workspace.sourcePath, file),
        snapshotPath: path.join(created.workspace.sourcePath, file),
        mimeType: 'text/markdown',
        sizeBytes: 10,
        rawUrl: `/api/artifacts/${id}/raw`,
        contentUrl: `/api/artifacts/${id}/content`,
        createdAt: now,
        updatedAt: now,
      });
    const artN1 = makeArt('art_n1', 'N1 Draft', 'n1.md');
    const artN2 = makeArt('art_n2', 'N2 Final', 'n2.md');

    container.workflowRunRepo.update({
      ...childRun,
      status: 'completed',
      currentNodeId: null,
      lastTraversedEdgeId: 'e12',
      nodeStates: {
        n1: { ...childRun.nodeStates.n1!, status: 'done', summary: 'N1 interim', artifactIds: [artN1.id] },
        n2: { status: 'done', round: 1, summary: 'N2 final', artifactIds: [artN2.id], sessionIds: [n1Sid] },
      },
    });
    container.workflowRunRepo.update({ ...container.workflowRunRepo.findById(created.run.id)!, status: 'paused' });

    await container.workflowRunService.resumeRunTree(created.run.id);
    const after = container.workflowRunRepo.findById(created.run.id)!;
    expect(after.currentNodeId).toBe('n_ship');
    expect(after.nodeStates.n_sub?.summary).toBe('N2 final');
    expect(after.nodeStates.n_sub?.artifactIds).toEqual([artN2.id]);
    const shipSid = after.nodeStates.n_ship?.sessionIds[0];
    if (shipSid) {
      await new Promise((r) => setTimeout(r, 25));
      await container.orchestrator.waitForIdle(shipSid);
    }
  });
});
