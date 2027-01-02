import { afterEach, describe, expect, it } from 'vitest';
import type { ProviderAdapter } from '../providers/types';
import {
  callMcpRpc,
  createAdapter,
  makeAgent,
  setupFormADaemon,
  waitFor,
} from './workflow-nested-form-a-helpers';

describe('Form A edge cases: background child symmetric resume', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  const setup = (adapter: ProviderAdapter) => setupFormADaemon(cleanups, adapter);

  it('resumes paused Form A suspendParent:false background child symmetrically without resuming unrelated Form B subflow', async () => {
    const { adapter } = createAdapter(async (open, text) => {
      if (text.includes('BG_COMPLETE_NOW')) {
        await callMcpRpc(open.mcpEndpointUrl!, open.mcpBearerToken!, 'complete_workflow_node', {
          summary: 'Background child finished.',
        });
      }
      return 'OK';
    });
    const container = await setup(adapter);
    const bgTpl = container.workflowTemplateService.createTemplate({
      name: 'BG Child',
      description: '',
      graph: { nodes: [makeAgent('b1', 'BG Step', 'manual')], edges: [] },
    });
    const formBTpl = container.workflowTemplateService.createTemplate({
      name: 'Form B Sub',
      description: '',
      graph: { nodes: [makeAgent('fb1', 'FB Step', 'manual')], edges: [] },
    });
    const parentTpl = container.workflowTemplateService.createTemplate({
      name: 'Parent With BG and Inactive Sub',
      description: '',
      graph: {
        nodes: [
          makeAgent('p1', 'Lead', 'manual'),
          { id: 'p_sub', kind: 'subworkflow', title: 'Inactive Sub', reentry: 'reuse', subTemplateId: formBTpl.id },
        ],
        edges: [
          { id: 'e_to_sub', from: 'p1', to: 'p_sub', label: 'next', maxTraversals: null, onLimitReached: 'pause' },
        ],
      },
    });
    const parentCreated = await container.workflowRunService.createRun({
      templateId: parentTpl.id,
      goal: 'parent bg test',
      mode: 'start',
      attachmentIds: [],
    });
    const parentSid = container.workflowRunRepo.findById(parentCreated.run.id)!.nodeStates.p1!.sessionIds[0]!;
    await waitFor(
      () => container.workflowRunRepo.findById(parentCreated.run.id)?.status === 'waiting_input',
      'parent waiting',
    );

    const bgChild = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: parentSid,
      workspaceId: parentCreated.workspace.id,
      sessionKind: 'workflow_node',
      templateId: bgTpl.id,
      goal: 'bg manual wait',
      suspendParent: false,
    });
    await waitFor(
      () => container.workflowRunRepo.findById(bgChild.childRun.id)?.status === 'waiting_input',
      'bg child waiting',
    );

    // Seed a paused historical Form B child on the non-current subworkflow node p_sub
    const now = Date.now();
    const formBChild = container.workflowRunRepo.insert({
      id: 'wfr_fb_hist_paused',
      workspaceId: parentCreated.workspace.id,
      templateId: formBTpl.id,
      seedSessionId: null,
      parentRunId: parentCreated.run.id,
      parentNodeId: 'p_sub',
      parentSessionId: null,
      depth: 1,
      roundInParent: 1,
      completedExitId: null,
      name: 'Historical Form B',
      goal: 'old subflow',
      status: 'paused',
      currentNodeId: 'fb1',
      graph: formBTpl.graph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: { fb1: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] } },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: false,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    const latestParent = container.workflowRunRepo.findById(parentCreated.run.id)!;
    container.workflowRunRepo.update({
      ...latestParent,
      nodeStates: {
        ...latestParent.nodeStates,
        p_sub: {
          ...latestParent.nodeStates.p_sub!,
          childRunIds: [formBChild.id],
        },
      },
    });

    await container.workflowRunService.pauseRunTree(parentCreated.run.id);
    expect(container.workflowRunRepo.findById(parentCreated.run.id)?.status).toBe('paused');
    expect(container.workflowRunRepo.findById(bgChild.childRun.id)?.status).toBe('paused');

    await container.workflowRunService.resumeRunTree(parentCreated.run.id);
    await waitFor(
      () => container.workflowRunRepo.findById(bgChild.childRun.id)?.status === 'waiting_input',
      'bg child resumed alongside parent',
    );
    expect(container.workflowRunRepo.findById(formBChild.id)?.status).toBe('paused');

    // Completing resumed background child unblocks a subsequent dispatch on the same node
    const bgSid = container.workflowRunRepo.findById(bgChild.childRun.id)!.nodeStates.b1!.sessionIds[0]!;
    await container.orchestrator.waitForIdle(bgSid);
    await container.orchestrator.sendTurn(bgSid, { text: 'BG_COMPLETE_NOW', attachmentIds: [] });
    await waitFor(
      () => container.workflowRunRepo.findById(bgChild.childRun.id)?.status === 'completed',
      'bg child completed',
    );
    await waitFor(
      () => container.workflowRunRepo.findById(parentCreated.run.id)?.status === 'waiting_input',
      'parent ready for next dispatch',
    );
    const secondBg = container.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
      callerSessionId: parentSid,
      workspaceId: parentCreated.workspace.id,
      sessionKind: 'workflow_node',
      templateId: bgTpl.id,
      goal: 'second bg after resume',
      suspendParent: false,
    });
    expect(secondBg.childRun.id).not.toBe(bgChild.childRun.id);
  });
});
