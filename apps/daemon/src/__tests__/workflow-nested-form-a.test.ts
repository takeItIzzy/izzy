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

const TEST_TOKEN = 'tok-nested-form-a';

async function callMcpRpc(endpointUrl: string, token: string, method: string, params: unknown) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await res.json()) as {
    result?: {
      isError?: boolean;
      content?: Array<{ text: string }>;
      structuredContent?: Record<string, unknown>;
    };
  };
}

async function waitFor(fn: () => boolean, label: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function createFakeAdapter(
  onTurn: (open: OpenProviderSessionInput, text: string) => Promise<string | void>,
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
      const open = openInputs.findLast(
        (o) => `prov_${o.productSessionId}` === handle.providerSessionId,
      )!;
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        try {
          const reply = (await onTurn(open, input.text)) ?? 'Done.';
          q.push({ type: 'assistant_delta', itemId: 'm1', delta: reply });
          q.push({ type: 'turn_completed' });
        } catch (err) {
          q.push({
            type: 'turn_failed',
            code: 'TURN_ERROR',
            message: err instanceof Error ? err.message : 'turn failed',
          });
        } finally {
          q.finish();
        }
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter, openInputs };
}

function makeAgent(id: string, title: string, mode: 'manual' | 'auto' = 'auto') {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode,
    reentry: 'reuse' as const,
    provider: 'antigravity' as const,
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high' as const,
    sop: `Execute ${title}`,
  };
}

describe('Form A dynamic subworkflow dispatch, suspend/wakeup & MessageOrigin', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-form-a-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return container;
  }

  it('dispatches subworkflow, suspends without stopped_without_handoff, enforces serial 409, allows interjection, and wakes parent with subworkflow_wakeup origin', async () => {
    let childRunId = '';
    let childStepSessionId = '';
    let duplicateDispatchError = '';
    let parentSessionId = '';
    let wakeupReceived = false;
    let releaseChildGate: (() => void) | null = null;
    const childGate = new Promise<void>((resolve) => {
      releaseChildGate = resolve;
    });

    const fake = createFakeAdapter(async (open, text) => {
      if (text.includes('INITIAL_DISPATCH')) {
        parentSessionId = open.productSessionId;
        const dispatched = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'workflow_manage',
          arguments: {
            action: 'dispatch_subworkflow',
            payload: {
              templateId: childTplId,
              goal: 'Build frontend step by step',
              suspendParent: true,
            },
          },
        });
        expect(dispatched.result?.isError).toBeUndefined();
        childRunId = (dispatched.result?.structuredContent?.childRun as WorkflowRun).id;

        // Serial lock: dispatching a second child while waiting MUST fail
        const dup = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'workflow_manage',
          arguments: {
            action: 'dispatch_subworkflow',
            payload: { templateId: childTplId, goal: 'Second concurrent child' },
          },
        });
        expect(dup.result?.isError).toBe(true);
        duplicateDispatchError = dup.result?.content?.[0]?.text ?? '';
        return 'Dispatched child subworkflow and suspended.';
      }
      if (text.includes('Build frontend step by step')) {
        childStepSessionId = open.productSessionId;
        await childGate;
        const done = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: 'UI implemented cleanly.' },
        });
        expect(done.result?.isError).toBeUndefined();
        return 'Child done.';
      }
      if (text.includes('[Subworkflow Wakeup]')) {
        wakeupReceived = true;
        const done = await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: 'Parent verified child output and finished.' },
        });
        expect(done.result?.isError).toBeUndefined();
        return 'Parent completed after wakeup.';
      }
      if (text.includes('USER_INTERJECTION')) {
        return 'Noted user note while suspended.';
      }
      return 'OK';
    });

    const container = await setup(fake.adapter);
    const childTpl: WorkflowTemplate = container.workflowTemplateService.createTemplate({
      name: 'Frontend Steps',
      description: '',
      graph: { nodes: [makeAgent('c1', 'UI', 'auto')], edges: [] },
    });
    const childTplId = childTpl.id;

    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Delivery Main',
      description: '',
      graph: { nodes: [makeAgent('n_dev', 'Dev Lead', 'auto')], edges: [] },
    });

    const created = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'INITIAL_DISPATCH',
      mode: 'start',
      attachmentIds: [],
    });
    const parentRunId = created.run.id;

    await waitFor(
      () =>
        Boolean(childRunId) &&
        Boolean(childStepSessionId) &&
        !container.orchestrator.isSessionRunning(parentSessionId),
      'parent suspended cleanly after dispatch',
    );

    expect(duplicateDispatchError).toContain('already has active subworkflow');
    const suspendedParent = container.workflowRunRepo.findById(parentRunId)!;
    expect(suspendedParent.status).toBe('running');
    expect(suspendedParent.nodeStates.n_dev?.status).toBe('waiting_subworkflow');
    expect(suspendedParent.nodeStates.n_dev?.waitingSubworkflowRunId).toBe(childRunId);

    const childRun = container.workflowRunRepo.findById(childRunId)!;
    expect(childRun.tabOpen).toBe(false);
    expect(childRun.parentRunId).toBe(parentRunId);
    expect(childRun.parentSessionId).toBe(parentSessionId);

    // Parent turn has durable workflow_run_ref item
    const parentTurns = container.turnRepo.listBySessionCursor(parentSessionId, undefined, 10).turns;
    expect(
      parentTurns[0]?.items.some((i) => i.type === 'workflow_run_ref' && i.runId === childRunId),
    ).toBe(true);

    // User interjection while suspended keeps waiting_subworkflow intact
    await container.orchestrator.sendTurn(parentSessionId, {
      text: 'USER_INTERJECTION',
      attachmentIds: [],
    });
    await container.orchestrator.waitForIdle(parentSessionId);
    const afterInterject = container.workflowRunRepo.findById(parentRunId)!;
    expect(afterInterject.status).toBe('running');
    expect(afterInterject.nodeStates.n_dev?.status).toBe('waiting_subworkflow');
    expect(afterInterject.nodeStates.n_dev?.waitingSubworkflowRunId).toBe(childRunId);

    // Release child -> completes -> wakes parent with subworkflow_wakeup origin -> parent finishes
    releaseChildGate!();
    await waitFor(() => wakeupReceived, 'parent wakeup turn triggered');
    await waitFor(
      () => container.workflowRunRepo.findById(parentRunId)?.status === 'completed',
      'parent completed after wakeup',
    );

    const allParentTurns = container.turnRepo.listBySessionCursor(parentSessionId, undefined, 10).turns;
    const wakeupTurn = allParentTurns.find((t) => t.origin?.kind === 'subworkflow_wakeup');
    expect(wakeupTurn?.origin).toMatchObject({
      kind: 'subworkflow_wakeup',
      childRunId,
      outcome: 'completed',
    });
  });

  it('persists butler_dispatch, session_message, and workflow_handoff origins on turns', async () => {
    const fake = createFakeAdapter(async (open, text) => {
      if (text.includes('HANDOFF_ME')) {
        await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'tools/call', {
          name: 'complete_workflow_node',
          arguments: { summary: 'Plan locked.' },
        });
      }
      return 'OK';
    });
    const container = await setup(fake.adapter);

    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    // 1. butler_dispatch
    await container.orchestrator.sendTurn(
      primary.id,
      { text: 'From butler', attachmentIds: [] },
      { origin: { kind: 'butler_dispatch', label: '管家派发' } },
    );
    await container.orchestrator.waitForIdle(primary.id);
    const t1 = container.turnRepo.listBySessionCursor(primary.id, undefined, 10).turns[0]!;
    expect(t1.origin).toEqual({ kind: 'butler_dispatch', label: '管家派发' });

    // 2. session_message via send_to_session MCP
    const sender = container.sessionRepo.insert({
      id: 'ses_sender_origin',
      workspaceId: workspace.id,
      kind: 'primary',
      title: 'Reviewer Session',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const conn = container.mcpBridge.issueSessionConnection(sender.id, workspace.id, 'primary')!;
    await callMcpRpc(container.mcpBridge.endpointUrl!, conn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: primary.id, message: 'Ping from sender', mode: 'wait' },
    });
    const afterMsg = container.turnRepo.listBySessionCursor(primary.id, undefined, 10).turns;
    const msgTurn = afterMsg.find((t) => t.userText === 'Ping from sender');
    expect(msgTurn?.origin).toMatchObject({
      kind: 'session_message',
      label: 'Reviewer Session',
      sourceSessionId: sender.id,
    });

    // 3. workflow_handoff
    const tpl = container.workflowTemplateService.createTemplate({
      name: 'Origin Flow',
      description: '',
      graph: {
        nodes: [makeAgent('n1', 'Plan', 'auto'), makeAgent('n2', 'Build', 'manual')],
        edges: [
          {
            id: 'e12',
            from: 'n1',
            to: 'n2',
            label: 'Proceed',
            maxTraversals: null,
            onLimitReached: 'pause',
          },
        ],
      },
    });
    const created = await container.workflowRunService.createRun({
      templateId: tpl.id,
      goal: 'HANDOFF_ME',
      mode: 'start',
      attachmentIds: [],
    });
    await waitFor(() => {
      const r = container.workflowRunRepo.findById(created.run.id);
      return Boolean(r?.nodeStates.n2?.sessionIds.length);
    }, 'n2 session created after handoff');
    const n2Sid = container.workflowRunRepo.findById(created.run.id)!.nodeStates.n2!.sessionIds[0]!;
    await waitFor(
      () => container.turnRepo.listBySessionCursor(n2Sid, undefined, 5).turns.length > 0,
      'n2 kickoff turn created',
    );
    const n2Turn = container.turnRepo.listBySessionCursor(n2Sid, undefined, 5).turns[0]!;
    expect(n2Turn.origin).toMatchObject({
      kind: 'workflow_handoff',
      label: 'Plan',
      sourceRunId: created.run.id,
      sourceNodeId: 'n1',
      edgeId: 'e12',
    });
  });
});
