import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ServerWsEvent, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';

const TEST_TOKEN = 'tok-wf-tracer';

async function callMcpRpc(
  endpointUrl: string,
  token: string,
  method: string,
  params: unknown,
  id = 1,
): Promise<{ status: number; json: { result?: { tools?: Array<{ name: string }>; isError?: boolean; content?: Array<{ text: string }> } } }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return { status: res.status, json: (await res.json()) as { result?: { tools?: Array<{ name: string }>; isError?: boolean; content?: Array<{ text: string }> } } };
}

function createWorkflowFakeAdapter(getWorkspaceArtifactIds: () => Promise<string[]> = async () => []) {
  const openInputs: OpenProviderSessionInput[] = [];
  const turnTexts: Array<{ sessionId: string; text: string; systemPrompt?: string }> = [];

  const model: ModelDescriptor = {
    id: 'claude-sonnet-4-6',
    provider: 'antigravity',
    label: 'Claude Sonnet 4.6',
    familyLabel: 'Antigravity',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };

  const adapter: ProviderAdapter = {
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
    openSession: async (input) => {
      openInputs.push(input);
      return {
        provider: 'antigravity',
        providerSessionId: `prov_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input) {
      const open = openInputs.find((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
      turnTexts.push({
        sessionId: open.productSessionId,
        text: input.text,
        systemPrompt: open.systemPromptAppend,
      });
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (open.systemPromptAppend?.includes('node_id: n_impl')) {
          const artifactFile = path.join(open.cwd, 'spec-note.md');
          await fs.mkdir(open.cwd, { recursive: true });
          await fs.writeFile(artifactFile, '# Spec Note\nDone.\n', 'utf8');
          q.push({ type: 'artifact_candidate', filePath: artifactFile, title: 'spec-note.md', kind: 'markdown' });
          q.push({ type: 'assistant_delta', itemId: 'm1', delta: 'Implementation done.' });
          const artifactIds = await getWorkspaceArtifactIds();
          await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
            name: 'complete_workflow_node',
            arguments: { summary: '- Implemented feature\n- Added spec note', artifactIds },
          });
        } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
          q.push({ type: 'assistant_delta', itemId: 'm2', delta: 'Verified handoff.' });
          await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
            name: 'complete_workflow_node',
            arguments: { summary: '- Verification passed' },
          });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return { adapter, openInputs, turnTexts };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for workflow condition');
}

describe('Workflow tracer bullet (HTTP + Engine + complete_workflow_node MCP)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<{ container: DaemonContainer; events: ServerWsEvent[] }> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-tracer-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    const events: ServerWsEvent[] = [];
    const origPublish = container.eventBus.publish.bind(container.eventBus);
    const spy = vi.spyOn(container.eventBus, 'publish').mockImplementation((payload) => {
      const evt = origPublish(payload);
      events.push(evt);
      return evt;
    });
    cleanups.push(async () => spy.mockRestore());
    return { container, events };
  }

  function reqInit(method: string, body?: unknown): RequestInit {
    return {
      method,
      headers: {
        authorization: `Bearer ${TEST_TOKEN}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
  }

  it('executes a 2-node linear workflow end-to-end via complete_workflow_node and passes concise handoff + artifacts', async () => {
    let containerRef: DaemonContainer | null = null;
    const fake = createWorkflowFakeAdapter(async () => {
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        const ws = containerRef?.workspaceRepo.listAll()[0];
        const arts = ws ? containerRef!.artifactRepo.listByWorkspace(ws.id) : [];
        if (arts.length > 0) return arts.map((a) => a.id);
        await new Promise((r) => setTimeout(r, 15));
      }
      return [];
    });
    const { container, events } = await setup(fake.adapter);
    containerRef = container;

    // 1. Create template via HTTP
    const createTplRes = await container.app.request(
      '/api/workflows',
      reqInit('POST', {
        name: 'Linear Tracer Flow',
        description: 'Two auto nodes',
        graph: {
          nodes: [
            {
              id: 'n_impl',
              title: 'Implement',
              mode: 'auto',
              reentry: 'reuse',
              provider: 'antigravity',
              modelId: 'claude-sonnet-4-6',
              thinkingLevel: 'high',
              sop: 'Implement the requested feature.',
            },
            {
              id: 'n_verify',
              title: 'Verify',
              mode: 'auto',
              reentry: 'new',
              provider: 'antigravity',
              modelId: 'claude-sonnet-4-6',
              thinkingLevel: 'high',
              sop: 'Verify handoff output.',
            },
          ],
          edges: [
            {
              id: 'e_next',
              from: 'n_impl',
              to: 'n_verify',
              label: 'Ready for verify',
              maxTraversals: null,
              onLimitReached: 'pause',
            },
          ],
        },
      }),
    );
    expect(createTplRes.status).toBe(201);
    const { template } = (await createTplRes.json()) as { template: WorkflowTemplate };

    // 2. Start workflow run
    const startRes = await container.app.request(
      '/api/workflow-runs',
      reqInit('POST', {
        templateId: template.id,
        goal: 'Ship tracer bullet workflow',
        mode: 'start',
      }),
    );
    expect(startRes.status).toBe(201);
    const { run: initialRun } = (await startRes.json()) as { run: WorkflowRun };
    expect(initialRun.status).toBe('running');
    expect(initialRun.currentNodeId).toBe('n_impl');
    expect(initialRun.name).toBe('Linear Tracer Flow #1');

    // 3. Wait until terminal completed
    await waitFor(() => container.workflowRunRepo.findById(initialRun.id)?.status === 'completed');

    const finalRun = container.workflowRunRepo.findById(initialRun.id)!;
    expect(finalRun.currentNodeId).toBeNull();
    expect(finalRun.completedAt).toBeTruthy();
    expect(finalRun.edgeTraversals.e_next).toBe(1);
    expect(finalRun.nodeStates.n_impl?.status).toBe('done');
    expect(finalRun.nodeStates.n_impl?.artifactIds.length).toBeGreaterThanOrEqual(1);
    expect(finalRun.nodeStates.n_verify?.status).toBe('done');
    expect(finalRun.nodeStates.n_verify?.summary).toContain('Verification passed');

    // Separate sessions created for Node 1 and Node 2
    const s1 = finalRun.nodeStates.n_impl!.sessionIds[0]!;
    const s2 = finalRun.nodeStates.n_verify!.sessionIds[0]!;
    expect(s1).not.toBe(s2);

    // Node 1 received Layer-3 prompt with SOP + outgoing edge
    const node1Turn = fake.turnTexts.find((t) => t.sessionId === s1)!;
    expect(node1Turn.systemPrompt).toContain('Implement the requested feature.');
    expect(node1Turn.systemPrompt).toContain('edgeId="e_next"');
    expect(node1Turn.text).toBe('Ship tracer bullet workflow');

    // Node 2 received concise handoff summary + artifact reference (not full raw transcript)
    const node2Turn = fake.turnTexts.find((t) => t.sessionId === s2)!;
    expect(node2Turn.text).toContain('[Workflow Handoff]');
    expect(node2Turn.text).toContain('Implemented feature');
    expect(node2Turn.text).toContain('spec-note.md');

    // WS events broadcast run updates
    const runEvents = events.filter((e) => e.type === 'workflow_run_upserted');
    expect(runEvents.length).toBeGreaterThanOrEqual(3);

    // 4. Sole remaining template can be deleted cleanly (run history preserved with templateId: null)
    const delLast = await container.app.request(`/api/workflows/${template.id}`, reqInit('DELETE'));
    expect(delLast.status).toBe(204);
    expect(container.workflowTemplateService.listTemplates()).toEqual([]);
    expect(container.workflowRunRepo.findById(initialRun.id)?.templateId).toBeNull();
  });

  it('scopes complete_workflow_node strictly to workflow_node sessions', async () => {
    const fake = createWorkflowFakeAdapter();
    const { container } = await setup(fake.adapter);

    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const endpoint = container.mcpBridge.endpointUrl!;
    const primaryConn = container.mcpBridge.issueSessionConnection(primary.id, workspace.id, 'primary')!;
    const sideConn = container.mcpBridge.issueSessionConnection('ses_side_1', workspace.id, 'side', primary.id)!;

    const pList = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/list', {});
    const sList = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/list', {});
    expect(pList.json.result?.tools?.map((t) => t.name)).not.toContain('complete_workflow_node');
    expect(sList.json.result?.tools?.map((t) => t.name)).not.toContain('complete_workflow_node');

    const denied = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'complete_workflow_node',
      arguments: { summary: 'should fail' },
    });
    expect(denied.json.result?.isError).toBe(true);
    expect(denied.json.result?.content?.[0]?.text).toContain('workflow_node');
  });

  it('renames workflow runs via PATCH and closes all session tabs via scope=all', async () => {
    const fake = createWorkflowFakeAdapter();
    const { container, events } = await setup(fake.adapter);
    const { workspace, session: p1 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const now = Date.now();
    container.sessionRepo.insert({
      ...p1,
      id: 'ses_node_1',
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_1:n_plan',
      openedAt: now + 10,
      createdAt: now + 10,
      updatedAt: now + 10,
    });
    container.sessionRepo.insert({
      ...p1,
      id: 'ses_p2',
      openedAt: now + 20,
      createdAt: now + 20,
      updatedAt: now + 20,
    });

    const created = await container.app.request(
      '/api/workflow-runs',
      reqInit('POST', {
        workspaceId: workspace.id,
        name: 'Initial Flow',
        goal: 'rename',
        mode: 'draft',
        graph: {
          nodes: [
            { id: 'n1', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: '' },
          ],
          edges: [],
        },
      }),
    );
    const { run } = (await created.json()) as { run: WorkflowRun };
    events.length = 0;

    const renamed = await container.app.request(`/api/workflow-runs/${run.id}`, reqInit('PATCH', { name: '  Release Flow  ' }));
    expect(renamed.status).toBe(200);
    expect(((await renamed.json()) as { run: WorkflowRun }).run.name).toBe('Release Flow');
    expect(events.some((e) => e.type === 'workflow_run_upserted' && e.run.name === 'Release Flow')).toBe(true);
    expect((await container.app.request(`/api/workflow-runs/${run.id}`, reqInit('PATCH', { name: '   ' }))).status).toBe(400);
    expect((await container.app.request('/api/workflow-runs/wfr_missing', reqInit('PATCH', { name: 'Ghost' }))).status).toBe(404);

    const closed = await container.app.request(`/api/sessions/${p1.id}/close`, reqInit('POST', { scope: 'all' }));
    expect(closed.status).toBe(200);
    const closedData = (await closed.json()) as { workspace: { activeSessionId: string | null }; closedSessions: Array<{ id: string }> };
    expect(closedData.workspace.activeSessionId).toBeNull();
    expect(closedData.closedSessions.map((s) => s.id).sort()).toEqual([p1.id, 'ses_node_1', 'ses_p2'].sort());
    expect(container.sessionRepo.listOpenTabSessionsByWorkspace(workspace.id)).toHaveLength(0);

    container.workspaceRepo.updateWorktreeMeta(workspace.id, { status: 'archived', archivedAt: Date.now() });
    expect((await container.app.request(`/api/workflow-runs/${run.id}`, reqInit('PATCH', { name: 'Blocked' }))).status).toBe(409);
  });
});
