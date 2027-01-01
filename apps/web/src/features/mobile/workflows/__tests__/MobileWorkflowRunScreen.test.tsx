import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import type { ArtifactMeta, Session, WorkflowRun, Workspace } from '@izzy/shared';
import { workflowApi } from '@/api/workflowApi';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  isSummaryOverflowing,
  WorkflowNodeSummary,
} from '@/features/workflows/WorkflowNodeSummary';
import { MobileChatScreen } from '../../chat/MobileChatScreen';
import { MobileHeroAuraCarousel } from '../../workspaces/MobileHomeBento';
import type { AttentionWorkspaceItem } from '../../workspaces/attentionSelector';
import { MobileNodeArtifactsSheet } from '../MobileNodeArtifactsSheet';
import { MobileWorkflowRunScreen } from '../MobileWorkflowRunScreen';
import { MobileWorkflowsScreen } from '../MobileWorkflowsScreen';
import { createMobileWorkflowRunActionHandlers } from '../useMobileWorkflowRunActions';

const initialState = useWorkbenchStore.getState();

function makeTestWs(id: string, title: string, sessionId: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: sessionId,
    activeSessionId: sessionId,
    title,
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeArt(id: string, title: string, updatedAt: number, sizeBytes = 128): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_test',
    sessionId: 'ses_plan',
    turnId: 'turn_1',
    kind: 'markdown',
    title,
    sourcePath: title,
    mimeType: 'text/markdown',
    sizeBytes,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeRun(summary: string): WorkflowRun {
  return {
    id: 'wfr_test',
    workspaceId: 'ws_test',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '端到端交付流程',
    goal: '验证移动端工作流执行页',
    status: 'running',
    graph: {
      nodes: [
        {
          id: 'n_plan',
          kind: 'agent',
          title: '方案设计',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n_dev',
          kind: 'agent',
          title: '开发实现',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e_1',
          from: 'n_plan',
          to: 'n_dev',
          label: '推进开发',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    nodeStates: {
      n_plan: {
        status: 'done',
        round: 1,
        summary,
        artifactIds: [],
        sessionIds: ['ses_plan'],
      },
      n_dev: {
        status: 'running',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_dev'],
      },
    },
    edgeTraversals: { e_1: 1 },
    lastTraversedEdgeId: 'e_1',
    currentNodeId: 'n_dev',
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileWorkflowRunScreen layout and highlight regression', () => {
  it('uses overflow-clip dot-grid stage with floating HUD pill and inline compass above scroller', () => {
    const run = makeRun('- 目标：验证布局');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);

    const stageTag = html.match(/<div[^>]*data-mobile-workflow-stage="wfr_test"[^>]*>/)?.[0] ?? '';
    expect(stageTag).toContain('overflow-clip');
    expect(stageTag).toContain('--ds-wf-dot');
    expect(html).not.toContain('data-mobile-workflow-header');

    const hudStart = html.indexOf('data-mobile-hud-pill=""');
    const compassStart = html.indexOf('data-mobile-compass-capsule=""');
    const scrollStart = html.indexOf('data-mobile-workflow-scroll=""');
    expect(hudStart).toBeGreaterThan(-1);
    expect(compassStart).toBeGreaterThan(hudStart);
    expect(scrollStart).toBeGreaterThan(compassStart);

    const scrollTag = html.match(/<div[^>]*data-mobile-workflow-scroll=""[^>]*>/)?.[0] ?? '';
    expect(scrollTag).toContain('flex-1');
    expect(scrollTag).toContain('overflow-y-auto');
    expect(scrollTag).toContain('pt-[56px]');
  });

  it('renders unbroken vertical edge stem and 44px breathing room for labeled connectors', () => {
    const run = makeRun('- 目标：连续连线');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);

    expect(html).toContain('data-mobile-edge-stem=""');
    expect(html).toContain('data-mobile-edge-label="推进开发"');
    const labelIdx = html.indexOf('data-mobile-edge-label="推进开发"');
    const connectorSlice = html.slice(Math.max(0, labelIdx - 280), labelIdx);
    expect(connectorSlice).toContain('h-11');
  });

  it('makes node cards clickable only when they have sessions', () => {
    const run = makeRun('- 目标：可点击节点');
    run.nodeStates.n_dev = {
      status: 'pending',
      round: 0,
      summary: '',
      artifactIds: [],
      sessionIds: [],
    };
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);

    const planCardIdx = html.indexOf('方案设计');
    const devCardIdx = html.indexOf('开发实现');
    const planSlice = html.slice(0, planCardIdx);
    const devSlice = html.slice(planCardIdx, devCardIdx);

    expect(planSlice).toContain('role="button"');
    expect(devSlice).not.toContain('role="button"');
  });

  it('opens bottom peek sheet from store state and dims non-target nodes', () => {
    const run = makeRun('- 目标：轻窥态');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
      workflowPeekByWorkspace: {
        ws_test: { rootRunId: run.id, runId: run.id, nodeId: 'n_plan', sessionId: 'ses_plan' },
      },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);

    expect(html).toContain('data-mobile-peek-sheet="n_plan"');
    const devCardTag = html.match(/<div[^>]*data-mobile-node-card="n_dev"[^>]*>/)?.[0] ?? '';
    expect(devCardTag).toContain('opacity-40');
    const planCardTag = html.match(/<div[^>]*data-mobile-node-card="n_plan"[^>]*>/)?.[0] ?? '';
    expect(planCardTag).not.toContain('opacity-40');
  });

  it('caps inline node artifacts to the newest primary chip plus +N overflow button', () => {
    const run = makeRun('- 目标：产物折叠');
    const art1 = makeArt('art_1', 'oldest.md', 100);
    const art2 = makeArt('art_2', 'middle.md', 200);
    const art3 = makeArt('art_3', 'newest.md', 300);
    run.nodeStates.n_plan = { ...run.nodeStates.n_plan!, artifactIds: ['art_1', 'art_2', 'art_3'] };
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
      artifactsById: { art_1: art1, art_2: art2, art_3: art3 },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);

    expect(html).toContain('data-mobile-node-artifact-primary="art_3"');
    expect(html).toContain('newest.md');
    expect(html).toContain('data-mobile-node-artifacts-overflow');
    expect(html).toContain('>+2<');
    expect(html).not.toContain('oldest.md');
    expect(html).not.toContain('middle.md');
  });

  it('renders MobileNodeArtifactsSheet artifacts in given newest-to-oldest order', () => {
    const html = renderToStaticMarkup(
      <MobileNodeArtifactsSheet
        open={true}
        workspaceId="ws_test"
        artifacts={[
          makeArt('art_3', 'newest.md', 300, 256),
          makeArt('art_1', 'oldest.md', 100, 256),
        ]}
        onClose={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('产物 (2)');
    expect(html.indexOf('newest.md')).toBeGreaterThan(-1);
    expect(html.indexOf('oldest.md')).toBeGreaterThan(-1);
    expect(html.indexOf('newest.md')).toBeLessThan(html.indexOf('oldest.md'));
  });

  it('shows 待推进 badge instead of 待确认 when current node stopped without handoff', () => {
    const run = makeRun('- 目标：待推进状态');
    run.status = 'stopped_without_handoff';
    run.currentNodeId = 'n_dev';
    run.nodeStates.n_dev = {
      ...run.nodeStates.n_dev!,
      status: 'waiting_input',
    };
    useWorkbenchStore.setState({ workflowRunsById: { [run.id]: run } });
    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={run.id} />);
    const devCardSlice = html.slice(html.indexOf('开发实现'));
    expect(devCardSlice).toContain('待推进');
    expect(devCardSlice).not.toContain('待确认');
  });

  it('switches MobileChatScreen between workflow stage and node-chat compass inside one workspace layer', () => {
    const ws = makeTestWs('ws_test', 'Unified WS', 'ses_plan');
    const nodeSes: Session = {
      id: 'ses_plan',
      workspaceId: 'ws_test',
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_test:n_plan',
      title: '方案设计会话',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-3-pro',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: 100,
      createdAt: 100,
      updatedAt: 100,
    };
    const run = makeRun('- 目标：统一容器');
    useWorkbenchStore.setState({
      workspacesById: { ws_test: ws },
      activeWorkspaceId: 'ws_test',
      sessionsById: { ses_plan: nodeSes },
      activeSessionIdByWorkspace: { ws_test: 'ses_plan' },
      workflowRunsById: { [run.id]: run },
      openWorkflowRunTabsByWorkspace: { ws_test: [run.id] },
      activeWorkflowRunIdByWorkspace: { ws_test: run.id },
      turnsBySession: { ses_plan: [] },
    });

    const stageHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId="ws_test" onBack={() => {}} />,
    );
    expect(stageHtml).toContain(`data-mobile-workflow-stage="${run.id}"`);
    expect(stageHtml).not.toContain('data-mobile-composer-input');

    useWorkbenchStore.setState({ activeWorkflowRunIdByWorkspace: { ws_test: null } });
    const chatHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId="ws_test" onBack={() => {}} />,
    );
    expect(chatHtml).toContain('data-mobile-compass-capsule=""');
    expect(chatHtml).not.toContain('回图');
    expect(chatHtml).toContain('data-mobile-composer-input');
  });

  it('wires run lifecycle and stack navigation handlers to store actions', async () => {
    const root = makeRun('- 目标：生命周期');
    const child: WorkflowRun = {
      ...makeRun('- 子流'),
      id: 'wfr_child',
      parentRunId: root.id,
      parentNodeId: 'n_dev',
      depth: 1,
      name: '子流程',
    };
    const startSpy = vi.spyOn(workflowApi, 'startRun').mockResolvedValue({ run: root });
    const pauseSpy = vi.spyOn(workflowApi, 'pauseRun').mockResolvedValue({ run: root });
    const termSpy = vi.spyOn(workflowApi, 'terminateRun').mockResolvedValue({ run: root });

    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
      workflowRunStackByWorkspace: { ws_test: [root.id] },
    });

    const handlers = createMobileWorkflowRunActionHandlers({
      workspaceId: 'ws_test',
      rootRunId: root.id,
      depth: 1,
    });
    handlers.handleStartDraftRun(root.id);
    handlers.handleTogglePause(root.id);
    handlers.handleConfirmTerminate(root.id);
    await Promise.resolve();

    expect(startSpy).toHaveBeenCalledWith(root.id);
    expect(pauseSpy).toHaveBeenCalledWith(root.id);
    expect(termSpy).toHaveBeenCalledWith(root.id);

    handlers.handleDrillIntoRun(child.id);
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_test']).toEqual([
      root.id,
      child.id,
    ]);

    handlers.handleFloatUp();
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_test']).toEqual([root.id]);

    handlers.handleJumpToRun(child.id);
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_test']).toEqual([
      root.id,
      child.id,
    ]);
  });
});

describe('mobile workflow status trigger buttons', () => {
  it('renders data-mobile-open-workflow only for hero cards tied to workflow runs', () => {
    const baseItem: AttentionWorkspaceItem = {
      workspace: makeTestWs('ws_1', '工作区一', 'ses_1'),
      info: { level: 'running', rank: 3, label: '运行中' },
      preview: '进行中',
      targetSessionId: 'ses_1',
      targetWorkflowRunId: null,
      sessionCount: 1,
    };
    const workflowItem: AttentionWorkspaceItem = {
      ...baseItem,
      workspace: { ...baseItem.workspace, id: 'ws_2', title: '工作区二' },
      targetWorkflowRunId: 'wfr_2',
    };

    const html = renderToStaticMarkup(
      <MobileHeroAuraCarousel
        directoriesById={{}}
        items={[baseItem, workflowItem]}
        onOpenItem={() => {}}
        onOpenWorkflowRun={() => {}}
        stacked
      />,
    );

    const matches = html.match(/data-mobile-open-workflow="[^"]+"/g) ?? [];
    expect(matches).toEqual(['data-mobile-open-workflow="wfr_2"']);
    expect(html).toContain('aria-label="查看工作流执行状态"');
  });

  it('renders data-mobile-open-workflow for active runs in MobileWorkflowsScreen', () => {
    const run = makeRun('- 目标：列表触发按钮');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowsScreen onOpenRun={() => {}} onOpenSession={() => {}} />,
    );

    expect(html).toContain(`data-mobile-open-workflow="${run.id}"`);
    expect(html).toContain('aria-label="查看工作流执行状态"');
  });

  it('renders 开始运行 action on draft workflow runs', () => {
    const draftRun: WorkflowRun = { ...makeRun(''), status: 'draft', currentNodeId: null };
    useWorkbenchStore.setState({ workflowRunsById: { [draftRun.id]: draftRun } });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={draftRun.id} />);
    expect(html).toContain('data-mobile-workflow-start');
    expect(html).toContain('开始运行');
  });
});

describe('WorkflowNodeSummary markdown and line breaks', () => {
  it('renders bullet list items and inline code without extraneous <br/> tags between items', () => {
    const md = '- 目标：补齐埋点\n- 决策：`lifecycle.ts`\n- 进展：已完成';
    const html = renderToStaticMarkup(<WorkflowNodeSummary summary={md} theme="light" />);

    expect(html).toContain('<ul>');
    expect(html).toContain('<li>');
    expect(html).toMatch(/<code(?:\s[^>]*)?>lifecycle\.ts<\/code>/);
    expect(html).not.toMatch(/<\/li>\s*<br\s*\/?>/);
    expect(html).not.toContain('<br/>');
    expect(html).toContain('data-collapsed="true"');
    expect(html).toContain('max-h-[8em]');
    expect(html).toContain('overflow-hidden');
  });

  it('converts single newlines in paragraphs to <br/>', () => {
    const html = renderToStaticMarkup(
      <WorkflowNodeSummary summary={'第一行\n第二行'} theme="light" />,
    );

    expect(html).toMatch(/<p>第一行<br\s*\/?>\s*第二行<\/p>/);
  });

  it('renders nested lists without stray <br/> tags', () => {
    const md = '- 父项\n  - 子项';
    const html = renderToStaticMarkup(<WorkflowNodeSummary summary={md} theme="light" />);

    expect(html).toContain('<ul>');
    expect(html).toMatch(/<li>父项\s*<ul>\s*<li>子项<\/li>\s*<\/ul>\s*<\/li>/);
    expect(html).not.toContain('<br');
  });
});

describe('isSummaryOverflowing', () => {
  it('returns false at or within 5 lines plus tolerance', () => {
    expect(isSummaryOverflowing(96)).toBe(false);
    expect(isSummaryOverflowing(102)).toBe(false);
  });

  it('returns true beyond 5 lines plus tolerance', () => {
    expect(isSummaryOverflowing(115)).toBe(true);
  });

  it('scales threshold with font size', () => {
    expect(isSummaryOverflowing(130, 16)).toBe(false);
    expect(isSummaryOverflowing(135, 16)).toBe(true);
  });
});
