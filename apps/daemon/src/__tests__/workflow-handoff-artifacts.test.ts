import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';

const TEST_TOKEN = 'tok-wf-handoff-artifacts';

async function callMcpTool(
  endpointUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
  id = 1,
): Promise<{ isError?: boolean; text: string }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const json = (await res.json()) as {
    result?: { isError?: boolean; content?: Array<{ text: string }> };
    error?: { message: string };
  };
  return {
    isError: json.result?.isError ?? Boolean(json.error),
    text: json.result?.content?.[0]?.text ?? json.error?.message ?? '',
  };
}

function createScriptedAdapter(
  onTurn: (ctx: {
    open: OpenProviderSessionInput;
    text: string;
    callTool: (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ isError?: boolean; text: string }>;
  }) => Promise<void>,
) {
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
        await onTurn({
          open,
          text: input.text,
          callTool: (name, args) =>
            callMcpTool(open.mcpEndpointUrl!, open.mcpBearerToken!, name, args),
        });
        q.push({ type: 'assistant_delta', itemId: 'm_done', delta: 'done' });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter, turnTexts };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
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

describe('Workflow complete_workflow_node artifactPaths registration', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(adapter: ProviderAdapter): Promise<{ container: DaemonContainer; tmp: string }> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-artpaths-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: adapter } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return { container, tmp };
  }

  async function startRun(
    container: DaemonContainer,
    graph: WorkflowTemplate['graph'],
  ): Promise<WorkflowRun> {
    const tplRes = await container.app.request(
      '/api/workflows',
      reqInit('POST', { name: 'Artifact Path Flow', description: '', graph }),
    );
    expect(tplRes.status).toBe(201);
    const { template } = (await tplRes.json()) as { template: WorkflowTemplate };
    const runRes = await container.app.request(
      '/api/workflow-runs',
      reqInit('POST', { templateId: template.id, goal: 'Verify artifactPaths', mode: 'start' }),
    );
    expect(runRes.status).toBe(201);
    const { run } = (await runRes.json()) as { run: WorkflowRun };
    return run;
  }

  const linearGraph: WorkflowTemplate['graph'] = {
    nodes: [
      { id: 'n_impl',
        kind: 'agent', title: 'Implement',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'Produce deliverables.',
      },
      { id: 'n_verify',
        kind: 'agent', title: 'Verify',
        mode: 'auto',
        reentry: 'new',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'Verify deliverables.',
      },
    ],
    edges: [
      {
        id: 'e_next',
        from: 'n_impl',
        to: 'n_verify',
        label: 'Next',
        maxTraversals: null,
        onLimitReached: 'pause',
      },
    ],
  };

  it('synchronously registers /tmp markdown and command-generated .mp4 before turn end and passes them to next node', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-out-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const reportPath = path.join(outDir, 'codex-summary.md');
    const videoPath = path.join(outDir, 'smoke-recording.mp4');
    await fs.writeFile(reportPath, '# Codex Summary\nAll green.\n', 'utf8');
    await fs.writeFile(videoPath, 'fake-mp4-bytes', 'utf8');

    const fake = createScriptedAdapter(async ({ open, callTool }) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        const res = await callTool('complete_workflow_node', {
          summary: '- Wrote /tmp report and mp4 recording',
          artifactPaths: [reportPath, videoPath],
        });
        expect(res.isError).toBe(false);
      } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
        const res = await callTool('complete_workflow_node', {
          summary: '- Verified both deliverables',
        });
        expect(res.isError).toBe(false);
      }
    });

    const { container } = await setup(fake.adapter);
    const initialRun = await startRun(container, linearGraph);
    await waitFor(() => container.workflowRunRepo.findById(initialRun.id)?.status === 'completed');

    const finalRun = container.workflowRunRepo.findById(initialRun.id)!;
    const wsArtifacts = container.artifactRepo.listByWorkspace(finalRun.workspaceId);
    const mdArt = wsArtifacts.find((a) => a.title === 'codex-summary.md');
    const mp4Art = wsArtifacts.find((a) => a.title === 'smoke-recording.mp4');
    expect(mdArt).toBeTruthy();
    expect(mdArt?.kind).toBe('markdown');
    expect(mdArt?.latestVersionId).toBeTruthy();
    expect(mp4Art).toBeTruthy();
    expect(mp4Art?.kind).toBe('video');
    expect(mp4Art?.latestVersionId).toBeTruthy();

    expect(finalRun.nodeStates.n_impl?.artifactIds).toContain(mdArt!.id);
    expect(finalRun.nodeStates.n_impl?.artifactIds).toContain(mp4Art!.id);

    const turnBindings = container.artifactRepo.listTurnBindingsByWorkspace(finalRun.workspaceId);
    expect(turnBindings.some((b) => b.artifactId === mdArt!.id)).toBe(true);
    expect(turnBindings.some((b) => b.artifactId === mp4Art!.id)).toBe(true);

    const s2 = finalRun.nodeStates.n_verify!.sessionIds[0]!;
    const node2Turn = fake.turnTexts.find((t) => t.sessionId === s2)!;
    expect(node2Turn.text).toContain('codex-summary.md');
    expect(node2Turn.text).toContain(mdArt!.sourcePath!);
    expect(node2Turn.text).toContain('smoke-recording.mp4');
    expect(node2Turn.text).toContain(mp4Art!.sourcePath!);
  });

  it('rejects missing or disallowed artifactPaths without advancing the workflow run', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-bad-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const secretEnv = path.join(outDir, 'secret.env');
    await fs.writeFile(secretEnv, 'KEY=VALUE', 'utf8');
    const missingMd = path.join(outDir, 'missing.md');
    const toolErrors: Array<{ isError?: boolean; text: string }> = [];

    const fake = createScriptedAdapter(async ({ open, callTool }) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        toolErrors.push(
          await callTool('complete_workflow_node', {
            summary: '- Attempt with secret.env',
            artifactPaths: [secretEnv],
          }),
        );
        toolErrors.push(
          await callTool('complete_workflow_node', {
            summary: '- Attempt with missing.md',
            artifactPaths: [missingMd],
          }),
        );
      }
    });

    const { container } = await setup(fake.adapter);
    const initialRun = await startRun(container, linearGraph);
    await waitFor(
      () => container.workflowRunRepo.findById(initialRun.id)?.status === 'stopped_without_handoff',
    );

    expect(toolErrors).toHaveLength(2);
    expect(toolErrors[0]?.isError).toBe(true);
    expect(toolErrors[1]?.isError).toBe(true);

    const stopped = container.workflowRunRepo.findById(initialRun.id)!;
    expect(stopped.currentNodeId).toBe('n_impl');
    expect(stopped.nodeStates.n_verify?.sessionIds).toEqual([]);
  });

  it('preserves immutable artifact versions when the same /tmp report is overwritten across rounds', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-ver-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const reportPath = path.join(outDir, 'round-report.md');
    let implRound = 0;
    let verifyRound = 0;

    const fake = createScriptedAdapter(async ({ open, callTool }) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        implRound += 1;
        await fs.writeFile(reportPath, `# Report v${implRound}\nRound ${implRound} body.\n`, 'utf8');
        const res = await callTool('complete_workflow_node', {
          edgeId: 'e_review',
          summary: `- Impl round ${implRound}`,
          artifactPaths: [reportPath],
        });
        expect(res.isError).toBe(false);
      } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
        verifyRound += 1;
        const res = await callTool(
          'complete_workflow_node',
          verifyRound === 1
            ? { edgeId: 'e_rework', summary: '- Request round 2' }
            : { edgeId: 'e_approve', summary: '- Approved round 2' },
        );
        expect(res.isError).toBe(false);
      } else if (open.systemPromptAppend?.includes('node_id: n_done')) {
        const res = await callTool('complete_workflow_node', { summary: '- Finalized' });
        expect(res.isError).toBe(false);
      }
    });

    const loopGraph: WorkflowTemplate['graph'] = {
      nodes: [
        ...linearGraph.nodes,
        { id: 'n_done',
          kind: 'agent', title: 'Done',
          mode: 'auto',
          reentry: 'new',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: 'Finalize workflow.',
        },
      ],
      edges: [
        {
          id: 'e_review',
          from: 'n_impl',
          to: 'n_verify',
          label: 'Review',
          maxTraversals: 2,
          onLimitReached: 'pause',
        },
        {
          id: 'e_rework',
          from: 'n_verify',
          to: 'n_impl',
          label: 'Rework',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_approve',
          from: 'n_verify',
          to: 'n_done',
          label: 'Approve',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    };

    const { container } = await setup(fake.adapter);
    const initialRun = await startRun(container, loopGraph);
    await waitFor(() => container.workflowRunRepo.findById(initialRun.id)?.status === 'completed');

    const finalRun = container.workflowRunRepo.findById(initialRun.id)!;
    const art = container.artifactRepo
      .listByWorkspace(finalRun.workspaceId)
      .find((a) => a.title === 'round-report.md')!;
    expect(art).toBeTruthy();

    const bindings = container.artifactRepo
      .listTurnBindingsByWorkspace(finalRun.workspaceId)
      .filter((b) => b.artifactId === art.id)
      .sort((a, b) => a.version.versionNum - b.version.versionNum);
    expect(bindings).toHaveLength(2);
    expect(bindings[0]?.version.versionNum).toBe(1);
    expect(bindings[1]?.version.versionNum).toBe(2);

    const v1 = container.artifactService.getStoredArtifactVersion(art.id, bindings[0]!.version.id);
    const v2 = container.artifactService.getStoredArtifactVersion(art.id, bindings[1]!.version.id);
    expect(await fs.readFile(v1.snapshotPath, 'utf8')).toContain('# Report v1');
    expect(await fs.readFile(v2.snapshotPath, 'utf8')).toContain('# Report v2');
  });

  it('scopes explicit handoff artifacts strictly to current round for reuse nodes and paused_limit add_round', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-latest-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const review1 = path.join(outDir, 'review-round-1.md');
    const review2 = path.join(outDir, 'review-round-2.md');
    const dev1 = path.join(outDir, 'dev-round-1.md');
    const dev2 = path.join(outDir, 'dev-round-2.md');
    await fs.writeFile(review1, '# R1\n', 'utf8');
    await fs.writeFile(review2, '# R2\n', 'utf8');
    await fs.writeFile(dev1, '# D1\n', 'utf8');
    await fs.writeFile(dev2, '# D2\n', 'utf8');

    let implRound = 0;
    let reviewRound = 0;
    const fake = createScriptedAdapter(async ({ open, callTool }) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        implRound += 1;
        await callTool('complete_workflow_node', {
          edgeId: 'e_review',
          summary: `- Dev R${implRound}`,
          artifactPaths: [implRound === 1 ? dev1 : dev2],
        });
      } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
        reviewRound += 1;
        await callTool(
          'complete_workflow_node',
          reviewRound <= 2
            ? {
                edgeId: 'e_rework',
                summary: `- Review R${reviewRound} reject`,
                artifactPaths: [reviewRound === 1 ? review1 : review2],
              }
            : { edgeId: 'e_approve', summary: '- Review approved' },
        );
      } else if (open.systemPromptAppend?.includes('node_id: n_done')) {
        await callTool('complete_workflow_node', { summary: '- Done' });
      }
    });

    const loopGraph: WorkflowTemplate['graph'] = {
      nodes: [
        ...linearGraph.nodes,
        {
          id: 'n_done',
          kind: 'agent',
          title: 'Done',
          mode: 'auto',
          reentry: 'new',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: 'Finish.',
        },
      ],
      edges: [
        { id: 'e_review', from: 'n_impl', to: 'n_verify', label: 'Review', maxTraversals: null, onLimitReached: 'pause' },
        { id: 'e_rework', from: 'n_verify', to: 'n_impl', label: 'Rework', maxTraversals: 1, onLimitReached: 'pause' },
        { id: 'e_approve', from: 'n_verify', to: 'n_done', label: 'Approve', maxTraversals: null, onLimitReached: 'pause' },
      ],
    };

    const { container } = await setup(fake.adapter);
    const initialRun = await startRun(container, loopGraph);
    await waitFor(() => container.workflowRunRepo.findById(initialRun.id)?.status === 'paused_limit');

    const paused = container.workflowRunRepo.findById(initialRun.id)!;
    const devSessionId = paused.nodeStates.n_impl!.sessionIds[0]!;
    const devTurnsBeforeAdd = fake.turnTexts.filter((t) => t.sessionId === devSessionId);
    const devR2Input = devTurnsBeforeAdd[1]!.text;
    expect(devR2Input).toContain('review-round-1.md');
    expect(devR2Input).not.toContain('dev-round-1.md');

    const verifyR2SessionId = paused.nodeStates.n_verify!.sessionIds[1]!;
    const verifyR2Input = fake.turnTexts.find((t) => t.sessionId === verifyR2SessionId)!.text;
    const handoffSectionR2 = verifyR2Input.split('[Workflow Run Context]')[0]!;
    expect(handoffSectionR2).toContain('dev-round-2.md');
    expect(handoffSectionR2).not.toContain('dev-round-1.md');

    // Also confirm paused n_verify archive retains R1+R2 while latestArtifactIds holds only R2
    expect(paused.nodeStates.n_verify!.artifactIds).toHaveLength(2);
    expect(paused.nodeStates.n_verify!.latestArtifactIds).toHaveLength(1);

    // Resolve paused_limit via add_round -> Dev R3 receives ONLY review-round-2.md in 交付产物
    const resolveRes = await container.app.request(
      `/api/workflow-runs/${initialRun.id}/resolve-limit`,
      reqInit('POST', { action: 'add_round' }),
    );
    expect(resolveRes.status).toBe(200);
    await waitFor(() => container.workflowRunRepo.findById(initialRun.id)?.status === 'completed');

    const devR3Input = fake.turnTexts.filter((t) => t.sessionId === devSessionId)[2]!.text;
    const devR3Handoff = devR3Input.split('[Workflow Run Context]')[0]!;
    expect(devR3Handoff).toContain('review-round-2.md');
    expect(devR3Handoff).not.toContain('review-round-1.md');
  });

  it('hands off only latest-turn deliverables when adopting a noisy seed session (25 images + 3 docs)', async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wf-seed-'));
    cleanups.push(() => fs.rm(outDir, { recursive: true, force: true }));
    const fake = createScriptedAdapter(async ({ open, callTool }) => {
      if (open.systemPromptAppend?.includes('node_id: n_impl')) {
        await callTool('complete_workflow_node', { summary: '- Implemented' });
      } else if (open.systemPromptAppend?.includes('node_id: n_verify')) {
        await callTool('complete_workflow_node', { summary: '- Verified' });
      }
    });
    const { container } = await setup(fake.adapter);
    const { workspace, session: seed } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });
    await fs.mkdir(workspace.sourcePath, { recursive: true });
    const now = Date.now();
    const oldTurn = container.turnRepo.insertTurn({
      id: 'trn_seed_old',
      sessionId: seed.id,
      seq: 1,
      userText: 'early exploration',
      userAttachments: [],
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
      status: 'completed',
      items: [],
      createdAt: now - 10_000,
      completedAt: now - 9_000,
    });
    const latestTurn = container.turnRepo.insertTurn({
      id: 'trn_seed_latest',
      sessionId: seed.id,
      seq: 2,
      userText: 'finalize design',
      userAttachments: [],
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
      status: 'completed',
      items: [],
      createdAt: now - 5_000,
      completedAt: now - 4_000,
    });

    // 25 old screenshots
    for (let i = 0; i < 25; i += 1) {
      const imgPath = path.join(outDir, `v5_debug_${i}.png`);
      await fs.writeFile(imgPath, `png-${i}`, 'utf8');
      await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: seed.id,
        turnId: oldTurn.id,
        filePath: imgPath,
      });
    }
    // 3 final docs in latest turn
    for (const name of ['design.md', 'journey.html', 'exceptions.html']) {
      const docPath = path.join(outDir, name);
      await fs.writeFile(docPath, `# ${name}\n`, 'utf8');
      await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: seed.id,
        turnId: latestTurn.id,
        filePath: docPath,
      });
    }

    const tplRes = await container.app.request(
      '/api/workflows',
      reqInit('POST', { name: 'Seed Flow', description: '', graph: linearGraph }),
    );
    const { template } = (await tplRes.json()) as { template: WorkflowTemplate };

    const adoptRes = await container.app.request(
      '/api/workflow-runs/adopt',
      reqInit('POST', {
        sessionId: seed.id,
        templateId: template.id,
        nodeId: 'n_impl',
        advanceAfterAdopt: true,
      }),
    );
    expect(adoptRes.status).toBe(201);
    const { run } = (await adoptRes.json()) as { run: WorkflowRun };
    expect(run.nodeStates.n_impl?.artifactIds).toHaveLength(28);
    expect(run.nodeStates.n_impl?.latestArtifactIds).toHaveLength(3);

    await waitFor(() => container.workflowRunRepo.findById(run.id)?.status === 'completed');
    const verifyTurn = fake.turnTexts.find(
      (t) => t.sessionId === container.workflowRunRepo.findById(run.id)!.nodeStates.n_verify!.sessionIds[0],
    )!;
    const handoffSection = verifyTurn.text.split('[Workflow Run Context]')[0]!;
    expect(handoffSection).toContain('design.md');
    expect(handoffSection).toContain('journey.html');
    expect(handoffSection).toContain('exceptions.html');
    expect(handoffSection).not.toContain('v5_debug_');
  });
});
