import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, WorkflowGraph, WorkflowRun } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';

const TEST_TOKEN = 'tok-wf-lifecycle';

async function callMcpRpc(endpointUrl: string, token: string, name: string, args: unknown) {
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
  const json = (await res.json()) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
  if (json.result?.isError) {
    throw new Error(`MCP tool "${name}" failed: ${json.result.content?.[0]?.text ?? 'unknown error'}`);
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for lifecycle condition');
}

function makeGraph(onLimitReached: 'pause' | 'auto_branch'): WorkflowGraph {
  return {
    nodes: [
      { id: 'n_impl',
        kind: 'agent', title: 'Impl',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'Implement code.',
      },
      { id: 'n_review',
        kind: 'agent', title: 'Review',
        mode: 'auto',
        reentry: 'new',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'Review code.',
      },
      { id: 'n_test',
        kind: 'agent', title: 'Test',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'Run final tests.',
      },
    ],
    edges: [
      { id: 'e_submit', from: 'n_impl', to: 'n_review', label: 'Submit', maxTraversals: 2, onLimitReached },
      { id: 'e_reject', from: 'n_review', to: 'n_impl', label: 'Reject', maxTraversals: null, onLimitReached: 'pause' },
      { id: 'e_pass', from: 'n_review', to: 'n_test', label: 'Pass', maxTraversals: null, onLimitReached: 'pause' },
      { id: 'e_skip', from: 'n_impl', to: 'n_test', label: 'To Test', maxTraversals: null, onLimitReached: 'pause' },
    ],
  };
}

function createLifecycleFakeAdapter(options: {
  onNodeTurn: (
    ctx: { open: OpenProviderSessionInput; text: string; turnIdx: number; callHandoff: (edgeId?: string, summary?: string) => Promise<void> },
    push: (evt: CanonicalProviderEvent) => void,
  ) => Promise<void>;
}) {
  const openInputs: OpenProviderSessionInput[] = [];
  const closedSessionIds: string[] = [];
  const turnCountBySession = new Map<string, number>();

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
    sendTurn(handle, input) {
      const open = openInputs.findLast((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
      const turnIdx = (turnCountBySession.get(open.productSessionId) ?? 0) + 1;
      turnCountBySession.set(open.productSessionId, turnIdx);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        await options.onNodeTurn(
          {
            open,
            text: input.text,
            turnIdx,
            callHandoff: (edgeId, summary = 'done') =>
              callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'complete_workflow_node', {
                ...(edgeId ? { edgeId } : {}),
                summary,
              }),
          },
          (evt) => q.push(evt),
        );
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async (handle) => {
      closedSessionIds.push(handle.providerSessionId.replace(/^prov_/, ''));
    },
  };

  return { adapter, openInputs, closedSessionIds };
}

describe('Workflow lifecycle: bounded loops, hot editing, attention states, eviction', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-life-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return container;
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

  it('enforces maxTraversals=2 pause limit, reuses vs evicts sessions, and resolves add_round/branch/terminate', async () => {
    let reviewCalls = 0;
    const fake = createLifecycleFakeAdapter({
      onNodeTurn: async (ctx, push) => {
        if (ctx.open.systemPromptAppend?.includes('node_id: n_impl')) {
          await ctx.callHandoff('e_submit', `Impl R${ctx.turnIdx}`);
        } else if (ctx.open.systemPromptAppend?.includes('node_id: n_review')) {
          reviewCalls += 1;
          await ctx.callHandoff(reviewCalls <= 2 ? 'e_reject' : 'e_pass', `Review R${reviewCalls}`);
        } else if (ctx.open.systemPromptAppend?.includes('node_id: n_test')) {
          await ctx.callHandoff(undefined, 'Tests green');
        }
        push({ type: 'turn_completed' });
      },
    });
    const container = await setup(fake.adapter);

    const startRes = await container.app.request(
      '/api/workflow-runs',
      reqInit('POST', { graph: makeGraph('pause'), goal: 'Bounded loop test', mode: 'start' }),
    );
    expect(startRes.status).toBe(201);
    const { run: created } = (await startRes.json()) as { run: WorkflowRun };

    await waitFor(() => container.workflowRunRepo.findById(created.id)?.status === 'paused_limit');

    const paused = container.workflowRunRepo.findById(created.id)!;
    expect(paused.limitEdgeId).toBe('e_submit');
    expect(paused.currentNodeId).toBe('n_impl');
    expect(paused.edgeTraversals.e_submit).toBe(2);
    // reuse kept 1 session across R1/R2/R3; new created 2 distinct sessions for Review and evicted both
    expect(paused.nodeStates.n_impl!.sessionIds).toHaveLength(1);
    expect(paused.nodeStates.n_impl!.round).toBe(3);
    expect(paused.nodeStates.n_review!.sessionIds).toHaveLength(2);
    await waitFor(() =>
      paused.nodeStates.n_review!.sessionIds.every((id) => fake.closedSessionIds.includes(id)),
    );

    // Resolve via add_round -> increments limit to 3, passes Review R3, completes at n_test
    const addRoundRes = await container.app.request(
      `/api/workflow-runs/${created.id}/resolve-limit`,
      reqInit('POST', { action: 'add_round' }),
    );
    expect(addRoundRes.status).toBe(200);
    await waitFor(() => container.workflowRunRepo.findById(created.id)?.status === 'completed');
    const finished = container.workflowRunRepo.findById(created.id)!;
    expect(finished.graph.edges.find((e) => e.id === 'e_submit')?.maxTraversals).toBe(3);
    expect(finished.nodeStates.n_test?.status).toBe('done');
  });

  it('auto_branch takes alternate visible edge without pausing when maxTraversals is reached', async () => {
    const fake = createLifecycleFakeAdapter({
      onNodeTurn: async (ctx, push) => {
        if (ctx.open.systemPromptAppend?.includes('node_id: n_impl')) {
          await ctx.callHandoff('e_submit', 'submit');
        } else if (ctx.open.systemPromptAppend?.includes('node_id: n_review')) {
          await ctx.callHandoff('e_reject', 'reject');
        } else if (ctx.open.systemPromptAppend?.includes('node_id: n_test')) {
          await ctx.callHandoff(undefined, 'done');
        }
        push({ type: 'turn_completed' });
      },
    });
    const container = await setup(fake.adapter);

    const startRes = await container.app.request(
      '/api/workflow-runs',
      reqInit('POST', { graph: makeGraph('auto_branch'), goal: 'Auto branch', mode: 'start' }),
    );
    const { run } = (await startRes.json()) as { run: WorkflowRun };

    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'completed');
    const done = container.workflowRunRepo.findById(run.id)!;
    expect(done.edgeTraversals.e_submit).toBe(2);
    expect(done.edgeTraversals.e_skip).toBe(1);
    expect(done.nodeStates.n_test?.status).toBe('done');
  });

  it('supports hot graph editing while blocking mutations to completed or active nodes', async () => {
    const fake = createLifecycleFakeAdapter({
      onNodeTurn: async (ctx, push) => {
        if (ctx.open.systemPromptAppend?.includes('node_id: n_impl')) {
          await ctx.callHandoff('e_submit', 'Impl done');
        }
        push({ type: 'turn_completed' });
      },
    });
    const container = await setup(fake.adapter);

    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n_impl', kind: 'agent', title: 'Impl', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'impl' },
        { id: 'n_next', kind: 'agent', title: 'Next', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'next' },
      ],
      edges: [{ id: 'e_submit', from: 'n_impl', to: 'n_next', label: 'Next', maxTraversals: null, onLimitReached: 'pause' }],
    };
    const startRes = await container.app.request('/api/workflow-runs', reqInit('POST', { graph, goal: 'Hot edit', mode: 'start' }));
    const { run } = (await startRes.json()) as { run: WorkflowRun };
    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'waiting_input');

    // Editing pending/current non-done node + adding node succeeds
    const validPatch = await container.app.request(
      `/api/workflow-runs/${run.id}/graph`,
      reqInit('PATCH', {
        graph: {
          nodes: [
            ...graph.nodes,
            { id: 'n_extra', kind: 'agent', title: 'Extra', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'extra' },
          ],
          edges: [
            ...graph.edges,
            { id: 'e_extra', from: 'n_next', to: 'n_extra', label: 'Extra', maxTraversals: null, onLimitReached: 'pause' },
          ],
        },
      }),
    );
    expect(validPatch.status).toBe(200);
    const patchedRun = ((await validPatch.json()) as { run: WorkflowRun }).run;
    expect(patchedRun.nodeStates.n_extra?.status).toBe('pending');

    // Modifying completed node returns 409 WORKFLOW_NODE_IMMUTABLE
    const badPatch = await container.app.request(
      `/api/workflow-runs/${run.id}/graph`,
      reqInit('PATCH', {
        graph: {
          nodes: patchedRun.graph.nodes.map((n) => (n.id === 'n_impl' ? { ...n, title: 'Renamed' } : n)),
          edges: patchedRun.graph.edges,
        },
      }),
    );
    expect(badPatch.status).toBe(409);
    expect(((await badPatch.json()) as { error: { code: string } }).error.code).toBe('WORKFLOW_NODE_IMMUTABLE');
  });

  it('handles stopped_without_handoff + manual advance, waiting_input, and error recovery via session resume', async () => {
    let failOnce = true;
    let emitQuestion = true;
    const fake = createLifecycleFakeAdapter({
      onNodeTurn: async (ctx, push) => {
        if (ctx.open.systemPromptAppend?.includes('node_id: n_fail')) {
          if (failOnce) {
            failOnce = false;
            push({ type: 'turn_failed', code: 'NETWORK_ERR', message: 'CLI dropped' });
            return;
          }
          await ctx.callHandoff('e_1', 'Recovered!');
          push({ type: 'turn_completed' });
          return;
        }
        if (ctx.open.systemPromptAppend?.includes('node_id: n_q')) {
          if (emitQuestion) {
            emitQuestion = false;
            push({
              type: 'async_user_input_suggested',
              requestId: 'req_wf_1',
              title: 'Confirm deploy?',
              questions: [{ id: 'q1', question: 'Confirm deploy?', kind: 'text', required: true, allowCustomInput: true, options: [] }],
            });
          }
          // Intentionally finish auto node without calling complete_workflow_node
          push({ type: 'turn_completed' });
        }
      },
    });
    const container = await setup(fake.adapter);

    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n_fail', kind: 'agent', title: 'Step 1', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 's1' },
        { id: 'n_q', kind: 'agent', title: 'Step 2', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 's2' },
      ],
      edges: [{ id: 'e_1', from: 'n_fail', to: 'n_q', label: 'Next', maxTraversals: null, onLimitReached: 'pause' }],
    };

    const startRes = await container.app.request('/api/workflow-runs', reqInit('POST', { graph, goal: 'Attention states', mode: 'start' }));
    const { run } = (await startRes.json()) as { run: WorkflowRun };

    // 1. Error state captured
    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'error');
    const errored = container.workflowRunRepo.findById(run.id)!;
    expect(errored.errorMessage).toBe('CLI dropped');

    // 2. Resume via system-level POST /api/sessions/:id/resume recovers to running -> completes n_fail -> hits waiting_input on n_q
    const s1 = errored.nodeStates.n_fail!.sessionIds[0]!;
    const resumeRes = await container.app.request(`/api/sessions/${s1}/resume`, reqInit('POST'));
    expect(resumeRes.status).toBe(202);

    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'waiting_input');
    const waiting = container.workflowRunRepo.findById(run.id)!;
    expect(waiting.pendingQuestionPrompt).toBe('Confirm deploy?');

    // Skip question -> run a continuation on auto node without calling complete_workflow_node -> stopped_without_handoff
    const s2 = waiting.nodeStates.n_q!.sessionIds[0]!;
    await container.orchestrator.resolveUserInput(s2, { requestId: 'req_wf_1', action: 'skip', answers: {} });
    await container.orchestrator.sendTurn(s2, { text: 'finish silently', attachmentIds: [] });
    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'stopped_without_handoff');

    const advRes = await container.app.request(
      `/api/workflow-runs/${run.id}/advance`,
      reqInit('POST', { summary: 'Manually completed' }),
    );
    expect(advRes.status).toBe(200);
    expect(container.workflowRunRepo.findById(run.id)?.status).toBe('completed');
  });
});
