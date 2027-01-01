import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, Turn, WorkflowRun } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, OpenProviderSessionInput, ProviderAdapter } from '../providers/types';
import {
  buildSeedFallbackSummary,
  extractLatestTurnSummary,
  isSeedFallbackSummary,
  shouldRefreshDraftSeedSummary,
} from '../workflows/workflowSeedHandoff';

const TEST_TOKEN = 'tok-wf-seed-start';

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

function createControlledAdapter(
  onTurn?: (open: OpenProviderSessionInput, text: string) => Promise<{ reply?: string; delayMs?: number } | void>,
) {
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
        const res = onTurn ? await onTurn(open, input.text) : undefined;
        if (res?.delayMs) await new Promise((r) => setTimeout(r, res.delayMs));
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: res?.reply ?? 'Done.' });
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

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Unified seed session adopt-and-start and handoff refresh', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) await fn();
  });

  async function setup(fake: ProviderAdapter): Promise<{ container: DaemonContainer; tmp: string }> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-seed-start-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return { container, tmp };
  }

  it('adopts running primary session in-place on create_run(mode="start"), registers artifactPaths, waits for source turn, and advances into subworkflow', async () => {
    const events: string[] = [];
    let planPath = '';
    let templateId = '';
    let createdRunId = '';
    let childKickoffText = '';

    const fake = createControlledAdapter(async (open, text) => {
      if (!open.systemPromptAppend?.includes('node_id:')) {
        if (text.includes('first turn')) {
          return { reply: 'Previous completed plan summary.' };
        }
        const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'workflow_manage',
          arguments: {
            action: 'create_run',
            payload: {
              templateId,
              mode: 'start',
              summary: 'Explicit seed design summary',
              artifactPaths: [planPath],
            },
          },
        });
        expect(res.result?.isError).toBeUndefined();
        const run = res.result!.structuredContent!.run as WorkflowRun;
        createdRunId = run.id;
        events.push('mcp_returned');
        await new Promise((r) => setTimeout(r, 120));
        events.push('seed_turn_finishing');
        return { reply: 'Seed reply finished after handoff' };
      }
      if (open.systemPromptAppend.includes('node_id: n_dev')) {
        events.push('child_started');
        childKickoffText = text;
        const res = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: 'Child implemented cleanly' },
        });
        expect(res.result?.isError).toBeUndefined();
      }
    });

    const { container } = await setup(fake.adapter);
    const childTpl = container.workflowTemplateService.createTemplate({
      name: 'Child Dev',
      description: '',
      graph: {
        nodes: [
          { id: 'n_dev', kind: 'agent', title: 'Dev', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Implement' },
        ],
        edges: [],
      },
    });
    const rootTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent E2E',
      description: '',
      graph: {
        nodes: [
          { id: 'n_design', kind: 'agent', title: 'Design', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Design' },
          { id: 'n_dev_sub', kind: 'subworkflow', title: 'Dev Sub', reentry: 'new', subTemplateId: childTpl.id },
        ],
        edges: [
          { id: 'e_next', from: 'n_design', to: 'n_dev_sub', label: 'Proceed', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    templateId = rootTpl.id;

    const { workspace, session: seed } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    planPath = path.join(workspace.sourcePath, 'design.md');
    await fs.writeFile(planPath, '# Design SSOT\n', 'utf8');

    await container.orchestrator.sendTurn(seed.id, { text: 'first turn', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);

    await container.orchestrator.sendTurn(seed.id, { text: 'apply workflow and start', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);
    await waitFor(() => Boolean(createdRunId) && container.workflowRunRepo.findById(createdRunId)?.status === 'completed');

    expect(events.indexOf('seed_turn_finishing')).toBeLessThan(events.indexOf('child_started'));
    expect(container.sessionRepo.findById(seed.id)?.kind).toBe('workflow_node');
    expect(childKickoffText).toContain('Explicit seed design summary');
    expect(childKickoffText).toContain('design.md');
  });

  it('starts an existing draft via MCP start_run, looks back past empty running turn, and refreshes stale draft handoff', async () => {
    let draftId = '';
    let childKickoff = '';
    let latestDocPath = '';
    let sawFallbackLookback = '';

    const fake = createControlledAdapter(async (open, text) => {
      if (!open.systemPromptAppend?.includes('node_id:')) {
        if (text.includes('turn1')) return { reply: 'Completed turn 1 architecture summary' };
        if (text.includes('turn2')) {
          sawFallbackLookback = extractLatestTurnSummary(container.turnRepo, open.productSessionId);
          return { reply: 'Turn 2 finalized design summary' };
        }
        return { reply: 'Turn 3 updated plan with new details' };
      }
      childKickoff = text;
      await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
        name: 'complete_workflow_node',
        arguments: { summary: 'Impl complete' },
      });
    });

    const { container } = await setup(fake.adapter);
    const tpl = container.workflowTemplateService.createTemplate({
      name: 'Two Step',
      description: '',
      graph: {
        nodes: [
          { id: 'n_plan', kind: 'agent', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Plan' },
          { id: 'n_impl', kind: 'agent', title: 'Impl', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Impl' },
        ],
        edges: [
          { id: 'e_go', from: 'n_plan', to: 'n_impl', label: 'Go', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const { workspace, session: seed } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    latestDocPath = path.join(workspace.sourcePath, 'updated.md');
    await fs.writeFile(latestDocPath, '# Updated Plan\n', 'utf8');

    await container.orchestrator.sendTurn(seed.id, { text: 'turn1', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);
    await container.orchestrator.sendTurn(seed.id, { text: 'turn2', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);
    expect(sawFallbackLookback).toBe('Completed turn 1 architecture summary');

    const created = await container.workflowRunService.createRun({
      workspaceId: workspace.id,
      templateId: tpl.id,
      goal: 'Ship it',
      mode: 'draft',
      seedSessionId: seed.id,
      attachmentIds: [],
    });
    draftId = created.run.id;
    expect(created.run.nodeStates.n_plan?.summary).toBe('Turn 2 finalized design summary');

    await container.orchestrator.sendTurn(seed.id, { text: 'turn3 follow-up', attachmentIds: [] });
    await container.orchestrator.waitForIdle(seed.id);

    const conn = container.mcpBridge.issueSessionConnection(seed.id, workspace.id, 'primary')!;
    const startRes = await callMcpRpc(container.mcpBridge.endpointUrl!, conn.bearerToken, 'tools/call', {
      name: 'workflow_manage',
      arguments: {
        action: 'start_run',
        payload: { runId: draftId, artifactPaths: [latestDocPath] },
      },
    });
    expect(startRes.result?.isError).toBeUndefined();
    await waitFor(() => container.workflowRunRepo.findById(draftId)?.status === 'completed');
    expect(childKickoff).toContain('Turn 3 updated plan with new details');
    expect(childKickoff).toContain('updated.md');
  });

  it('preserves explicit draft summary when no newer turn exists, and refreshes placeholder summary on startDraftRun', async () => {
    let seenKickoffs: string[] = [];
    const fake = createControlledAdapter(async (open, text) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        seenKickoffs.push(text);
        await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: 'Done' },
        });
      }
      return { reply: 'Final assistant reply after draft' };
    });
    const { container } = await setup(fake.adapter);
    const tpl = container.workflowTemplateService.createTemplate({
      name: 'Summary Refresh Check',
      description: '',
      graph: {
        nodes: [
          { id: 'n_plan', kind: 'agent', title: 'Plan', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Plan' },
          { id: 'n_impl', kind: 'agent', title: 'Impl', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high', sop: 'Impl' },
        ],
        edges: [
          { id: 'e_go', from: 'n_plan', to: 'n_impl', label: 'Go', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const { workspace, session: s1 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await container.orchestrator.sendTurn(s1.id, { text: 'initial', attachmentIds: [] });
    await container.orchestrator.waitForIdle(s1.id);

    const explicitDraft = await container.workflowRunService.createRun({
      workspaceId: workspace.id,
      templateId: tpl.id,
      goal: 'Explicit',
      mode: 'draft',
      seedSessionId: s1.id,
      summary: 'Pinned explicit draft summary',
      attachmentIds: [],
    });
    await container.workflowRunService.startDraftRun(explicitDraft.run.id);
    await waitFor(() => container.workflowRunRepo.findById(explicitDraft.run.id)?.status === 'completed');
    expect(seenKickoffs[0]).toContain('Pinned explicit draft summary');

    const { workspace: ws2, session: s2 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const placeholderDraft = await container.workflowRunService.createRun({
      workspaceId: ws2.id,
      templateId: tpl.id,
      goal: 'Placeholder',
      mode: 'draft',
      seedSessionId: s2.id,
      attachmentIds: [],
    });
    expect(placeholderDraft.run.nodeStates.n_plan?.summary).toContain('来自会话');
    await container.orchestrator.sendTurn(s2.id, { text: 'now produce summary', attachmentIds: [] });
    await container.orchestrator.waitForIdle(s2.id);

    await container.workflowRunService.startDraftRun(placeholderDraft.run.id);
    await waitFor(() => container.workflowRunRepo.findById(placeholderDraft.run.id)?.status === 'completed');
    expect(seenKickoffs[1]).toContain('Final assistant reply after draft');

    const { workspace: ws3, session: s3 } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    const renamedDraft = await container.workflowRunService.createRun({
      workspaceId: ws3.id,
      templateId: tpl.id,
      goal: 'Renamed',
      mode: 'draft',
      seedSessionId: s3.id,
      attachmentIds: [],
    });
    expect(renamedDraft.run.nodeStates.n_plan?.seedSummarySource).toBe('fallback');
    expect(renamedDraft.run.nodeStates.n_plan?.seedSnapshotTurnSeq).toBe(0);
    container.sessionRepo.setTitle(s3.id, '重命名后的会话', Date.now());

    await container.workflowRunService.startDraftRun(renamedDraft.run.id);
    await waitFor(() => container.workflowRunRepo.findById(renamedDraft.run.id)?.status === 'completed');
    expect(seenKickoffs[2]).toContain(buildSeedFallbackSummary('重命名后的会话'));
  });
});

describe('shouldRefreshDraftSeedSummary and isSeedFallbackSummary', () => {
  const makeTurn = (seq: number, createdAt: number): Turn => ({
    id: `turn_${seq}`,
    sessionId: 'ses_1',
    seq,
    userText: 'u',
    userAttachments: [],
    provider: 'antigravity',
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high',
    status: 'completed',
    items: [],
    createdAt,
  });

  it('matches only non-empty fallback placeholder summaries', () => {
    expect(isSeedFallbackSummary(buildSeedFallbackSummary('新会话'))).toBe(true);
    expect(isSeedFallbackSummary(buildSeedFallbackSummary('重命名后的会话'))).toBe(true);
    expect(isSeedFallbackSummary('来自会话「」的方案定稿')).toBe(false);
    expect(isSeedFallbackSummary('Pinned explicit draft summary')).toBe(false);
  });

  it('refreshes on same-millisecond new turn via turn seq rather than createdAt', () => {
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: {
          summary: 'Turn 1 summary',
          lastCompletedAt: 1000,
          seedSummarySource: 'turn',
          seedSnapshotTurnSeq: 1,
        },
        fresh: { latestTurn: makeTurn(2, 1000), summaryTurnSeq: 2 },
        hasExplicitStartSummary: false,
      }),
    ).toBe(true);
  });

  it('always refreshes fallback placeholder summaries regardless of title or turn timestamp', () => {
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: {
          summary: buildSeedFallbackSummary('新会话'),
          lastCompletedAt: 1000,
          seedSummarySource: 'fallback',
          seedSnapshotTurnSeq: 0,
        },
        fresh: { latestTurn: undefined, summaryTurnSeq: undefined },
        hasExplicitStartSummary: false,
      }),
    ).toBe(true);
  });

  it('preserves explicit summary when snapshot turn finishes, and refreshes only on newer assistant turn', () => {
    const explicitState = {
      summary: 'Pinned explicit draft summary',
      lastCompletedAt: 1000,
      seedSummarySource: 'explicit' as const,
      seedSnapshotTurnSeq: 2,
    };
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: explicitState,
        fresh: { latestTurn: makeTurn(2, 1005), summaryTurnSeq: 2 },
        hasExplicitStartSummary: false,
      }),
    ).toBe(false);
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: explicitState,
        fresh: { latestTurn: makeTurn(3, 1005), summaryTurnSeq: 2 },
        hasExplicitStartSummary: false,
      }),
    ).toBe(false);
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: explicitState,
        fresh: { latestTurn: makeTurn(3, 1000), summaryTurnSeq: 3 },
        hasExplicitStartSummary: false,
      }),
    ).toBe(true);
  });

  it('refreshes legacy node states with fallback summary text even without new metadata', () => {
    expect(
      shouldRefreshDraftSeedSummary({
        nodeState: {
          summary: buildSeedFallbackSummary('新会话'),
          lastCompletedAt: 1000,
        },
        fresh: { latestTurn: makeTurn(1, 1000), summaryTurnSeq: 1 },
        hasExplicitStartSummary: false,
      }),
    ).toBe(true);
  });
});
