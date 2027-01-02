import type { Session, WorkflowRun, Workspace } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowCompassProps } from '@/features/workflows/compass/WorkflowCompass';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { INITIAL_WORKFLOW_STORE_STATE } from '@/store/workflowStoreTypes';

let capturedCompassProps: WorkflowCompassProps | undefined;
let capturedChatTopOverlayInset: boolean | undefined;

vi.mock('../ChatView', () => ({
  ChatView: (props: { readonly topOverlayInset?: boolean }) => {
    capturedChatTopOverlayInset = props.topOverlayInset;
    return <div data-mock-chat-view="" />;
  },
}));
vi.mock('../Composer', () => ({ Composer: () => <div data-mock-composer="" /> }));
vi.mock('@/features/sidechat/TabSideChatPanel', () => ({
  TabSideChatPanel: () => <div data-mock-side-chat="" />,
}));
vi.mock('@/features/workflows/WorkflowRunView', () => ({
  WorkflowRunView: ({ runId }: { readonly runId: string }) => (
    <div data-mock-workflow-run-view={runId} />
  ),
}));
vi.mock('@/features/workflows/compass/WorkflowCompass', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/workflows/compass/WorkflowCompass')>();
  return {
    ...actual,
    WorkflowCompass: (props: WorkflowCompassProps) => {
      capturedCompassProps = props;
      return <div data-mock-workflow-compass={props.mode} />;
    },
  };
});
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

import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { TabStage } from '../TabStage';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_free',
    activeSessionId: 'ses_node',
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

function makeRuns(): Record<string, WorkflowRun> {
  const root: WorkflowRun = {
    id: 'wfr_root',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Root Flow',
    goal: '',
    status: 'running',
    currentNodeId: 'n_sub',
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
  };
  const child: WorkflowRun = {
    ...root,
    id: 'wfr_child',
    parentRunId: 'wfr_root',
    parentNodeId: 'n_sub',
    depth: 1,
    name: 'Child Flow',
    currentNodeId: 'n_impl',
  };
  return { wfr_root: root, wfr_child: child };
}

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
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

afterEach(() => {
  capturedCompassProps = undefined;
  capturedChatTopOverlayInset = undefined;
  vi.restoreAllMocks();
  useWorkbenchStore.setState(initialState, true);
});

describe('TabStage node-chat WorkflowCompass integration', () => {
  it('omits WorkflowCompass for free primary sessions and active workflow run views', () => {
    const free = makeSession('ses_free');
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      workspacesById: { ws_1: makeWorkspace() },
      workspaceOrder: ['ws_1'],
      activeWorkspaceId: 'ws_1',
      sessionsById: { ses_free: free },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_free' },
      workflowRunsById: makeRuns(),
      activeWorkflowRunIdByWorkspace: { ws_1: null },
    });

    const freeHtml = renderToStaticMarkup(<TabStage />);
    expect(freeHtml).not.toContain('data-mock-workflow-compass');
    expect(capturedCompassProps).toBeUndefined();
    expect(capturedChatTopOverlayInset).toBe(false);

    useWorkbenchStore.setState({
      activeWorkflowRunIdByWorkspace: { ws_1: 'wfr_root' },
    });
    const runHtml = renderToStaticMarkup(<TabStage />);
    expect(runHtml).toContain('data-mock-workflow-run-view="wfr_root"');
    expect(runHtml).not.toContain('data-mock-workflow-compass');
    expect(capturedCompassProps).toBeUndefined();
  });

  it('mounts WorkflowCompass(mode="chat") with nested rootRunId, adjusts width for side chat, and wires real store actions', async () => {
    const nodeSes = makeSession('ses_node', {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_child:n_impl',
    });
    const siblingSes = makeSession('ses_sibling', {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_child:n_review',
      closedAt: 300,
    });
    const runs = makeRuns();
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    const advanceSpy = vi.spyOn(workflowApi, 'advanceRun').mockResolvedValue({
      run: { ...runs.wfr_child!, status: 'running' },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      workspacesById: { ws_1: makeWorkspace() },
      workspaceOrder: ['ws_1'],
      activeWorkspaceId: 'ws_1',
      sessionsById: { ses_node: nodeSes, ses_sibling: siblingSes },
      primarySessionIdsByWorkspace: { ws_1: [] },
      activeSessionIdByWorkspace: { ws_1: 'ses_node' },
      workflowRunsById: runs,
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      sideChatOpenBySession: { ses_node: true },
      sideChatWidth: 360,
    });

    const html = renderToStaticMarkup(<TabStage />);
    expect(html).toContain('data-mock-workflow-compass="chat"');
    expect(capturedCompassProps).toBeDefined();
    expect(capturedCompassProps!.rootRunId).toBe('wfr_root');
    expect(capturedCompassProps!.viewedRunId).toBe('wfr_child');
    expect(capturedCompassProps!.focusedNodeId).toBe('n_impl');
    expect(capturedCompassProps!.focusedSessionId).toBe('ses_node');
    // Default stageWidth is 1000, non-overlay side chat width 360 -> 640
    expect(capturedCompassProps!.containerWidth).toBe(640);
    expect(capturedChatTopOverlayInset).toBe(true);

    // onSelectNodeSession -> openWorkflowNodeSessionPreview (unpinned goes to preview slot)
    capturedCompassProps!.onSelectNodeSession('ses_sibling');
    await Promise.resolve();
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wfr_root']
        ?.previewSessionId,
    ).toBe('ses_sibling');
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_sibling');

    // onJumpToRun -> openWorkflowRunPath with full ancestry path
    capturedCompassProps!.onJumpToRun('wfr_child');
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wfr_root');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wfr_root',
      'wfr_child',
    ]);

    // onAdvanceRun -> advanceWorkflowRun
    capturedCompassProps!.onAdvanceRun?.('wfr_child', 'e_next');
    await Promise.resolve();
    expect(advanceSpy).toHaveBeenCalledWith('wfr_child', { edgeId: 'e_next' });
  });
});
