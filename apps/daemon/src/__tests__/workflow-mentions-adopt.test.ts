import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AdoptWorkflowSessionResponse,
  CreateWorkflowRunResponse,
  ModelDescriptor,
  WorkflowRun,
  WorkflowTemplate,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, OpenProviderSessionInput, ProviderAdapter } from '../providers/types';

const TEST_TOKEN = 'tok-wf-adopt';

async function callMcpRpc(endpointUrl: string, token: string, method: string, params: unknown) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  let json: {
    result?: {
      tools?: Array<{ name: string }>;
      isError?: boolean;
      content?: Array<{ text: string }>;
      structuredContent?: Record<string, unknown>;
    };
  } = {};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    // Non-JSON error response (e.g. plain 401)
  }
  return { status: res.status, json };
}

function createFakeAdapter(
  onTurn?: (ctx: { open: OpenProviderSessionInput; text: string; turnIdx: number }) => Promise<void>,
) {
  const openInputs: OpenProviderSessionInput[] = [];
  const receivedTurns: Array<{ sessionId: string; text: string }> = [];
  const closedSessionIds: string[] = [];
  const turnCounts = new Map<string, number>();
  let releaseHold: (() => void) | null = null;
  let holdStarted: (() => void) | null = null;
  let holdArmed = true;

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
        providerSessionId: input.resumeProviderSessionId ?? `prov_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input, signal) {
      const open = openInputs.findLast((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
      const turnIdx = (turnCounts.get(open.productSessionId) ?? 0) + 1;
      turnCounts.set(open.productSessionId, turnIdx);
      receivedTurns.push({ sessionId: open.productSessionId, text: input.text });
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (holdArmed && input.text.includes('HOLD')) {
          holdArmed = false;
          holdStarted?.();
          await new Promise<void>((resolve) => {
            signal?.addEventListener('abort', () => resolve(), { once: true });
            releaseHold = () => resolve();
          });
        }
        if (onTurn) {
          await onTurn({ open, text: input.text, turnIdx });
        }
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: 'Adopted context summary' });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async (handle) => {
      closedSessionIds.push(handle.providerSessionId.replace(/^prov_/, ''));
    },
  };

  return {
    adapter,
    openInputs,
    receivedTurns,
    closedSessionIds,
    waitHoldStarted: () => new Promise<void>((r) => { holdStarted = r; }),
    releaseHold: () => releaseHold?.(),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Composite workflow mention resolver & in-place session adoption', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-adopt-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    return container;
  }

  function createSampleTemplate(container: DaemonContainer): WorkflowTemplate {
    return container.workflowTemplateService.createTemplate({
      name: 'Standard Dev Flow',
      description: 'Plan then implement',
      graph: {
        nodes: [
          { id: 'n_plan', kind: 'agent', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Plan scope' },
          { id: 'n_impl', kind: 'agent', title: 'Implement', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Implement' },
        ],
        edges: [
          { id: 'e_next', from: 'n_plan', to: 'n_impl', label: 'Approved', maxTraversals: 2, onLimitReached: 'pause' },
        ],
      },
    });
  }

  it('resolves @[task:*], @[workflow:*], and @[workflow_run:*] together while preserving raw turn.userText', async () => {
    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);

    const task = container.taskService.createTask({ title: 'Refactor Auth', description: 'Tighten token checks' });
    const tpl = createSampleTemplate(container);
    const { run } = await container.workflowRunService.createRun({
      templateId: tpl.id,
      goal: 'Ship auth refactor',
      mode: 'draft',
      attachmentIds: [],
    });

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    const rawText = `Track @[task:${task.id}] using @[workflow:${tpl.id}] based on @[workflow_run:${run.id}]`;
    await container.orchestrator.sendTurn(session.id, { text: rawText, attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    const wireText = fake.receivedTurns[0]?.text ?? '';
    expect(wireText).toContain('[Referenced Izzy Tasks]');
    expect(wireText).toContain('Refactor Auth');
    expect(wireText).toContain('[Referenced Izzy Workflow Templates]');
    expect(wireText).toContain('Standard Dev Flow');
    expect(wireText).toContain('[Referenced Izzy Workflow Runs]');
    expect(wireText).toContain('Ship auth refactor');

    // Persisted turn keeps raw mention tokens
    const storedTurn = container.turnRepo.listBySessionCursor(session.id, undefined, 5).turns[0]!;
    expect(storedTurn.userText).toBe(rawText);
    // Title replaces mention tokens with plain names
    const updatedSession = container.sessionRepo.findById(session.id)!;
    expect(updatedSession.title).not.toContain('@[');
    expect(updatedSession.title).toContain('Refactor Auth');
  });

  it('adopts primary session in-place (stay and advance) and rejects running or non-primary sessions', async () => {
    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);
    const tpl = createSampleTemplate(container);

    // 1. Stay mode (advanceAfterAdopt: false)
    const { workspace: ws1, session: s1 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await container.orchestrator.sendTurn(s1.id, { text: 'Initial planning discussion', attachmentIds: [] });
    await container.orchestrator.waitForIdle(s1.id);

    const stayRes = await container.app.request('/api/workflow-runs/adopt', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: s1.id, templateId: tpl.id, nodeId: 'n_plan', advanceAfterAdopt: false }),
    });
    expect(stayRes.status).toBe(201);
    const stayData = (await stayRes.json()) as AdoptWorkflowSessionResponse;
    expect(stayData.session.kind).toBe('workflow_node');
    expect(stayData.session.workflowNodeRunId).toBe(`${stayData.run.id}:n_plan`);
    expect(stayData.run.currentNodeId).toBe('n_plan');
    expect(stayData.run.status).toBe('waiting_input');
    expect(stayData.run.workspaceId).toBe(ws1.id);
    // Preserves existing turns
    expect(container.turnRepo.listBySessionCursor(s1.id, undefined, 10).turns).toHaveLength(1);

    // Reject adopting an already-adopted (non-primary) session
    const nonPrimaryRes = await container.app.request('/api/workflow-runs/adopt', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: s1.id, templateId: tpl.id, nodeId: 'n_plan', advanceAfterAdopt: false }),
    });
    expect(nonPrimaryRes.status).toBe(409);

    // 2. Advance mode (advanceAfterAdopt: true) + reject running session
    const { session: s2 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const started = fake.waitHoldStarted();
    await container.orchestrator.sendTurn(s2.id, { text: 'HOLD', attachmentIds: [] });
    await started;

    const runningRes = await container.app.request('/api/workflow-runs/adopt', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: s2.id, templateId: tpl.id, nodeId: 'n_plan', advanceAfterAdopt: true }),
    });
    expect(runningRes.status).toBe(409);
    expect(((await runningRes.json()) as { error: { code: string } }).error.code).toBe('SESSION_ALREADY_RUNNING');

    fake.releaseHold();
    await container.orchestrator.waitForIdle(s2.id);

    const advRes = await container.app.request('/api/workflow-runs/adopt', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: s2.id, templateId: tpl.id, nodeId: 'n_plan', advanceAfterAdopt: true }),
    });
    expect(advRes.status).toBe(201);
    const advData = (await advRes.json()) as AdoptWorkflowSessionResponse;
    expect(advData.run.currentNodeId).toBe('n_impl');
    expect(advData.run.nodeStates.n_plan?.status).toBe('done');
    expect(advData.run.edgeTraversals.e_next).toBe(1);
    await waitFor(() => container.workflowRunRepo.findById(advData.run.id)?.nodeStates.n_impl?.status === 'waiting_input' || container.workflowRunRepo.findById(advData.run.id)?.status === 'stopped_without_handoff');
  });

  it('rebinds warm adopted session with rotated MCP token, workflow_node prompt, and complete_workflow_node handoff', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-adopt-art-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const designFile = path.join(outDir, 'design-and-decisions.md');
    await fs.writeFile(designFile, '# Design\n- Locked decision 1\n', 'utf8');

    let primaryToken = '';
    let adoptedToken = '';
    let handoffSucceeded = false;

    const fake = createFakeAdapter(async ({ open, turnIdx }) => {
      if (turnIdx === 1 && !open.systemPromptAppend?.includes('Workflow Node Context')) {
        primaryToken = open.mcpBearerToken!;
        const listRes = await callMcpRpc(open.mcpEndpointUrl!, primaryToken, 'tools/list', {});
        expect(listRes.status).toBe(200);
        expect(listRes.json.result?.tools?.map((t) => t.name)).not.toContain('complete_workflow_node');
      } else if (turnIdx === 2 && open.systemPromptAppend?.includes('node_id: n_plan')) {
        adoptedToken = open.mcpBearerToken!;
        expect(adoptedToken).not.toBe(primaryToken);
        const oldRes = await callMcpRpc(open.mcpEndpointUrl!, primaryToken, 'tools/list', {});
        expect(oldRes.status).toBe(401);
        const newList = await callMcpRpc(open.mcpEndpointUrl!, adoptedToken, 'tools/list', {});
        expect(newList.status).toBe(200);
        expect(newList.json.result?.tools?.map((t) => t.name)).toContain('complete_workflow_node');
        const handoff = await callMcpRpc(open.mcpEndpointUrl!, adoptedToken, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: {
            edgeId: 'e_next',
            summary: '- Decisions locked',
            artifactPaths: [designFile],
          },
        });
        expect(handoff.status).toBe(200);
        expect(handoff.json.result?.isError).toBeUndefined();
        handoffSucceeded = true;
      }
    });
    const container = await setup(fake.adapter);
    await container.mcpBridge.start();
    const tpl = createSampleTemplate(container);

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    await container.orchestrator.sendTurn(session.id, { text: 'Discuss architecture', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);
    expect(fake.openInputs).toHaveLength(1);
    expect(fake.closedSessionIds).toHaveLength(0);

    const adoptRes = await container.app.request('/api/workflow-runs/adopt', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: session.id,
        templateId: tpl.id,
        nodeId: 'n_plan',
        advanceAfterAdopt: false,
      }),
    });
    expect(adoptRes.status).toBe(201);
    const { run } = (await adoptRes.json()) as AdoptWorkflowSessionResponse;
    expect(fake.closedSessionIds).toContain(session.id);

    await container.orchestrator.sendTurn(session.id, {
      text: 'Handoff confirmed decisions',
      attachmentIds: [],
    });
    await container.orchestrator.waitForIdle(session.id);

    const reopened = fake.openInputs.filter((o) => o.productSessionId === session.id)[1]!;
    expect(reopened.resumeProviderSessionId).toBe(`prov_${session.id}`);
    expect(reopened.mcpAllowedTools).toContain('complete_workflow_node');
    expect(reopened.systemPromptAppend).toContain('izzy_session_role: workflow_node');
    expect(reopened.systemPromptAppend).toContain('node_id: n_plan');
    expect(reopened.systemPromptAppend).toContain('edgeId="e_next"');
    expect(reopened.resumedExtraSystemPrompt).toContain('Workflow Node Context');
    expect(handoffSucceeded).toBe(true);

    await waitFor(() => {
      const latest = container.workflowRunRepo.findById(run.id);
      return latest?.currentNodeId === 'n_impl' && latest.nodeStates.n_plan?.status === 'done';
    });
    const updatedRun = container.workflowRunRepo.findById(run.id)!;
    expect(updatedRun.edgeTraversals.e_next).toBe(1);
    expect(updatedRun.nodeStates.n_plan?.artifactIds).toHaveLength(1);
    const nextSid = updatedRun.nodeStates.n_impl?.sessionIds[0];
    if (nextSid) await container.orchestrator.waitForIdle(nextSid);
  });

  it('rebinds warm seed session cleanly when startDraftRun adopts it and workflow loops back via reentry=reuse', async () => {
    let seedPrimaryToken = '';
    let seedLoopbackToken = '';
    let reviewCalls = 0;

    const fake = createFakeAdapter(async ({ open }) => {
      if (open.systemPromptAppend?.includes('node_id: n_review')) {
        reviewCalls += 1;
        const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments:
            reviewCalls === 1
              ? { edgeId: 'e_back', summary: '- Need clarification' }
              : { edgeId: 'e_finish', summary: '- Approved' },
        });
        expect(res.json.result?.isError).toBeUndefined();
      } else if (open.systemPromptAppend?.includes('node_id: n_plan')) {
        seedLoopbackToken = open.mcpBearerToken!;
        expect(seedLoopbackToken).not.toBe(seedPrimaryToken);
        const oldRes = await callMcpRpc(open.mcpEndpointUrl!, seedPrimaryToken, 'tools/list', {});
        expect(oldRes.status).toBe(401);
        const newList = await callMcpRpc(open.mcpEndpointUrl!, seedLoopbackToken, 'tools/list', {});
        expect(newList.json.result?.tools?.map((t) => t.name)).toContain('complete_workflow_node');
        const res = await callMcpRpc(open.mcpEndpointUrl!, seedLoopbackToken, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { edgeId: 'e_forward', summary: '- Clarified plan' },
        });
        expect(res.json.result?.isError).toBeUndefined();
      } else if (open.systemPromptAppend?.includes('node_id: n_done')) {
        const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: '- Finished' },
        });
        expect(res.json.result?.isError).toBeUndefined();
      } else {
        seedPrimaryToken = open.mcpBearerToken!;
      }
    });
    const container = await setup(fake.adapter);
    await container.mcpBridge.start();

    const tpl = container.workflowTemplateService.createTemplate({
      name: 'Loopback Flow',
      description: 'Seed adoption loopback test',
      graph: {
        nodes: [
          { id: 'n_plan', kind: 'agent', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Plan' },
          { id: 'n_review', kind: 'agent', title: 'Review', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Review' },
          { id: 'n_done', kind: 'agent', title: 'Done', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Done' },
        ],
        edges: [
          { id: 'e_forward', from: 'n_plan', to: 'n_review', label: 'Submit', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_back', from: 'n_review', to: 'n_plan', label: 'Clarify', maxTraversals: 2, onLimitReached: 'pause' },
          { id: 'e_finish', from: 'n_review', to: 'n_done', label: 'Approve', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });

    const { workspace, session: seed } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await container.orchestrator.sendTurn(seed.id, { text: 'Initial seed discussion', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);

    const draftRes = await container.app.request('/api/workflow-runs', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: workspace.id,
        templateId: tpl.id,
        goal: 'Loopback seed check',
        mode: 'draft',
        seedSessionId: seed.id,
        parentRunId: null,
        parentNodeId: null,
        parentSessionId: null,
        depth: 0,
        roundInParent: null,
        completedExitId: null,
        attachmentIds: [],
      }),
    });
    expect(draftRes.status).toBe(201);
    const { run: draftRun } = (await draftRes.json()) as CreateWorkflowRunResponse;

    const startRes = await container.app.request(`/api/workflow-runs/${draftRun.id}/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(startRes.status).toBe(200);
    const { run: startedRun } = (await startRes.json()) as { run: WorkflowRun };

    await waitFor(() => container.workflowRunRepo.findById(startedRun.id)?.status === 'completed');
    const seedOpens = fake.openInputs.filter((o) => o.productSessionId === seed.id);
    expect(seedOpens).toHaveLength(2);
    expect(fake.closedSessionIds).toContain(seed.id);
    expect(seedOpens[1]?.resumeProviderSessionId).toBe(`prov_${seed.id}`);
    expect(seedOpens[1]?.mcpAllowedTools).toContain('complete_workflow_node');
    expect(seedOpens[1]?.systemPromptAppend).toContain('node_id: n_plan');
    expect(seedOpens[1]?.resumedExtraSystemPrompt).toContain('Workflow Node Context');
    expect(seedLoopbackToken).toBeTruthy();
    expect(seedLoopbackToken).not.toBe(seedPrimaryToken);
  });
});
