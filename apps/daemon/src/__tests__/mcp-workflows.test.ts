import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, StartWorkflowRunResponse, WorkflowTemplate } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, OpenProviderSessionInput, ProviderAdapter } from '../providers/types';

const TEST_TOKEN = 'tok-mcp-wf';

async function callMcpRpc(endpointUrl: string, token: string, method: string, params: unknown) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await res.json()) as {
    result?: {
      tools?: Array<{ name: string }>;
      isError?: boolean;
      content?: Array<{ text: string }>;
      structuredContent?: Record<string, unknown>;
    };
  };
}

function createFakeAdapter(onTurn?: (open: OpenProviderSessionInput, text: string) => Promise<void>) {
  const openInputs: OpenProviderSessionInput[] = [];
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
      const open = openInputs.findLast((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (onTurn) await onTurn(open, input.text);
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: 'Draft ready.' });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter, openInputs };
}

describe('Progressive-disclosure workflow MCP tools & ad-hoc draft lifecycle', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-wf-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return container;
  }

  it('scopes tools by session role, exposes live model catalog in schema target, and returns self-healing validation hints', async () => {
    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);
    await container.modelCatalogService.refreshAll();

    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const endpoint = container.mcpBridge.endpointUrl!;
    const sideConn = container.mcpBridge.issueSessionConnection('ses_side_1', workspace.id, 'side', primary.id)!;
    const primaryConn = container.mcpBridge.issueSessionConnection(primary.id, workspace.id, 'primary')!;
    const nodeConn = container.mcpBridge.issueSessionConnection('ses_node_1', workspace.id, 'workflow_node')!;

    const sideNames = (await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/list', {})).result?.tools?.map((t) => t.name) ?? [];
    expect(sideNames).toContain('workflow_inspect');
    expect(sideNames).not.toContain('workflow_manage');
    expect(sideNames).not.toContain('complete_workflow_node');

    const primaryNames = (await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/list', {})).result?.tools?.map((t) => t.name) ?? [];
    expect(primaryNames).toContain('workflow_inspect');
    expect(primaryNames).toContain('workflow_manage');
    expect(primaryNames).not.toContain('complete_workflow_node');

    const nodeNames = (await callMcpRpc(endpoint, nodeConn.bearerToken, 'tools/list', {})).result?.tools?.map((t) => t.name) ?? [];
    expect(nodeNames).toContain('workflow_inspect');
    expect(nodeNames).toContain('workflow_manage');
    expect(nodeNames).toContain('complete_workflow_node');

    // Runtime denial for side calling workflow_manage
    const sideDenied = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'workflow_manage',
      arguments: { action: 'create_run', payload: {} },
    });
    expect(sideDenied.result?.isError).toBe(true);

    // target="schema" returns live model catalog + exampleGraph
    const schemaRes = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'workflow_inspect',
      arguments: { target: 'schema' },
    });
    expect(schemaRes.result?.isError).toBeUndefined();
    const schemaData = schemaRes.result?.structuredContent as {
      graphSchema: { nodes: string; exits: string; edges: string };
      constraints: string[];
      availableModels: Array<{ provider: string; modelId: string }>;
      exampleGraph: { nodes: unknown[]; edges: unknown[] };
    };
    expect(schemaData.graphSchema.nodes).toContain('subworkflow');
    expect(schemaData.graphSchema.exits).toContain('0..8');
    expect(schemaData.graphSchema.edges).toContain('sourceExitId');
    expect(schemaData.graphSchema.edges).toContain('targetExitId');
    expect(schemaData.constraints.some((c) => c.includes('MAX_WORKFLOW_NESTING_DEPTH'))).toBe(true);
    expect(schemaData.availableModels.some((m) => m.modelId === 'claude-sonnet-4-6')).toBe(true);
    expect(schemaData.exampleGraph.nodes.length).toBeGreaterThanOrEqual(2);

    // Invalid workflow_manage payload returns self-healing guidance
    const invalidRes = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'workflow_manage',
      arguments: { action: 'create_template', payload: { name: 'Bad', graph: { nodes: [], edges: [] } } },
    });
    expect(invalidRes.result?.isError).toBe(true);
    expect(invalidRes.result?.content?.[0]?.text).toContain('workflow_inspect(target="schema")');
  });

  it('creates conversational draft run with durable workflow_run_ref, starts with seed adoption, and promotes to template', async () => {
    let createdRunId = '';
    const fake = createFakeAdapter(async (open, text) => {
      if (text.includes('CREATE_DRAFT')) {
        const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'workflow_manage',
          arguments: {
            action: 'create_run',
            payload: {
              name: 'Ad-hoc Feature Flow',
              goal: 'Ship ad-hoc workflow',
              graph: {
                nodes: [
                  { id: 'n_plan', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Plan' },
                  { id: 'n_impl', title: 'Impl', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Impl' },
                ],
                edges: [{ id: 'e_go', from: 'n_plan', to: 'n_impl', label: 'Start Impl', maxTraversals: null, onLimitReached: 'pause' }],
              },
            },
          },
        });
        expect(res.result?.isError).toBeUndefined();
        createdRunId = (res.result?.structuredContent?.run as { id: string }).id;
      }
    });
    const container = await setup(fake.adapter);

    const { session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    await container.orchestrator.sendTurn(primary.id, { text: 'CREATE_DRAFT', attachmentIds: [] });
    await container.orchestrator.waitForIdle(primary.id);

    expect(createdRunId).toMatch(/^wfr_/);
    const draftRun = container.workflowRunRepo.findById(createdRunId)!;
    expect(draftRun.status).toBe('draft');
    expect(draftRun.templateId).toBeNull();
    expect(draftRun.seedSessionId).toBe(primary.id);
    expect(draftRun.nodeStates.n_plan?.status).toBe('done');
    expect(container.workflowTemplateRepo.count()).toBe(0);

    // Durable workflow_run_ref TurnItem persisted on turn
    const turns = container.turnRepo.listBySessionCursor(primary.id, undefined, 5).turns;
    expect(turns[0]?.items.some((i) => i.type === 'workflow_run_ref' && i.runId === createdRunId)).toBe(true);

    // Start draft -> adopts seed session as Node 1 and starts Node 2
    const startRes = await container.app.request(`/api/workflow-runs/${createdRunId}/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as StartWorkflowRunResponse;
    expect(started.run.currentNodeId).toBe('n_impl');
    expect(started.run.edgeTraversals.e_go).toBe(1);
    const adoptedSeed = container.sessionRepo.findById(primary.id)!;
    expect(adoptedSeed.kind).toBe('workflow_node');
    expect(adoptedSeed.workflowNodeRunId).toBe(`${createdRunId}:n_plan`);

    // Promote clean graph to template via workflow_manage(action='save_as_template')
    const primaryConn = container.mcpBridge.issueSessionConnection(primary.id, primary.workspaceId, 'workflow_node')!;
    const promoteRes = await callMcpRpc(container.mcpBridge.endpointUrl!, primaryConn.bearerToken, 'tools/call', {
      name: 'workflow_manage',
      arguments: {
        action: 'save_as_template',
        payload: { runId: createdRunId, name: 'Saved Ad-hoc Template' },
      },
    });
    expect(promoteRes.result?.isError).toBeUndefined();
    const savedTpl = promoteRes.result?.structuredContent?.template as WorkflowTemplate;
    expect(savedTpl.name).toBe('Saved Ad-hoc Template');
    expect(container.workflowRunRepo.findById(createdRunId)?.templateId).toBe(savedTpl.id);
    expect(container.workflowTemplateRepo.count()).toBe(1);
  });

  it('returns compact workflow_inspect views by default, slim <1KB handoff receipts, paused_limit guidance, and readable summary limit errors', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-wf-view-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const reportPath = path.join(outDir, 'compact-report.md');
    await fs.writeFile(reportPath, '# Compact Report\n', 'utf8');

    const longSop = 'DETAILED_SOP_CONTENT '.repeat(250);
    const receipts: Array<Record<string, unknown>> = [];
    let tooBigError = '';
    const fake = createFakeAdapter(async (open, text) => {
      const nodeId = open.systemPromptAppend?.match(/node_id:\s*(\S+)/)?.[1];
      if (nodeId === 'n_a') {
        if (text.includes('Goal')) {
          const tooLong = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
            name: 'complete_workflow_node',
            arguments: { edgeId: 'e_ab', summary: 'S'.repeat(6200) },
          });
          expect(tooLong.result?.isError).toBe(true);
          tooBigError = tooLong.result?.content?.[0]?.text ?? '';

          const ok = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
            name: 'complete_workflow_node',
            arguments: { edgeId: 'e_ab', summary: 'S'.repeat(5000), artifactPaths: [reportPath] },
          });
          expect(ok.result?.isError).toBeUndefined();
          receipts.push(ok.result!.structuredContent!);
        } else {
          // Second visit hits maxTraversals=1 -> paused_limit
          const paused = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
            name: 'complete_workflow_node',
            arguments: { edgeId: 'e_ab', summary: 'Hit limit' },
          });
          expect(paused.result?.isError).toBeUndefined();
          receipts.push(paused.result!.structuredContent!);
        }
      } else if (nodeId === 'n_b') {
        const back = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { edgeId: 'e_ba', summary: 'Send back' },
        });
        expect(back.result?.isError).toBeUndefined();
      }
    });

    const container = await setup(fake.adapter);
    const startRes = await container.app.request('/api/workflow-runs', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Compact View Flow',
        goal: 'Goal',
        mode: 'start',
        graph: {
          nodes: [
            { id: 'n_a', title: 'Node A', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: longSop },
            { id: 'n_b', title: 'Node B', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: longSop },
          ],
          edges: [
            { id: 'e_ab', from: 'n_a', to: 'n_b', label: 'A to B', maxTraversals: 1, onLimitReached: 'pause' },
            { id: 'e_ba', from: 'n_b', to: 'n_a', label: 'B to A', maxTraversals: null, onLimitReached: 'pause' },
          ],
        },
      }),
    });
    expect(startRes.status).toBe(201);
    const { run: created } = (await startRes.json()) as { run: { id: string; workspaceId: string } };

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (container.workflowRunRepo.findById(created.id)?.status === 'paused_limit' && receipts.length >= 2) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(container.workflowRunRepo.findById(created.id)?.status).toBe('paused_limit');

    // Summary error reports actual char count and 6000 max
    expect(tooBigError).toContain('6200');
    expect(tooBigError).toContain('6000');

    // Traversed receipt is compact (< 1KB) and includes artifact path + edgeUsage + hint
    const traversedJson = JSON.stringify(receipts[0]);
    expect(traversedJson.length).toBeLessThan(1024);
    expect(receipts[0]).toMatchObject({
      outcome: 'traversed',
      fromNodeId: 'n_a',
      edgeId: 'e_ab',
      edgeUsage: { used: 1, max: 1 },
      nextNodeId: 'n_b',
      nextNodeTitle: 'Node B',
    });
    expect((receipts[0]!.registeredArtifacts as Array<{ path: string }>)[0]?.path).toContain('compact-report.md');
    expect(String(receipts[0]!.nextActionHint)).toContain('Handoff dispatched');
    expect(traversedJson).not.toContain('DETAILED_SOP_CONTENT');

    // paused_limit receipt warns not to bypass via send_to_session and directs to UI controls
    const pausedJson = JSON.stringify(receipts[1]);
    expect(pausedJson.length).toBeLessThan(1024);
    expect(receipts[1]!.outcome).toBe('paused_limit');
    expect(String(receipts[1]!.nextActionHint)).toContain('workflow UI');
    expect(String(receipts[1]!.nextActionHint)).toContain('send_to_session');

    const conn = container.mcpBridge.issueSessionConnection('ses_inspector', created.workspaceId, 'side')!;

    // workflow_inspect(target="run") defaults to compact view (no sop, hydrated latestArtifacts & recentTransitions)
    const compactRunRes = await callMcpRpc(container.mcpBridge.endpointUrl!, conn.bearerToken, 'tools/call', {
      name: 'workflow_inspect',
      arguments: { target: 'run', id: created.id },
    });
    expect(compactRunRes.result?.isError).toBeUndefined();
    const compactRun = compactRunRes.result!.structuredContent!.run as Record<string, unknown>;
    expect(JSON.stringify(compactRun)).not.toContain('DETAILED_SOP_CONTENT');
    expect((compactRun.recentTransitions as unknown[]).length).toBe(2);
    const nodeA = (compactRun.nodes as Array<Record<string, unknown>>).find((n) => n.id === 'n_a')!;
    expect((nodeA.latestArtifacts as Array<{ path: string }>)[0]?.path).toContain('compact-report.md');

    // view="full" returns raw WorkflowRun with sop
    const fullRunRes = await callMcpRpc(container.mcpBridge.endpointUrl!, conn.bearerToken, 'tools/call', {
      name: 'workflow_inspect',
      arguments: { target: 'run', id: created.id, view: 'full' },
    });
    expect(JSON.stringify(fullRunRes.result!.structuredContent!.run)).toContain('DETAILED_SOP_CONTENT');

    // workflow_inspect(target="runs") defaults to compact list without graph/nodeStates
    const compactListRes = await callMcpRpc(container.mcpBridge.endpointUrl!, conn.bearerToken, 'tools/call', {
      name: 'workflow_inspect',
      arguments: { target: 'runs', workspaceId: created.workspaceId },
    });
    const listItem = (compactListRes.result!.structuredContent!.runs as Array<Record<string, unknown>>)[0]!;
    expect(listItem.graph).toBeUndefined();
    expect(listItem.nodeStates).toBeUndefined();
    expect(listItem.id).toBe(created.id);
  });

  it('returns completed receipt hint on terminal node handoff', async () => {
    let completedReceipt: Record<string, unknown> | undefined;
    const fake = createFakeAdapter(async (open) => {
      const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
        name: 'complete_workflow_node',
        arguments: { summary: 'All done' },
      });
      expect(res.result?.isError).toBeUndefined();
      completedReceipt = res.result!.structuredContent!;
    });
    const container = await setup(fake.adapter);
    const startRes = await container.app.request('/api/workflow-runs', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Single Node Flow',
        goal: 'Finish',
        mode: 'start',
        graph: {
          nodes: [
            { id: 'n_only', title: 'Only', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Do it' },
          ],
          edges: [],
        },
      }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: { id: string } };
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (container.workflowRunRepo.findById(run.id)?.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(completedReceipt).toMatchObject({
      outcome: 'completed',
      fromNodeId: 'n_only',
      nextNodeId: null,
      nextSessionId: null,
    });
    expect(String(completedReceipt!.nextActionHint)).toContain('completed');
    expect(JSON.stringify(completedReceipt).length).toBeLessThan(1024);
  });
});
