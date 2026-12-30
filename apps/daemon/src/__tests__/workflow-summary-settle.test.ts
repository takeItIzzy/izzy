import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  type ModelDescriptor,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import type { TurnRepo } from '../db/repos/turnRepo';
import { EventBus } from '../http/wsHub';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';
import { TurnStreamAccumulator } from '../sessions/streamAccumulator';
import { applyTurnSettledToRun } from '../workflows/workflowRunSync';

const TEST_TOKEN = 'tok-wf-summary-settle';

function createAccumulator() {
  const turnRepo = {
    upsertTurnItemsBatch: () => {},
    appendTurnItem: () => {},
  } as unknown as TurnRepo;
  const eventBus = new EventBus();
  return new TurnStreamAccumulator('ses_acc', 'trn_acc', turnRepo, eventBus, {
    deltaFlushMs: 10_000,
    persistFlushMs: 10_000,
  });
}

function makeRun(mode: 'auto' | 'manual', summary: string): WorkflowRun {
  return {
    id: 'wfr_sync_1',
    workspaceId: 'ws_sync_1',
    templateId: 'wf_sync_1',
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    seedSessionId: null,
    roundInParent: null,
    completedExitId: null,
    tabOpen: false,
    depth: 0,
    name: 'Summary Test #1',
    goal: 'Verify summary preservation',
    graph: {
      nodes: [
        {
          id: 'n_work',
          kind: 'agent',
          title: 'Work',
          mode,
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: 'Do work.',
        },
      ],
      edges: [],
    },
    status: 'running',
    currentNodeId: 'n_work',
    lastTraversedEdgeId: null,
    limitEdgeId: null,
    edgeTraversals: {},
    nodeStates: {
      n_work: {
        status: 'running',
        round: 1,
        summary,
        artifactIds: [],
        sessionIds: ['ses_work_1'],
      },
    },
    recentTransitions: [],
    errorMessage: null,
    pendingQuestionPrompt: null,
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_000_000_000,
    completedAt: null,
  };
}

async function callCompleteNode(endpointUrl: string, token: string, summary: string) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'complete_workflow_node', arguments: { summary } },
    }),
  });
  expect(res.status).toBe(200);
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for workflow condition');
}

describe('TurnStreamAccumulator.assistantSummaryText', () => {
  it('returns only the final non-empty assistant bubble separated by tool calls', () => {
    const acc = createAccumulator();
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b1', delta: 'Step 1 progress...' });
    acc.applyEvent({
      type: 'tool_start',
      itemId: 't1',
      tool: { id: 't1', name: 'read_file', status: 'running', summary: 'read' },
    });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b2', delta: 'Step 2 progress...' });
    acc.applyEvent({
      type: 'tool_start',
      itemId: 't2',
      tool: { id: 't2', name: 'edit_file', status: 'running', summary: 'edit' },
    });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b3', delta: '  Final concise reply.' });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b3', delta: ' Done.  ' });

    expect(acc.assistantSummaryText).toBe('Final concise reply. Done.');
    acc.flush();
  });

  it('ignores trailing whitespace-only bubbles and returns empty string for empty turns', () => {
    const empty = createAccumulator();
    expect(empty.assistantSummaryText).toBe('');
    empty.applyEvent({ type: 'assistant_delta', itemId: 'w0', delta: '   \n\t  ' });
    expect(empty.assistantSummaryText).toBe('');
    empty.flush();

    const acc = createAccumulator();
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b1', delta: 'Curated ending' });
    acc.applyEvent({
      type: 'tool_end',
      itemId: 't1',
      tool: { id: 't1', name: 'check', status: 'done', summary: 'ok' },
    });
    acc.applyEvent({ type: 'assistant_delta', itemId: 'b2', delta: ' \n  ' });

    expect(acc.assistantSummaryText).toBe('Curated ending');
    acc.flush();
  });
});

describe('applyTurnSettledToRun summary preservation', () => {
  it('preserves curated auto-node summary on stopped_without_handoff, failed, and interrupted', () => {
    const base = makeRun('auto', 'Curated handoff summary');

    const stopped = applyTurnSettledToRun({
      run: base,
      nodeId: 'n_work',
      finalStatus: 'completed',
      replySummary: 'No handoff called; just chatter',
      artifactIds: [],
      hasPendingUserInput: false,
      now: 1_760_000_001_000,
    })!;
    expect(stopped.status).toBe('stopped_without_handoff');
    expect(stopped.nodeStates.n_work?.summary).toBe('Curated handoff summary');

    const failed = applyTurnSettledToRun({
      run: base,
      nodeId: 'n_work',
      finalStatus: 'failed',
      replySummary: 'Partial crash output',
      artifactIds: [],
      errorMessage: 'boom',
      hasPendingUserInput: false,
      now: 1_760_000_002_000,
    })!;
    expect(failed.status).toBe('error');
    expect(failed.nodeStates.n_work?.summary).toBe('Curated handoff summary');

    const interrupted = applyTurnSettledToRun({
      run: base,
      nodeId: 'n_work',
      finalStatus: 'interrupted',
      replySummary: 'Interrupted mid-sentence',
      artifactIds: [],
      hasPendingUserInput: false,
      now: 1_760_000_003_000,
    })!;
    expect(interrupted.status).toBe('paused');
    expect(interrupted.nodeStates.n_work?.summary).toBe('Curated handoff summary');
  });

  it('falls back to bounded replySummary when auto-node has no prior summary', () => {
    const empty = makeRun('auto', '');
    const longReply = 'X'.repeat(MAX_WORKFLOW_NODE_SUMMARY_CHARS + 500);

    for (const finalStatus of ['completed', 'failed', 'interrupted'] as const) {
      const next = applyTurnSettledToRun({
        run: empty,
        nodeId: 'n_work',
        finalStatus,
        replySummary: longReply,
        artifactIds: [],
        hasPendingUserInput: false,
        now: 1_760_000_001_000,
      })!;
      expect(next.nodeStates.n_work?.summary).toHaveLength(MAX_WORKFLOW_NODE_SUMMARY_CHARS);
    }
  });

  it('updates manual-node summary from bounded replySummary on normal settle', () => {
    const manual = makeRun('manual', 'Previous round summary');
    const longReply = 'M'.repeat(MAX_WORKFLOW_NODE_SUMMARY_CHARS + 300);

    const next = applyTurnSettledToRun({
      run: manual,
      nodeId: 'n_work',
      finalStatus: 'completed',
      replySummary: longReply,
      artifactIds: [],
      hasPendingUserInput: false,
      now: 1_760_000_001_000,
    })!;
    expect(next.status).toBe('waiting_input');
    expect(next.nodeStates.n_work?.summary).toHaveLength(MAX_WORKFLOW_NODE_SUMMARY_CHARS);
    expect(next.nodeStates.n_work?.summary.startsWith('MMM')).toBe(true);
  });
});

describe('WorkflowExecutionEngine handoff upstream settle ordering', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('starts the downstream node turn only after the upstream session finishes its turn', async () => {
    const openInputs: OpenProviderSessionInput[] = [];
    const timeline: string[] = [];
    let nodeAFinishedAt = 0;
    let nodeBStartedAt = 0;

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
      sendTurn(handle) {
        const open = openInputs.find((o) => `prov_${o.productSessionId}` === handle.providerSessionId)!;
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          if (open.systemPromptAppend?.includes('node_id: n_impl')) {
            timeline.push('nodeA_started');
            q.push({ type: 'assistant_delta', itemId: 'a1', delta: 'Calling handoff...' });
            await callCompleteNode(open.mcpEndpointUrl!, open.mcpBearerToken!, 'Node A summary');
            timeline.push('nodeA_handoff_returned');
            // Simulate upstream agent wrapping up its final reply after MCP returned
            await new Promise((r) => setTimeout(r, 60));
            q.push({ type: 'assistant_delta', itemId: 'a2', delta: 'Wrap-up done.' });
            nodeAFinishedAt = performance.now();
            timeline.push('nodeA_finished');
          } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
            nodeBStartedAt = performance.now();
            timeline.push('nodeB_started');
            q.push({ type: 'assistant_delta', itemId: 'b1', delta: 'Verifying.' });
            await callCompleteNode(open.mcpEndpointUrl!, open.mcpBearerToken!, 'Node B verified');
            timeline.push('nodeB_finished');
          }
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-settle-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: adapter } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();

    const tplRes = await container.app.request('/api/workflows', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Settle Ordering Flow',
        description: 'Verify upstream turn settles before downstream starts',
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
              sop: 'Implement.',
            },
            {
              id: 'n_verify',
              title: 'Verify',
              mode: 'auto',
              reentry: 'new',
              provider: 'antigravity',
              modelId: 'claude-sonnet-4-6',
              thinkingLevel: 'high',
              sop: 'Verify.',
            },
          ],
          edges: [
            {
              id: 'e_next',
              from: 'n_impl',
              to: 'n_verify',
              label: 'Done',
              maxTraversals: null,
              onLimitReached: 'pause',
            },
          ],
        },
      }),
    });
    expect(tplRes.status).toBe(201);
    const { template } = (await tplRes.json()) as { template: WorkflowTemplate };

    const startRes = await container.app.request('/api/workflow-runs', {
      method: 'POST',
      headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ templateId: template.id, goal: 'Check ordering', mode: 'start' }),
    });
    expect(startRes.status).toBe(201);
    const { run } = (await startRes.json()) as { run: WorkflowRun };

    await waitFor(
      () =>
        container.workflowRunRepo.findById(run.id)?.status === 'completed' &&
        timeline.includes('nodeB_finished'),
    );

    expect(nodeAFinishedAt).toBeGreaterThan(0);
    expect(nodeBStartedAt).toBeGreaterThanOrEqual(nodeAFinishedAt);
    expect(timeline.indexOf('nodeA_finished')).toBeLessThan(timeline.indexOf('nodeB_started'));
    expect(timeline).toEqual([
      'nodeA_started',
      'nodeA_handoff_returned',
      'nodeA_finished',
      'nodeB_started',
      'nodeB_finished',
    ]);
  });
});
