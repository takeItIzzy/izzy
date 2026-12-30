import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ServerWsEvent, WorkflowRun } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';

const TEST_TOKEN = 'tok-wf-form-b';

async function callMcpRpc(
  endpointUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  return res.json();
}

function createScriptedAdapter(
  onTurn: (input: {
    readonly open: OpenProviderSessionInput;
    readonly text: string;
    readonly push: (e: CanonicalProviderEvent) => void;
    readonly callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  }) => Promise<void>,
) {
  const openInputs: OpenProviderSessionInput[] = [];
  const turns: Array<{ sessionId: string; nodePrompt: string; text: string }> = [];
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
      turns.push({
        sessionId: open.productSessionId,
        nodePrompt: open.systemPromptAppend ?? '',
        text: input.text,
      });
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        try {
          await onTurn({
            open,
            text: input.text,
            push: (e) => q.push(e),
            callTool: (name, args) => callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, name, args),
          });
        } finally {
          q.push({ type: 'turn_completed' });
          q.finish();
        }
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return { adapter, openInputs, turns };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

function agentNode(id: string, title = id, mode: 'manual' | 'auto' = 'auto') {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode,
    reentry: 'reuse' as const,
    provider: 'antigravity' as const,
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high',
    sop: `SOP for ${title}`,
  };
}

describe('Form B nested subworkflows, named exits, reentry reset, cascade controls, and ref protection', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });

  async function bootContainer(adapter: ProviderAdapter): Promise<DaemonContainer> {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-formb-'));
    const config = loadDaemonConfig({
      izzyHome: tmpRoot,
      dbPath: path.join(tmpRoot, 'izzy.sqlite'),
      token: TEST_TOKEN,
    });
    const container = createDaemonContainer(config, { adapters: { antigravity: adapter } });
    await container.mcpBridge.start();
    cleanups.push(async () => {
      await container.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });
    return container;
  }

  it('runs 3-level nesting with snapshot freeze, multi-exit routing, and reuse quota reset', async () => {
    let l1ExitEdge = 'e_l1_pass';
    let l2Calls = 0;
    const fake = createScriptedAdapter(async ({ open, callTool, push }) => {
      const prompt = open.systemPromptAppend ?? '';
      push({ type: 'assistant_delta', itemId: 'm', delta: 'ok' });
      if (prompt.includes('node_id: n_l2_step')) {
        l2Calls += 1;
        await callTool('complete_workflow_node', { summary: `L2 done #${l2Calls}` });
      } else if (prompt.includes('node_id: n_l1_rev')) {
        await callTool('complete_workflow_node', { edgeId: l1ExitEdge, summary: `L1 via ${l1ExitEdge}` });
      } else if (prompt.includes('node_id: n_deploy')) {
        await callTool('complete_workflow_node', { summary: 'Deployed' });
      }
    });

    const container = await bootContainer(fake.adapter);
    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));

    const l2Tpl = container.workflowTemplateService.createTemplate({
      name: 'Frontend 3-Step',
      description: '',
      graph: { nodes: [agentNode('n_l2_step', '写 UI')], edges: [] },
    });
    const l1Tpl = container.workflowTemplateService.createTemplate({
      name: 'Dev + Review',
      description: '',
      graph: {
        nodes: [
          { id: 'n_l1_dev', kind: 'subworkflow', title: '前端实现', reentry: 'reuse', subTemplateId: l2Tpl.id },
          agentNode('n_l1_rev', '对抗审查'),
        ],
        exits: [
          { id: 'exit_pass', label: '通过' },
          { id: 'exit_arch', label: '架构硬伤' },
        ],
        edges: [
          { id: 'e_l1_to_rev', from: 'n_l1_dev', to: 'n_l1_rev', label: '送审', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_l1_pass', from: 'n_l1_rev', to: null, targetExitId: 'exit_pass', label: '通过', maxTraversals: 1, onLimitReached: 'pause' },
          { id: 'e_l1_arch', from: 'n_l1_rev', to: null, targetExitId: 'exit_arch', label: '硬伤', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const l0Tpl = container.workflowTemplateService.createTemplate({
      name: 'E2E Delivery',
      description: '',
      graph: {
        nodes: [
          agentNode('n_plan', '方案讨论', 'manual'),
          { id: 'n_core', kind: 'subworkflow', title: '研发内核', reentry: 'reuse', subTemplateId: l1Tpl.id },
          agentNode('n_deploy', '生产上线'),
        ],
        edges: [
          { id: 'e_plan_core', from: 'n_plan', to: 'n_core', label: '定稿', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_core_pass', from: 'n_core', sourceExitId: 'exit_pass', to: 'n_deploy', label: '通过', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_core_arch', from: 'n_core', sourceExitId: 'exit_arch', to: 'n_plan', label: '退回方案', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });

    // Reference protection: deleting referenced template & removing bound exit must return 409
    expect(() => container.workflowTemplateService.deleteTemplate(l2Tpl.id)).toThrow(/referenced by/i);
    expect(() =>
      container.workflowTemplateService.updateTemplate(l1Tpl.id, {
        graph: { ...l1Tpl.graph, exits: [{ id: 'exit_pass', label: '通过' }], edges: l1Tpl.graph.edges.filter((e) => e.targetExitId !== 'exit_arch') },
      }),
    ).toThrow(/referenced by/i);

    // Start L0 run -> lands in n_plan (manual), wait for kickoff turn to settle into waiting_input
    const created = await container.workflowRunService.createRun({
      templateId: l0Tpl.id,
      goal: 'Ship nested workflows',
      mode: 'start',
      attachmentIds: [],
    });
    await waitFor(() => container.workflowRunRepo.findById(created.run.id)!.status === 'waiting_input');

    // Advance n_plan -> n_core (L1) -> n_l1_dev (L2) using arch exit first
    l1ExitEdge = 'e_l1_arch';
    await container.workflowRunService.advanceRunManually(created.run.id, { summary: 'plan v1' });
    await waitFor(() => {
      const r = container.workflowRunRepo.findById(created.run.id)!;
      return (
        r.currentNodeId === 'n_plan' &&
        r.status === 'waiting_input' &&
        r.nodeStates.n_core?.completedExitId === 'exit_arch'
      );
    });

    const l1Id = container.workflowRunRepo.findById(created.run.id)!.nodeStates.n_core!.childRunIds![0]!;
    const l1AfterRound1 = container.workflowRunRepo.findById(l1Id)!;
    expect(l1AfterRound1.name).toBe('研发内核');
    expect(l1AfterRound1.roundInParent).toBe(1);
    const l2Id = l1AfterRound1.nodeStates.n_l1_dev!.childRunIds![0]!;
    const l2SessionIdsRound1 = container.workflowRunRepo.findById(l2Id)!.nodeStates.n_l2_step!.sessionIds;
    expect(l2SessionIdsRound1).toHaveLength(1);

    // Snapshot freeze: mutate L2 template title; existing L2 child run graph must stay unchanged
    container.workflowTemplateService.updateTemplate(l2Tpl.id, {
      graph: { nodes: [agentNode('n_l2_step', '改名后节点')], edges: [] },
    });
    expect(container.workflowRunRepo.findById(l2Id)!.graph.nodes[0]?.title).toBe('写 UI');

    // Re-enter n_core with reuse -> edgeTraversals reset to 0, roundInParent = 2, exit_pass -> n_deploy -> completed
    l1ExitEdge = 'e_l1_pass';
    await container.workflowRunService.advanceRunManually(created.run.id, { summary: 'plan v2' });
    await waitFor(() => container.workflowRunRepo.findById(created.run.id)!.status === 'completed');

    const finalL0 = container.workflowRunRepo.findById(created.run.id)!;
    const finalL1 = container.workflowRunRepo.findById(l1Id)!;
    const finalL2 = container.workflowRunRepo.findById(l2Id)!;
    expect(finalL0.nodeStates.n_core?.completedExitId).toBe('exit_pass');
    expect(finalL1.name).toBe('研发内核');
    expect(finalL1.roundInParent).toBe(2);
    expect(finalL2.name).toBe('前端实现');
    expect(finalL1.edgeTraversals.e_l1_pass).toBe(1);
    expect(finalL2.nodeStates.n_l2_step!.sessionIds).toEqual(l2SessionIdsRound1);
    expect(events.some((e) => e.type === 'workflow_runs_batch_upserted')).toBe(true);
  });

  it('resolves child paused_limit via named exit and cascades pause/resume/terminate across tree', async () => {
    const fake = createScriptedAdapter(async ({ push }) => {
      push({ type: 'assistant_delta', itemId: 'm', delta: 'waiting' });
    });
    const container = await bootContainer(fake.adapter);

    const childLoopTpl = container.workflowTemplateService.createTemplate({
      name: 'Child Limit',
      description: '',
      graph: {
        nodes: [agentNode('n_c1', 'Dev', 'manual'), agentNode('n_c2', 'Review', 'manual')],
        exits: [{ id: 'exit_pass', label: '强制通过' }],
        edges: [
          { id: 'e_c_fwd', from: 'n_c1', to: 'n_c2', label: '送审', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_c_loop', from: 'n_c2', to: 'n_c1', label: '返工', maxTraversals: 1, onLimitReached: 'pause' },
          { id: 'e_c_exit', from: 'n_c2', to: null, targetExitId: 'exit_pass', label: '强制通过', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent',
      description: '',
      graph: {
        nodes: [
          { id: 'n_sub', kind: 'subworkflow', title: '子流', reentry: 'reuse', subTemplateId: childLoopTpl.id },
          agentNode('n_after', '收尾', 'manual'),
        ],
        edges: [
          { id: 'e_p_next', from: 'n_sub', sourceExitId: 'exit_pass', to: 'n_after', label: '通过', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });

    const created = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'cascade test',
      mode: 'start',
      attachmentIds: [],
    });
    const childId = created.run.nodeStates.n_sub!.childRunIds![0]!;
    await waitFor(() => container.workflowRunRepo.findById(childId)!.status === 'waiting_input');

    // Cascade pause -> both parent and child pause together
    const paused = await container.workflowRunService.pauseRunTree(created.run.id);
    expect(paused.affectedRuns.map((r) => r.id).sort()).toEqual([created.run.id, childId].sort());
    expect(container.workflowRunRepo.findById(childId)!.status).toBe('paused');

    // Cascade resume -> parent restores to running and child executes (running or settled waiting_input for manual node)
    const resumed = await container.workflowRunService.resumeRunTree(created.run.id);
    expect(resumed.run.status).toBe('running');
    expect(['running', 'waiting_input']).toContain(container.workflowRunRepo.findById(childId)!.status);
    await waitFor(() => container.workflowRunRepo.findById(childId)!.status === 'waiting_input');

    // Put child into paused_limit and resolve via named exit edge
    const childNow = container.workflowRunRepo.findById(childId)!;
    const pausedLimitChild: WorkflowRun = {
      ...childNow,
      status: 'paused_limit',
      currentNodeId: 'n_c2',
      limitEdgeId: 'e_c_loop',
      edgeTraversals: { ...childNow.edgeTraversals, e_c_loop: 1 },
      nodeStates: {
        ...childNow.nodeStates,
        n_c2: { status: 'waiting_input', round: 1, summary: 'limit hit', artifactIds: [], sessionIds: [] },
      },
    };
    container.workflowRunRepo.update(pausedLimitChild);

    const resolved = await container.workflowRunService.resolveLimitTree(childId, {
      action: 'branch',
      branchEdgeId: 'e_c_exit',
    });
    expect(resolved.run.status).toBe('completed');
    expect(resolved.run.completedExitId).toBe('exit_pass');
    expect(container.workflowRunRepo.findById(created.run.id)!.currentNodeId).toBe('n_after');
    await waitFor(() => container.workflowRunRepo.findById(created.run.id)!.status === 'waiting_input');

    // Cascade terminate completes root cleanly
    const terminated = await container.workflowRunService.terminateRunTree(created.run.id);
    expect(terminated.run.status).toBe('completed');
  });
});
