import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ArtifactMeta,
  PendingUserInputRequest,
  Session,
  Turn,
  WorkflowRun,
  Workspace,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { TooltipProvider } from '@/components/ui/tooltip';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { INITIAL_WORKFLOW_STORE_STATE } from '@/store/workflowStoreTypes';
import type { WorkflowCompassProps } from '../compass/WorkflowCompass';
import type { WorkflowRuntimeStageProps } from '../stage/WorkflowRuntimeStage';

let capturedStageProps: WorkflowRuntimeStageProps | undefined;
let capturedCompassProps: WorkflowCompassProps | undefined;

vi.mock('../stage/WorkflowRuntimeStage', () => ({
  WorkflowRuntimeStage: (props: WorkflowRuntimeStageProps) => {
    capturedStageProps = props;
    return <div data-mock-runtime-stage={props.displayedRun.id} />;
  },
}));
vi.mock('../compass/WorkflowCompass', () => ({
  WorkflowCompass: (props: WorkflowCompassProps) => {
    capturedCompassProps = props;
    return <div data-mock-workflow-compass={props.mode} />;
  },
}));
vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowPeekActionBanner } from '../peek/WorkflowPeekActionBanner';
import { WorkflowPeekTurnList } from '../peek/WorkflowPeekTurnList';
import { WorkflowRunView } from '../WorkflowRunView';

const initialState = useWorkbenchStore.getState();

function makeWs(activeSessionId = 'ses_free'): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: activeSessionId,
    activeSessionId,
    title: 'WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/ws_1',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeRun(id = 'wfr_1', overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  const baseNode = {
    id: 'n1',
    kind: 'agent' as const,
    title: '验证节点',
    mode: 'manual' as const,
    reentry: 'reuse' as const,
    provider: 'antigravity' as const,
    modelId: 'claude-sonnet-4-6',
    thinkingLevel: 'high',
    sop: '执行回归',
  };
  return {
    id,
    workspaceId: 'ws_1',
    templateId: 'wf_tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '交付流程',
    goal: '',
    status: 'running',
    currentNodeId: 'n1',
    graph: { nodes: [baseNode], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: 'done',
        round: 1,
        sessionIds: ['ses_1'],
        artifactIds: ['art_1'],
        summary: 'done',
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
    ...overrides,
  };
}

function makeArtifact(): ArtifactMeta {
  return {
    id: 'art_1',
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    turnId: 'turn_1',
    kind: 'markdown',
    title: 'report.md',
    sourcePath: 'report.md',
    mimeType: 'text/markdown',
    sizeBytes: 120,
    latestVersionId: 'ver_1',
    rawUrl: '/api/artifacts/art_1/raw',
    createdAt: 100,
    updatedAt: 200,
  };
}

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'workflow_node',
    workflowNodeRunId: 'wfr_1:n1',
    title: id,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeTurn(sessionId: string, seq: number, overrides: Partial<Turn> = {}): Turn {
  return {
    id: `t_${sessionId}_${seq}`,
    sessionId,
    seq,
    userText: 'hi',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'running',
    items: [],
    createdAt: 100,
    ...overrides,
  };
}

function renderRunView(runId = 'wfr_1') {
  return renderToStaticMarkup(
    <TooltipProvider>
      <WorkflowRunView runId={runId} />
    </TooltipProvider>,
  );
}

describe('WorkflowRunView', () => {
  afterEach(() => {
    capturedStageProps = undefined;
    capturedCompassProps = undefined;
    vi.restoreAllMocks();
    useWorkbenchStore.setState(initialState, true);
  });

  it('opens node artifact chip in workflow drawer with node selected and returns to node inspector on close', () => {
    const contentSpy = vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: 'art_1',
      versionId: 'ver_1',
      kind: 'markdown',
      content: '# report',
      updatedAt: 200,
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      mainView: 'workspace',
      activeWorkspaceId: 'ws_1',
      workflowRunsById: { wfr_1: makeRun() },
      workflowRunStackByWorkspace: { ws_1: ['wfr_1'] },
      artifactsById: { art_1: makeArtifact() },
      artifactIdsByWorkspace: { ws_1: ['art_1'] },
      rightDrawerMode: 'closed',
      workflowInspectorTarget: null,
      workflowStackedArtifactId: null,
    });

    const html = renderRunView();
    expect(html).toContain('data-mock-runtime-stage="wfr_1"');
    expect(html).toContain('data-mock-workflow-compass="graph"');
    expect(html).not.toContain('data-confirm-terminate-run');

    expect(capturedStageProps?.onOpenArtifact).toBeTypeOf('function');
    capturedStageProps!.onOpenArtifact!('art_1', 'n1');

    const opened = useWorkbenchStore.getState();
    expect(opened.rightDrawerMode).toBe('workflow');
    expect(opened.workflowInspectorTarget).toEqual({ type: 'node', id: 'n1' });
    expect(opened.workflowStackedArtifactId).toBe('art_1');
    expect(contentSpy).toHaveBeenCalledWith('art_1', undefined);

    opened.closeWorkflowStackedArtifact();
    const returned = useWorkbenchStore.getState();
    expect(returned.workflowStackedArtifactId).toBeNull();
    expect(returned.workflowInspectorTarget).toEqual({ type: 'node', id: 'n1' });
    expect(returned.rightDrawerMode).toBe('workflow');
  });

  it('wires peek, inspector, nested navigation, preview expansion, and session_ref routing to store', async () => {
    const root = makeRun('wfr_1');
    const child = makeRun('wfr_child', {
      parentRunId: 'wfr_1',
      parentNodeId: 'n1',
      depth: 1,
      name: '子流',
    });
    const unpinnedNodeSes = makeSession('ses_1', { closedAt: 500 });
    const primarySes = makeSession('ses_free', { kind: 'primary', workflowNodeRunId: undefined });
    const sideSes = makeSession('ses_side', {
      kind: 'side',
      parentSessionId: 'ses_free',
      workflowNodeRunId: undefined,
    });

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: makeWs() });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      mainView: 'workspace',
      workspacesById: { ws_1: makeWs() },
      workspaceOrder: ['ws_1'],
      activeWorkspaceId: 'ws_1',
      workflowRunsById: { wfr_1: root, wfr_child: child },
      workflowRunStackByWorkspace: { ws_1: ['wfr_1'] },
      sessionsById: { ses_1: unpinnedNodeSes, ses_free: primarySes, ses_side: sideSes },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
    });

    renderRunView();
    capturedStageProps!.onOpenPeek('wfr_1', 'n1', 'ses_1');
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toEqual({
      rootRunId: 'wfr_1',
      runId: 'wfr_1',
      nodeId: 'n1',
      sessionId: 'ses_1',
    });

    capturedStageProps!.onSelectNode('n1');
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().workflowInspectorTarget).toEqual({
      type: 'node',
      id: 'n1',
    });
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('workflow');

    capturedStageProps!.onDrillIntoRun('wfr_child');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wfr_1',
      'wfr_child',
    ]);
    expect(useWorkbenchStore.getState().rememberedRunStackByRoot['wfr_1']).toEqual([
      'wfr_1',
      'wfr_child',
    ]);

    renderRunView();
    expect(capturedStageProps?.displayedRun.id).toBe('wfr_child');
    expect(capturedStageProps?.immediateParentRun?.id).toBe('wfr_1');
    capturedStageProps!.onFloatUpCommit();
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual(['wfr_1']);

    capturedCompassProps!.onJumpToRun('wfr_child');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wfr_1',
      'wfr_child',
    ]);

    capturedStageProps!.peekFeed.onExpandSession('ses_1');
    await Promise.resolve();
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wfr_1']?.previewSessionId,
    ).toBe('ses_1');

    capturedStageProps!.peekFeed.onOpenSession!('ses_side');
    await Promise.resolve();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_free');
  });

  it('routes peek message sending by live session status and wires user input and run lifecycle APIs', async () => {
    const run = makeRun('wfr_1', {
      status: 'error',
      errorMessage: 'boom',
      nodeStates: {
        n1: { status: 'error', round: 1, sessionIds: ['ses_idle'], artifactIds: [], summary: '' },
      },
    });
    const idleSes = makeSession('ses_idle', { status: 'idle' });
    const runningSes = makeSession('ses_run', { status: 'running' });
    const ws = makeWs('ses_idle');
    const sendTurnSpy = vi
      .spyOn(daemonClient, 'sendTurn')
      .mockResolvedValue({ workspace: ws, session: idleSes, turn: makeTurn('ses_idle', 1) });
    const enqueueSpy = vi
      .spyOn(daemonClient, 'enqueueMessage')
      .mockResolvedValue({ sessionId: 'ses_run', batches: [], paused: false });
    const resolveInputSpy = vi
      .spyOn(daemonClient, 'resolveUserInput')
      .mockResolvedValue({ ok: true, status: 'skipped', itemId: 'it_ui_1' });
    const advanceSpy = vi.spyOn(workflowApi, 'advanceRun').mockResolvedValue({ run });
    const limitSpy = vi.spyOn(workflowApi, 'resolveLimit').mockResolvedValue({ run });
    const resumeSessionSpy = vi.spyOn(daemonClient, 'resumeSession').mockResolvedValue({
      workspace: ws,
      session: idleSes,
      turn: makeTurn('ses_idle', 2, { userText: '' }),
    });
    const startSpy = vi.spyOn(workflowApi, 'startRun').mockResolvedValue({ run });
    const resumeRunSpy = vi.spyOn(workflowApi, 'resumeRun').mockResolvedValue({ run });
    const saveTplSpy = vi.spyOn(workflowApi, 'saveRunAsTemplate').mockResolvedValue({
      run,
      template: {
        id: 'tpl_new',
        name: 'Saved',
        description: '',
        graph: run.graph,
        createdAt: 100,
        updatedAt: 100,
      },
    });
    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      mainView: 'workspace',
      activeWorkspaceId: 'ws_1',
      workflowRunsById: { wfr_1: run },
      workflowRunStackByWorkspace: { ws_1: ['wfr_1'] },
      sessionsById: { ses_idle: idleSes, ses_run: runningSes },
    });

    const addNodeSpy = vi
      .spyOn(useWorkbenchStore.getState(), 'addWorkflowNode')
      .mockImplementation(() => {});

    renderRunView();
    expect(await capturedStageProps!.peekFeed.onSendMessage('ses_idle', 'hello', true)).toBe(true);
    expect(sendTurnSpy).toHaveBeenCalledWith(
      'ses_idle',
      expect.objectContaining({ text: 'hello' }),
    );
    expect(await capturedStageProps!.peekFeed.onSendMessage('ses_run', 'steer', false)).toBe(true);
    expect(enqueueSpy).toHaveBeenCalledWith('ses_run', expect.objectContaining({ text: 'steer' }));

    sendTurnSpy.mockRejectedValueOnce(new Error('offline'));
    expect(await capturedStageProps!.peekFeed.onSendMessage('ses_idle', 'retry', false)).toBe(
      false,
    );

    capturedStageProps!.peekFeed.onChangeUserInputAnswer!('req_1', 'q1', {
      selectedOptionIds: ['a'],
      customText: '',
    });
    expect(useWorkbenchStore.getState().userInputDraftsByRequestId['req_1']?.['q1']).toEqual({
      selectedOptionIds: ['a'],
      customText: '',
    });
    capturedStageProps!.peekFeed.onResolveUserInput!('ses_idle', 'req_1', 'skip');
    capturedStageProps!.peekFeed.onAdvanceRun!('wfr_1', 'e_next');
    capturedStageProps!.peekFeed.onResolveLimit!('wfr_1', 'add_round');
    capturedStageProps!.peekFeed.onRetryNode!('wfr_1');
    capturedStageProps!.peekFeed.onRetryLoadTurns!('ses_idle');
    capturedStageProps!.onStartDraftRun('wfr_1');
    capturedStageProps!.onTogglePause('wfr_1');
    capturedStageProps!.onSaveTemplate('wfr_1');
    capturedStageProps!.onAddNode();
    capturedStageProps!.onAddEdge();
    await Promise.resolve();

    expect(resolveInputSpy).toHaveBeenCalledWith('ses_idle', {
      requestId: 'req_1',
      action: 'skip',
    });
    expect(advanceSpy).toHaveBeenCalledWith('wfr_1', { edgeId: 'e_next' });
    expect(limitSpy).toHaveBeenCalledWith('wfr_1', { action: 'add_round' });
    expect(resumeSessionSpy).toHaveBeenCalledWith('ses_idle', {});
    expect(listTurnsSpy).toHaveBeenCalled();
    expect(startSpy).toHaveBeenCalledWith('wfr_1');
    expect(resumeRunSpy).toHaveBeenCalledWith('wfr_1');
    expect(saveTplSpy).toHaveBeenCalledWith('wfr_1');
    expect(addNodeSpy).toHaveBeenCalledWith('instance');
    expect(useWorkbenchStore.getState().addEdgeDialogScope).toBe('instance');
  });

  it('renders WorkflowPeekTurnList capsules and WorkflowPeekActionBanner attention states', () => {
    const turn = makeTurn('ses_1', 1, {
      userText: '开始检查',
      status: 'completed',
      items: [
        { id: 'i1', seq: 1, type: 'reasoning', text: '分析依赖' },
        {
          id: 'i2',
          seq: 2,
          type: 'tool_call',
          tool: { id: 'tc1', name: 'read', summary: '读文件', status: 'done' },
        },
        { id: 'i3', seq: 3, type: 'artifact_ref', artifactId: 'art_1' },
        { id: 'i4', seq: 4, type: 'assistant_text', text: '**完成验证**' },
      ],
    });
    const feedHtml = renderToStaticMarkup(
      <WorkflowPeekTurnList
        turns={[turn]}
        theme="light"
        artifactsById={{ art_1: makeArtifact() }}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(feedHtml).toContain('data-process-disclosure=""');
    expect(feedHtml).toContain('1 步执行');
    expect(feedHtml).toContain('aria-expanded="false"');
    expect(feedHtml).toContain('data-peek-capsule="artifact"');
    expect(feedHtml).toContain('完成验证');

    const pending: PendingUserInputRequest = {
      requestId: 'req_1',
      sessionId: 'ses_1',
      turnId: 't1',
      provider: 'codex',
      origin: 'codex_request_user_input',
      questions: [
        {
          id: 'q1',
          question: '选择目标环境',
          kind: 'single_select',
          required: true,
          allowCustomInput: false,
          options: [{ id: 'staging', label: 'Staging' }],
        },
      ],
      createdAt: 100,
    };
    const run = makeRun('wfr_1', { status: 'waiting_input', pendingQuestionPrompt: '确认发布？' });
    const bannerHtml = renderToStaticMarkup(
      <WorkflowPeekActionBanner
        run={run}
        node={run.graph.nodes[0]!}
        nodeState={run.nodeStates.n1}
        sessionId="ses_1"
        pendingUserInput={pending}
      />,
    );
    expect(bannerHtml).toContain('data-peek-action-banner="user_input"');
    expect(bannerHtml).toContain('选择目标环境');
  });
});
