import type { ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderAdapter } from '../providers/types';
import {
  callMcpRpc,
  createAdapter,
  makeAgent,
  setupFormADaemon,
  waitFor,
} from './workflow-nested-form-a-helpers';

describe('Form A edge cases: primary wakeups, cascade resume, idempotency, depth preflight, serial lock, kickoff failure', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  const setup = (adapter: ProviderAdapter) => setupFormADaemon(cleanups, adapter);

  it('wakes primary session on normal completion and on limit-exit branch', async () => {
    const wakeups: string[] = [];
    const { adapter } = createAdapter(async (open, text) => {
      if (text.includes('CHILD_COMPLETE_NOW')) {
        await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'complete_workflow_node', {
          summary: 'Primary child completed.',
        });
      }
      if (text.includes('[Subworkflow Wakeup]')) {
        wakeups.push(text);
      }
      return 'OK';
    });
    const container = await setup(adapter);
    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    const normalTpl = container.workflowTemplateService.createTemplate({
      name: 'Primary Normal',
      description: '',
      graph: { nodes: [makeAgent('c1', 'Worker', 'auto')], edges: [] },
    });

    // 1. Normal completion wakes primary
    const d1 = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: primary.id,
      workspaceId: workspace.id,
      sessionKind: 'primary',
      templateId: normalTpl.id,
      goal: 'CHILD_COMPLETE_NOW',
      suspendParent: true,
    });
    await waitFor(() => wakeups.length === 1, 'primary wakeup after normal completion');
    expect(wakeups[0]).toContain('Primary child completed.');
    expect(container.workflowRunRepo.findById(d1.childRun.id)?.status).toBe('completed');

    // 2. Limit-exit branch wakes primary
    const exitTpl = container.workflowTemplateService.createTemplate({
      name: 'Primary Limit Exit',
      description: '',
      graph: {
        nodes: [makeAgent('n1', 'Dev', 'manual'), makeAgent('n2', 'Review', 'manual')],
        exits: [{ id: 'exit_force', label: '强制放行' }],
        edges: [
          { id: 'e_fwd', from: 'n1', to: 'n2', label: '送审', maxTraversals: null, onLimitReached: 'pause' },
          { id: 'e_loop', from: 'n2', to: 'n1', label: '返工', maxTraversals: 1, onLimitReached: 'pause' },
          { id: 'e_exit', from: 'n2', to: null, targetExitId: 'exit_force', label: '强制放行', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const d2 = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: primary.id,
      workspaceId: workspace.id,
      sessionKind: 'primary',
      templateId: exitTpl.id,
      goal: 'limit branch test',
      suspendParent: true,
    });
    await waitFor(
      () => container.workflowRunRepo.findById(d2.childRun.id)?.status === 'waiting_input',
      'd2 waiting_input',
    );
    const child2 = container.workflowRunRepo.findById(d2.childRun.id)!;
    container.workflowRunRepo.update({
      ...child2,
      status: 'paused_limit',
      currentNodeId: 'n2',
      limitEdgeId: 'e_loop',
      edgeTraversals: { ...child2.edgeTraversals, e_loop: 1 },
      nodeStates: {
        ...child2.nodeStates,
        n2: { status: 'waiting_input', round: 1, summary: 'Forced exit summary', artifactIds: [], sessionIds: [] },
      },
    });
    await container.workflowRunService.resolveLimitTree(child2.id, {
      action: 'branch',
      branchEdgeId: 'e_exit',
    });
    await waitFor(() => wakeups.length === 2, 'primary wakeup after limit exit');
    expect(wakeups[1]).toContain('强制放行');

    // Terminating an already-completed primary child does NOT wake primary twice
    const d3 = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: primary.id,
      workspaceId: workspace.id,
      sessionKind: 'primary',
      templateId: normalTpl.id,
      goal: 'CHILD_COMPLETE_NOW',
      suspendParent: true,
    });
    await waitFor(
      () => container.workflowRunRepo.findById(d3.childRun.id)?.status === 'completed',
      'd3 settled',
    );
    const settledCount = wakeups.length;
    await container.workflowRunService.terminateRunTree(d3.childRun.id);
    await new Promise((r) => setTimeout(r, 80));
    expect(wakeups.length).toBe(settledCount);
  });

  it('descends into paused Form A child on resumeTree, avoids duplicate wakeup after failure+terminate, and clears wait on terminate', async () => {
    const { adapter } = createAdapter(async (_open, text) => {
      if (text.includes('FAIL_CHILD')) {
        throw new Error('child exploded');
      }
      return 'OK';
    });
    const container = await setup(adapter);

    const childTpl = container.workflowTemplateService.createTemplate({
      name: 'Manual Child',
      description: '',
      graph: { nodes: [makeAgent('c1', 'Step', 'manual')], edges: [] },
    });
    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent',
      description: '',
      graph: { nodes: [makeAgent('p1', 'Lead', 'manual')], edges: [] },
    });
    const parentCreated = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'parent goal',
      mode: 'start',
      attachmentIds: [],
    });
    const parentSid = container.workflowRunRepo.findById(parentCreated.run.id)!.nodeStates.p1!.sessionIds[0]!;
    await waitFor(
      () => container.workflowRunRepo.findById(parentCreated.run.id)?.status === 'waiting_input',
      'parent manual waiting',
    );

    // 1. Pause & resume descends into paused Form A child without waking parent
    const dispatched = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: parentSid,
      workspaceId: parentCreated.workspace.id,
      sessionKind: 'workflow_node',
      templateId: childTpl.id,
      goal: 'child manual',
      suspendParent: true,
    });
    await waitFor(
      () => container.workflowRunRepo.findById(dispatched.childRun.id)?.status === 'waiting_input',
      'child waiting',
    );
    await container.workflowRunService.pauseRunTree(parentCreated.run.id);
    expect(container.workflowRunRepo.findById(parentCreated.run.id)?.status).toBe('paused');
    expect(container.workflowRunRepo.findById(dispatched.childRun.id)?.status).toBe('paused');

    await container.workflowRunService.resumeRunTree(parentCreated.run.id);
    await waitFor(
      () => container.workflowRunRepo.findById(dispatched.childRun.id)?.status === 'waiting_input',
      'child resumed cleanly',
    );
    const parentAfterResume = container.workflowRunRepo.findById(parentCreated.run.id)!;
    expect(parentAfterResume.nodeStates.p1?.waitingSubworkflowRunId).toBe(dispatched.childRun.id);
    expect(parentAfterResume.nodeStates.p1?.status).toBe('waiting_subworkflow');

    // Terminate clears waitingSubworkflowRunId and waiting_subworkflow status
    await container.workflowRunService.terminateRunTree(parentCreated.run.id);
    const parentAfterTerminate = container.workflowRunRepo.findById(parentCreated.run.id)!;
    expect(parentAfterTerminate.status).toBe('completed');
    expect(parentAfterTerminate.nodeStates.p1?.waitingSubworkflowRunId).toBeNull();
    expect(parentAfterTerminate.nodeStates.p1?.status).toBe('done');

    // 2. Failed child wakes parent once; later terminating child does NOT wake parent again
    const parent2 = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'parent2',
      mode: 'start',
      attachmentIds: [],
    });
    const parent2Sid = container.workflowRunRepo.findById(parent2.run.id)!.nodeStates.p1!.sessionIds[0]!;
    await waitFor(
      () => container.workflowRunRepo.findById(parent2.run.id)?.status === 'waiting_input',
      'parent2 waiting',
    );
    const failingChild = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: parent2Sid,
      workspaceId: parent2.workspace.id,
      sessionKind: 'workflow_node',
      templateId: childTpl.id,
      goal: 'FAIL_CHILD',
      suspendParent: true,
    });
    await waitFor(
      () =>
        container.turnRepo
          .listBySessionCursor(parent2Sid, undefined, 20)
          .turns.some((t) => t.origin?.kind === 'subworkflow_wakeup'),
      'parent2 woken once on failure',
    );
    const countWakeups = () =>
      container.turnRepo
        .listBySessionCursor(parent2Sid, undefined, 20)
        .turns.filter((t) => t.origin?.kind === 'subworkflow_wakeup').length;
    expect(countWakeups()).toBe(1);

    await container.workflowRunService.terminateRunTree(failingChild.childRun.id);
    await new Promise((r) => setTimeout(r, 80));
    expect(countWakeups()).toBe(1);
  });

  it('rejects depth=1 dispatching 2-level template before DB insert/WS broadcast, enforces non-suspended serial lock, and wakes parent on kickoff failure', async () => {
    const { adapter } = createAdapter(async () => 'OK', {
      failOpenForNode: (prompt) => prompt.includes('node_id: n_boom'),
    });
    const container = await setup(adapter);
    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));

    const leafTpl = container.workflowTemplateService.createTemplate({
      name: 'Leaf',
      description: '',
      graph: { nodes: [makeAgent('l1', 'Leaf')], edges: [] },
    });
    const twoLevelTpl = container.workflowTemplateService.createTemplate({
      name: 'Two Level',
      description: '',
      graph: {
        nodes: [{ id: 's1', kind: 'subworkflow', title: 'Sub', reentry: 'reuse', subTemplateId: leafTpl.id }],
        edges: [],
      },
    });
    const midTpl = container.workflowTemplateService.createTemplate({
      name: 'Mid',
      description: '',
      graph: { nodes: [makeAgent('m1', 'Mid Agent', 'manual')], edges: [] },
    });
    const rootTpl = container.workflowTemplateService.createTemplate({
      name: 'Root',
      description: '',
      graph: {
        nodes: [{ id: 'r_sub', kind: 'subworkflow', title: 'Enter Mid', reentry: 'reuse', subTemplateId: midTpl.id }],
        edges: [],
      },
    });

    const created = await container.workflowRunService.createRun({
      templateId: rootTpl.id,
      goal: 'root',
      mode: 'start',
      attachmentIds: [],
    });
    const midRunId = created.run.nodeStates.r_sub!.childRunIds![0]!;
    await waitFor(
      () => container.workflowRunRepo.findById(midRunId)?.status === 'waiting_input',
      'mid run waiting',
    );
    const midSid = container.workflowRunRepo.findById(midRunId)!.nodeStates.m1!.sessionIds[0]!;
    const runsBefore = container.workflowRunRepo.listAll().length;
    events.length = 0;

    // depth=1 dispatching 2-level template MUST fail with WORKFLOW_MAX_DEPTH_EXCEEDED before any write/WS
    expect(() =>
      container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
        callerSessionId: midSid,
        workspaceId: created.workspace.id,
        sessionKind: 'workflow_node',
        templateId: twoLevelTpl.id,
        goal: 'too deep',
        suspendParent: true,
      }),
    ).toThrow(/cannot exceed 3/i);
    expect(container.workflowRunRepo.listAll()).toHaveLength(runsBefore);
    expect(events).toHaveLength(0);

    // suspendParent: false active child still blocks second concurrent dispatch with 409
    const nonSuspended = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: midSid,
      workspaceId: created.workspace.id,
      sessionKind: 'workflow_node',
      templateId: leafTpl.id,
      goal: 'first non-suspended',
      suspendParent: false,
    });
    expect(() =>
      container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
        callerSessionId: midSid,
        workspaceId: created.workspace.id,
        sessionKind: 'workflow_node',
        templateId: leafTpl.id,
        goal: 'second concurrent',
        suspendParent: false,
      }),
    ).toThrow(/already has active subworkflow/i);
    await container.workflowRunService.terminateRunTree(nonSuspended.childRun.id);

    // Kickoff async failure (openSession throws) marks child error and wakes suspended Form A parent
    const boomTpl = container.workflowTemplateService.createTemplate({
      name: 'Boom Child',
      description: '',
      graph: { nodes: [makeAgent('n_boom', 'Boom', 'auto')], edges: [] },
    });
    const boomChild = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: midSid,
      workspaceId: created.workspace.id,
      sessionKind: 'workflow_node',
      templateId: boomTpl.id,
      goal: 'trigger kickoff failure',
      suspendParent: true,
    });
    await waitFor(
      () => container.workflowRunRepo.findById(boomChild.childRun.id)?.status === 'error',
      'boom child error',
    );
    await waitFor(
      () =>
        container.turnRepo
          .listBySessionCursor(midSid, undefined, 20)
          .turns.some(
            (t) =>
              t.origin?.kind === 'subworkflow_wakeup' &&
              t.origin.childRunId === boomChild.childRun.id &&
              t.origin.outcome === 'error',
          ),
      'parent woken on kickoff failure',
    );
  });

  it('wakes primary again after error via resumeTree or resumeSession, while deduping terminate', async () => {
    const attempts = new Map<string, number>();
    const { adapter } = createAdapter(async (open, text) => {
      if (text.includes('FLAKY_PRIMARY_CHILD') || text === '继续') {
        const n = (attempts.get(open.productSessionId) ?? 0) + 1;
        attempts.set(open.productSessionId, n);
        if (n === 1) throw new Error('transient boom');
        await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'complete_workflow_node', { summary: 'Recovered.' });
      }
      return 'OK';
    });
    const container = await setup(adapter);
    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null, provider: 'antigravity', modelId: 'claude-sonnet-4-6', thinkingLevel: 'high',
    });
    const tpl = container.workflowTemplateService.createTemplate({ name: 'Retryable Child', description: '', graph: { nodes: [makeAgent('c1', 'Worker', 'auto')], edges: [] } });
    for (const mode of ['resumeTree', 'resumeSession'] as const) {
      const d = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
        callerSessionId: primary.id, workspaceId: workspace.id, sessionKind: 'primary', templateId: tpl.id, goal: `FLAKY_PRIMARY_CHILD_${mode}`, suspendParent: true,
      });
      const wakeups = () => container.turnRepo.listBySessionCursor(primary.id, undefined, 20).turns.filter((t) => t.origin?.kind === 'subworkflow_wakeup' && t.origin.childRunId === d.childRun.id);
      await waitFor(() => wakeups().some((t) => t.origin?.kind === 'subworkflow_wakeup' && t.origin.outcome === 'error'), `${mode} error`);
      const sid = container.workflowRunRepo.findById(d.childRun.id)!.nodeStates.c1!.sessionIds[0]!;
      if (mode === 'resumeTree') await container.workflowRunService.resumeRunTree(d.childRun.id);
      else { await container.orchestrator.waitForIdle(sid); await container.orchestrator.resumeSession(sid); }
      await waitFor(() => wakeups().some((t) => t.origin?.kind === 'subworkflow_wakeup' && t.origin.outcome === 'completed'), `${mode} done`);
      expect(wakeups()).toHaveLength(2);
      await container.workflowRunService.terminateRunTree(d.childRun.id);
      await new Promise((r) => setTimeout(r, 80));
      expect(wakeups()).toHaveLength(2);
      await container.orchestrator.waitForIdle(primary.id);
    }
  });

});
