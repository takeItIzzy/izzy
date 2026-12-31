import type { ComponentProps, MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Session, Task, Turn, WorkflowRun, WorkflowTemplate, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  buttonClicks: new Map<string, (e: MouseEvent<HTMLButtonElement>) => void>(),
}));

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mock = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mock };
});

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/button')>();
  const extractText = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(extractText).join('');
    if (node && typeof node === 'object' && 'props' in node) {
      return extractText((node as { props?: { children?: unknown } }).props?.children);
    }
    return '';
  };
  return {
    ...actual,
    Button: (props: ComponentProps<typeof actual.Button>) => {
      const label = extractText(props.children).trim();
      if (label && props.onClick) {
        captured.buttonClicks.set(label, props.onClick);
      }
      return <actual.Button {...props} />;
    },
  };
});

import { TooltipProvider } from '@/components/ui/tooltip';
import { MessageTurn } from '@/features/chat/MessageTurn';
import { MobileSideChatSheet } from '@/features/mobile/chat/MobileSideChatSheet';
import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { DesktopNavigationProvider } from '@/features/navigation/DesktopNavigationProvider';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const fakeClickEvent = {
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
} as unknown as MouseEvent<HTMLButtonElement>;

const WORKSPACE: Workspace = {
  id: 'ws_1',
  directoryId: null,
  primarySessionId: 'ses_1',
  activeSessionId: 'ses_1',
  title: 'Workspace 1',
  kind: 'scratch',
  status: 'active',
  sourcePath: '/repo/ws_1',
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 100,
  createdAt: 100,
};

const PRIMARY_SES: Session = {
  id: 'ses_1',
  workspaceId: 'ws_1',
  kind: 'primary',
  title: 'Main',
  provider: 'codex',
  providerLocked: true,
  modelId: 'gpt-6.3-astra',
  thinkingLevel: 'high',
  status: 'idle',
  turnCount: 1,
  openedAt: 100,
  createdAt: 100,
  updatedAt: 100,
};

const SIDE_SES: Session = {
  ...PRIMARY_SES,
  id: 'ses_side',
  kind: 'side',
  parentSessionId: 'ses_1',
  title: 'Side',
};

const TASK: Task = {
  id: 'tsk_1',
  title: 'Fix Mention Pills',
  description: '',
  status: 'in_progress',
  priority: 'high',
  dueDate: null,
  workspaceIds: ['ws_1'],
  sortOrder: 1000,
  createdAt: 100,
  updatedAt: 200,
  archivedAt: null,
};

const WORKFLOW_TPL: WorkflowTemplate = {
  id: 'wf_1',
  name: 'Ship Flow',
  description: '',
  graph: { nodes: [], edges: [], exits: [] },
  createdAt: 100,
  updatedAt: 200,
};

const WORKFLOW_RUN: WorkflowRun = {
  id: 'wfr_1',
  workspaceId: 'ws_1',
  templateId: 'wf_1',
  seedSessionId: null,
  parentRunId: null,
  parentNodeId: null,
  parentSessionId: null,
  depth: 0,
  roundInParent: null,
  completedExitId: null,
  name: 'Release Run',
  goal: 'Ship it',
  graph: { nodes: [], edges: [], exits: [] },
  status: 'running',
  currentNodeId: null,
  nodeStates: {},
  edgeTraversals: {},
  lastTraversedEdgeId: null,
  limitEdgeId: null,
  errorMessage: null,
  pendingQuestionPrompt: null,
  tabOpen: true,
  createdAt: 100,
  updatedAt: 200,
  completedAt: null,
};

const MENTION_TEXT = 'Check @[task:tsk_1] @[workflow_run:wfr_1] @[workflow:wf_1]';

function makeTurn(id: string, sessionId: string, withSteer = false): Turn {
  return {
    id,
    sessionId,
    seq: 1,
    userText: MENTION_TEXT,
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    items: withSteer
      ? [{ id: 'st_1', seq: 1, type: 'user_steer', text: MENTION_TEXT, attachments: [] }]
      : [],
    createdAt: 1,
    completedAt: 2,
  };
}

describe('Mention pill navigation via WorkbenchNavigationContext', () => {
  const initialState = useWorkbenchStore.getState();

  beforeEach(() => {
    captured.buttonClicks.clear();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      daemonStatus: 'ready',
      mainView: 'workspace',
      rightDrawerMode: 'closed',
      activeWorkspaceId: 'ws_1',
      workspacesById: { ws_1: WORKSPACE },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: PRIMARY_SES, ses_side: SIDE_SES },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      sideSessionIdsByParent: { ses_1: ['ses_side'] },
      activeSideSessionByParent: { ses_1: 'ses_side' },
      tasksById: { tsk_1: TASK },
      taskOrder: ['tsk_1'],
      workflowsById: { wf_1: WORKFLOW_TPL },
      workflowOrder: ['wf_1'],
      workflowRunsById: { wfr_1: WORKFLOW_RUN },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState(initialState, true);
  });

  it('routes @task, @workflow_run, and @workflow pills in mobile MessageTurn (including user_steer) without touching desktop state', () => {
    const onOpenTask = vi.fn();
    const onOpenWorkflowRun = vi.fn();
    const onOpenWorkflowTemplate = vi.fn();

    renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_1'}
          onOpenArtifactPreview={vi.fn()}
          onOpenLocalFilePreview={vi.fn()}
          onOpenWorkspace={vi.fn()}
          onOpenWorkflowRun={onOpenWorkflowRun}
          onOpenWorkflowTemplate={onOpenWorkflowTemplate}
          onOpenButler={vi.fn()}
          onOpenBrowser={vi.fn()}
          onOpenTask={onOpenTask}
        >
          <MessageTurn turn={makeTurn('trn_1', 'ses_1', true)} compact mobile />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );

    captured.buttonClicks.get('Fix Mention Pills')?.(fakeClickEvent);
    captured.buttonClicks.get('Release Run')?.(fakeClickEvent);
    captured.buttonClicks.get('Ship Flow')?.(fakeClickEvent);

    expect(onOpenTask).toHaveBeenCalledWith('tsk_1');
    expect(onOpenWorkflowRun).toHaveBeenCalledWith('ws_1', 'wfr_1');
    expect(onOpenWorkflowTemplate).toHaveBeenCalledWith('wf_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().mainView).toBe('workspace');
  });

  it('closes MobileSideChatSheet before delegating mention pill navigation', () => {
    const order: string[] = [];
    useWorkbenchStore.setState({
      turnsBySession: { ses_side: [makeTurn('trn_side', 'ses_side')] },
    });

    renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_1'}
          onOpenArtifactPreview={vi.fn()}
          onOpenLocalFilePreview={vi.fn()}
          onOpenWorkspace={vi.fn()}
          onOpenWorkflowRun={() => order.push('openWorkflowRun')}
          onOpenWorkflowTemplate={() => order.push('openWorkflowTemplate')}
          onOpenButler={vi.fn()}
          onOpenBrowser={vi.fn()}
          onOpenTask={() => order.push('openTask')}
        >
          <MobileSideChatSheet
            open
            workspaceId="ws_1"
            parentSessionId="ses_1"
            onClose={() => order.push('onClose')}
          />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );

    captured.buttonClicks.get('Fix Mention Pills')?.(fakeClickEvent);
    captured.buttonClicks.get('Release Run')?.(fakeClickEvent);
    captured.buttonClicks.get('Ship Flow')?.(fakeClickEvent);

    expect(order).toEqual([
      'onClose',
      'openTask',
      'onClose',
      'openWorkflowRun',
      'onClose',
      'openWorkflowTemplate',
    ]);
  });

  it('keeps desktop mention pill actions mapped to drawer and template views', () => {
    const openTaskDrawerSpy = vi.spyOn(useWorkbenchStore.getState(), 'openTaskDrawer');
    const selectRunSpy = vi.spyOn(useWorkbenchStore.getState(), 'selectWorkflowRunTab');
    const selectTplSpy = vi.spyOn(useWorkbenchStore.getState(), 'selectWorkflowTemplate');
    const openTplsSpy = vi.spyOn(useWorkbenchStore.getState(), 'openWorkflowTemplates');

    renderToStaticMarkup(
      <TooltipProvider>
        <DesktopNavigationProvider>
          <MessageTurn turn={makeTurn('trn_d', 'ses_1')} />
        </DesktopNavigationProvider>
      </TooltipProvider>,
    );

    captured.buttonClicks.get('Fix Mention Pills')?.(fakeClickEvent);
    captured.buttonClicks.get('Release Run')?.(fakeClickEvent);
    captured.buttonClicks.get('Ship Flow')?.(fakeClickEvent);

    expect(openTaskDrawerSpy).toHaveBeenCalledWith('tsk_1');
    expect(selectRunSpy).toHaveBeenCalledWith('ws_1', 'wfr_1');
    expect(selectTplSpy).toHaveBeenCalledWith('wf_1');
    expect(openTplsSpy).toHaveBeenCalledTimes(1);
  });
});
