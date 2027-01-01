import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ArtifactMeta,
  PendingUserInputRequest,
  Session,
  Task,
  Turn,
  WorkflowRun,
  Workspace,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '@/store/workflowStoreTypes';
import { MobileNodePeekSheet, resolvePeekDragOutcome } from '../MobileNodePeekSheet';
import { createMobileWorkflowRunActionHandlers } from '../useMobileWorkflowRunActions';

const initialState = useWorkbenchStore.getState();

function makeWs(activeSessionId = 'ses_free'): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: activeSessionId,
    activeSessionId,
    title: 'WS 1',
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

function makeRun(id = 'wfr_root', overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: 'tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '主交付流程',
    goal: '验证轻窥浮卡',
    status: 'running',
    currentNodeId: 'n1',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '核心开发',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e_next',
          from: 'n1',
          to: null,
          label: '完成',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: 'running',
        round: 2,
        summary: '',
        artifactIds: ['art_1'],
        sessionIds: ['ses_1'],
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

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'workflow_node',
    workflowNodeRunId: 'wfr_root:n1',
    title: `Session ${id}`,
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

function makeArtifact(): ArtifactMeta {
  return {
    id: 'art_1',
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    turnId: 't1',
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

function makeTask(): Task {
  return {
    id: 'tsk_1',
    title: '回归验收',
    description: '',
    status: 'in_progress',
    priority: 'medium',
    dueDate: null,
    workspaceIds: ['ws_1'],
    sortOrder: 0,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
  };
}

function makeTurn(sessionId: string, seq: number, overrides: Partial<Turn> = {}): Turn {
  return {
    id: `t_${sessionId}_${seq}`,
    sessionId,
    seq,
    userText: '开始执行',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    items: [],
    createdAt: 100,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileNodePeekSheet', () => {
  it('classifies drag handle displacement thresholds for expand, close, and snap', () => {
    expect(resolvePeekDragOutcome(-52)).toBe('expand');
    expect(resolvePeekDragOutcome(-80)).toBe('expand');
    expect(resolvePeekDragOutcome(-51)).toBe('snap');
    expect(resolvePeekDragOutcome(0)).toBe('snap');
    expect(resolvePeekDragOutcome(57)).toBe('snap');
    expect(resolvePeekDragOutcome(58)).toBe('close');
    expect(resolvePeekDragOutcome(96)).toBe('close');
  });

  it('renders 54% sheet geometry, header controls, turn capsules, and single-line input without model switcher', () => {
    const run = makeRun();
    const childRun = makeRun('wfr_child', {
      parentRunId: 'wfr_root',
      parentNodeId: 'n1',
      depth: 1,
    });
    const turn = makeTurn('ses_1', 1, {
      items: [
        { id: 'i1', seq: 1, type: 'reasoning', text: '分析模块边界' },
        {
          id: 'i2',
          seq: 2,
          type: 'tool_call',
          tool: { id: 'tc1', name: 'read', summary: '读文件', status: 'done' },
        },
        { id: 'i3', seq: 3, type: 'artifact_ref', artifactId: 'art_1' },
        { id: 'i4', seq: 4, type: 'task_ref', taskId: 'tsk_1', action: 'created' },
        { id: 'i5', seq: 5, type: 'workflow_run_ref', runId: 'wfr_child' },
        { id: 'i6', seq: 6, type: 'session_ref', sessionId: 'ses_other' },
        { id: 'i7', seq: 7, type: 'assistant_text', text: '**已完成校验**' },
      ],
    });

    const runningHtml = renderToStaticMarkup(
      <MobileNodePeekSheet
        rootRunId="wfr_root"
        run={run}
        node={run.graph.nodes[0]!}
        nodeState={run.nodeStates.n1}
        sessionId="ses_1"
        sessionStatus="running"
        turns={[turn]}
        theme="light"
        artifactsById={{ art_1: makeArtifact() }}
        tasksById={{ tsk_1: makeTask() }}
        workflowRunsById={{ wfr_root: run, wfr_child: childRun }}
        sessionsById={{
          ses_other: makeSession('ses_other', { kind: 'primary', title: '关联会话' }),
        }}
        onClose={vi.fn()}
        onExpandSession={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    expect(runningHtml).toContain('data-mobile-peek-sheet="n1"');
    expect(runningHtml).toContain('h-[54%] max-h-[452px] min-h-[276px]');
    expect(runningHtml).toContain('data-mobile-peek-handle=""');
    expect(runningHtml).toContain('data-peek-expand=""');
    expect(runningHtml).toContain('展开会话');
    expect(runningHtml).toContain('data-peek-close=""');
    expect(runningHtml).toContain('>R2<');
    expect(runningHtml).toContain('排队补充指令...');
    expect(runningHtml).not.toContain('gpt-6.3-astra');
    expect(runningHtml).toContain('data-peek-capsule="reasoning"');
    expect(runningHtml).toContain('data-peek-capsule="tool_call"');
    expect(runningHtml).toContain('data-peek-capsule="artifact"');
    expect(runningHtml).toContain('data-peek-capsule="task"');
    expect(runningHtml).toContain('data-peek-capsule="subworkflow"');
    expect(runningHtml).toContain('data-peek-capsule="session"');
    expect(runningHtml).toContain('已完成校验');

    const idleHtml = renderToStaticMarkup(
      <MobileNodePeekSheet
        rootRunId="wfr_root"
        run={run}
        node={run.graph.nodes[0]!}
        nodeState={{ ...run.nodeStates.n1!, status: 'done' }}
        sessionId="ses_1"
        sessionStatus="idle"
        turns={[]}
        isLoadingTurns
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{ wfr_root: run }}
        sessionsById={{}}
        onClose={vi.fn()}
        onExpandSession={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );
    expect(idleHtml).toContain('发送补充指令...');

    const errorHtml = renderToStaticMarkup(
      <MobileNodePeekSheet
        rootRunId="wfr_root"
        run={makeRun('wfr_root', { status: 'error', errorMessage: '网络超时' })}
        node={run.graph.nodes[0]!}
        nodeState={{ ...run.nodeStates.n1!, status: 'error' }}
        sessionId="ses_1"
        turns={[]}
        turnLoadError="读取失败"
        theme="light"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{ wfr_root: run }}
        sessionsById={{}}
        onClose={vi.fn()}
        onExpandSession={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );
    expect(errorHtml).toContain('读取失败');
  });

  it('renders WorkflowPeekActionBanner across user_input, stopped_without_handoff, paused_limit, and error', () => {
    const baseRun = makeRun();
    const pending: PendingUserInputRequest = {
      requestId: 'req_1',
      sessionId: 'ses_1',
      turnId: 't1',
      provider: 'codex',
      origin: 'codex_request_user_input',
      questions: [
        {
          id: 'q1',
          question: '选择环境',
          kind: 'single_select',
          required: true,
          allowCustomInput: false,
          options: [{ id: 'prod', label: 'Prod' }],
        },
      ],
      createdAt: 100,
    };
    const renderBanner = (
      run: WorkflowRun,
      status: WorkflowRun['nodeStates'][string]['status'],
      pui?: PendingUserInputRequest,
    ) =>
      renderToStaticMarkup(
        <MobileNodePeekSheet
          rootRunId={run.id}
          run={run}
          node={run.graph.nodes[0]!}
          nodeState={{ ...run.nodeStates.n1!, status }}
          sessionId="ses_1"
          turns={[]}
          theme="light"
          artifactsById={{}}
          tasksById={{}}
          workflowRunsById={{ [run.id]: run }}
          sessionsById={{}}
          pendingUserInput={pui}
          onClose={vi.fn()}
          onExpandSession={vi.fn()}
          onSendMessage={vi.fn()}
        />,
      );

    expect(
      renderBanner({ ...baseRun, status: 'waiting_input' }, 'waiting_input', pending),
    ).toContain('data-peek-action-banner="user_input"');
    expect(
      renderBanner({ ...baseRun, status: 'stopped_without_handoff' }, 'waiting_input'),
    ).toContain('data-peek-action-banner="stopped_without_handoff"');
    expect(
      renderBanner({ ...baseRun, status: 'paused_limit', limitEdgeId: 'e_next' }, 'waiting_input'),
    ).toContain('data-peek-action-banner="paused_limit"');
    expect(renderBanner({ ...baseRun, status: 'error', errorMessage: '失败' }, 'error')).toContain(
      'data-peek-action-banner="error"',
    );
  });

  it('wires peek send/enqueue, preview expand, close, user input, run lifecycle, and session routing to store', async () => {
    const root = makeRun('wfr_root', {
      status: 'error',
      errorMessage: 'boom',
      nodeStates: {
        n1: { status: 'error', round: 1, summary: '', artifactIds: [], sessionIds: ['ses_idle'] },
      },
    });
    const child = makeRun('wfr_child', {
      parentRunId: 'wfr_root',
      parentNodeId: 'n1',
      depth: 1,
      name: '子流',
    });
    const ws = makeWs('ses_free');
    const closedNodeSes = makeSession('ses_node_closed', { closedAt: 500 });
    const idleSes = makeSession('ses_idle', { status: 'idle' });
    const runningSes = makeSession('ses_run', { status: 'running' });
    const primarySes = makeSession('ses_free', { kind: 'primary', workflowNodeRunId: undefined });
    const sideSes = makeSession('ses_side', {
      kind: 'side',
      parentSessionId: 'ses_free',
      workflowNodeRunId: undefined,
    });
    const externalSes = makeSession('ses_ext', {
      workspaceId: 'ws_other',
      kind: 'primary',
      workflowNodeRunId: undefined,
    });

    const sendTurnSpy = vi
      .spyOn(daemonClient, 'sendTurn')
      .mockResolvedValue({ workspace: ws, session: idleSes, turn: makeTurn('ses_idle', 1) });
    const enqueueSpy = vi
      .spyOn(daemonClient, 'enqueueMessage')
      .mockResolvedValue({ sessionId: 'ses_run', batches: [], paused: false });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession');
    const resolveInputSpy = vi
      .spyOn(daemonClient, 'resolveUserInput')
      .mockResolvedValue({ ok: true, status: 'skipped', itemId: 'it_1' });
    const advanceSpy = vi.spyOn(workflowApi, 'advanceRun').mockResolvedValue({ run: root });
    const limitSpy = vi.spyOn(workflowApi, 'resolveLimit').mockResolvedValue({ run: root });
    const resumeSessionSpy = vi.spyOn(daemonClient, 'resumeSession').mockResolvedValue({
      workspace: ws,
      session: idleSes,
      turn: makeTurn('ses_idle', 2, { userText: '' }),
    });
    const listTurnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: ws });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      mainView: 'workspace',
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      activeWorkspaceId: 'ws_1',
      workflowRunsById: { wfr_root: root, wfr_child: child },
      workflowRunStackByWorkspace: { ws_1: ['wfr_root'] },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wfr_root', runId: 'wfr_root', nodeId: 'n1', sessionId: 'ses_idle' },
      },
      sessionsById: {
        ses_node_closed: closedNodeSes,
        ses_idle: idleSes,
        ses_run: runningSes,
        ses_free: primarySes,
        ses_side: sideSes,
        ses_ext: externalSes,
      },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
    });

    const onOpenSessionExternal = vi.fn();
    const onCloseCompass = vi.fn();
    const handlers = createMobileWorkflowRunActionHandlers({
      workspaceId: 'ws_1',
      rootRunId: 'wfr_root',
      depth: 0,
      onCloseCompass,
      onOpenSessionExternal,
    });

    expect(await handlers.handleSendMessage('ses_idle', 'follow up', true)).toBe(true);
    expect(sendTurnSpy).toHaveBeenCalledWith(
      'ses_idle',
      expect.objectContaining({ text: 'follow up' }),
    );
    expect(await handlers.handleSendMessage('ses_run', 'steer', false)).toBe(true);
    expect(enqueueSpy).toHaveBeenCalledWith('ses_run', expect.objectContaining({ text: 'steer' }));
    sendTurnSpy.mockRejectedValueOnce(new Error('offline'));
    expect(await handlers.handleSendMessage('ses_idle', 'retry', false)).toBe(false);

    handlers.handleClosePeek();
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();

    handlers.handleExpandSession('ses_node_closed');
    await Promise.resolve();
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wfr_root']
        ?.previewSessionId,
    ).toBe('ses_node_closed');

    handlers.handleChangeUserInputAnswer('req_1', 'q1', {
      selectedOptionIds: ['prod'],
      customText: '',
    });
    expect(useWorkbenchStore.getState().userInputDraftsByRequestId['req_1']?.['q1']).toEqual({
      selectedOptionIds: ['prod'],
      customText: '',
    });
    handlers.handleResolveUserInput('ses_idle', 'req_1', 'skip');
    handlers.handleAdvanceRun('wfr_root', 'e_next');
    handlers.handleResolveLimit('wfr_root', 'add_round');
    handlers.handleRetryNode('wfr_root');
    handlers.handleRetryLoadTurns('ses_idle');
    handlers.handleDrillIntoRun('wfr_child');
    expect(onCloseCompass).toHaveBeenCalled();
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wfr_root',
      'wfr_child',
    ]);

    handlers.handleOpenSession('ses_side');
    await Promise.resolve();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_free');

    handlers.handleOpenSession('ses_ext');
    expect(onOpenSessionExternal).toHaveBeenCalledWith('ws_other', 'ses_ext');

    expect(resolveInputSpy).toHaveBeenCalledWith('ses_idle', {
      requestId: 'req_1',
      action: 'skip',
    });
    expect(advanceSpy).toHaveBeenCalledWith('wfr_root', { edgeId: 'e_next' });
    expect(limitSpy).toHaveBeenCalledWith('wfr_root', { action: 'add_round' });
    expect(resumeSessionSpy).toHaveBeenCalledWith('ses_idle', {});
    expect(listTurnsSpy).toHaveBeenCalled();
  });
});
