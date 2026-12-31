import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowRun } from '@izzy/shared';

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
import {
  isSummaryOverflowing,
  WorkflowNodeSummary,
} from '@/features/workflows/WorkflowNodeSummary';
import { MobileHeroAuraCarousel } from '../../workspaces/MobileHomeBento';
import type { AttentionWorkspaceItem } from '../../workspaces/attentionSelector';
import type { ArtifactMeta } from '@izzy/shared';
import { MobileNodeArtifactsSheet } from '../MobileNodeArtifactsSheet';
import { MobileWorkflowRunScreen } from '../MobileWorkflowRunScreen';
import { MobileWorkflowsScreen } from '../MobileWorkflowsScreen';

const initialState = useWorkbenchStore.getState();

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
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileWorkflowRunScreen layout and highlight regression', () => {
  it('keeps header transparent and places dot-grid only on body below header', () => {
    const run = makeRun('- 目标：验证布局');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={run.id}
        onBack={() => {}}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('data-mobile-workflow-header="true"');
    const headerMatch = html.match(/<header[^>]*data-mobile-workflow-header="true"[^>]*>/);
    expect(headerMatch).not.toBeNull();
    const headerClass = headerMatch?.[0].match(/class="([^"]+)"/)?.[1] ?? '';
    expect(headerClass).not.toContain('bg-background');
    expect(headerClass).not.toContain('backdrop-blur');

    const rootIdx = html.indexOf('data-mobile-workflow-header="true"');
    const bodyIdx = html.indexOf('data-mobile-workflow-body="true"');
    expect(rootIdx).toBeGreaterThan(-1);
    expect(bodyIdx).toBeGreaterThan(rootIdx);

    const headerPrefix = html.slice(0, rootIdx);
    expect(headerPrefix).not.toContain('--ds-wf-dot');

    const bodyTag = html.match(/<div[^>]*data-mobile-workflow-body="true"[^>]*>/)?.[0] ?? '';
    const bodyClass = bodyTag.match(/class="([^"]+)"/)?.[1] ?? '';
    expect(bodyClass).toContain('--ds-wf-dot');
  });

  it('floats the top toolbar over a full-height scrollable node list', () => {
    const run = makeRun('- 目标：悬浮工具条');
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={run.id}
        onBack={() => {}}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('data-mobile-workflow-toolbar="true"');
    const toolbarTag = html.match(/<div[^>]*data-mobile-workflow-toolbar="true"[^>]*>/)?.[0] ?? '';
    const toolbarClass = toolbarTag.match(/class="([^"]+)"/)?.[1] ?? '';
    expect(toolbarClass).toContain('absolute');
    expect(toolbarClass).toContain('top-0');
    expect(toolbarClass).toContain('z-20');
    expect(toolbarClass).toContain('pointer-events-none');

    const toolbarStart = html.indexOf('data-mobile-workflow-toolbar="true"');
    const scrollStart = html.indexOf('data-mobile-workflow-scroll="true"');
    expect(toolbarStart).toBeGreaterThan(-1);
    expect(scrollStart).toBeGreaterThan(toolbarStart);

    const toolbarInner = html.slice(toolbarStart, scrollStart);
    expect(toolbarInner).toContain('pointer-events-auto');

    const scrollTag = html.match(/<div[^>]*data-mobile-workflow-scroll="true"[^>]*>/)?.[0] ?? '';
    const scrollClass = scrollTag.match(/class="([^"]+)"/)?.[1] ?? '';
    expect(scrollClass).toContain('flex-1');
    expect(scrollClass).toContain('overflow-y-auto');
    expect(scrollClass).toContain('pt-[62px]');
    expect(scrollClass).toContain('scroll-pt-[64px]');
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

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={run.id}
        onBack={() => {}}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    const planCardIdx = html.indexOf('方案设计');
    const devCardIdx = html.indexOf('开发实现');
    const planSlice = html.slice(0, planCardIdx);
    const devSlice = html.slice(planCardIdx, devCardIdx);

    expect(planSlice).toContain('role="button"');
    expect(devSlice).not.toContain('role="button"');
  });

  it('caps inline node artifacts to the newest primary chip plus +N overflow button', () => {
    const run = makeRun('- 目标：产物折叠');
    const makeArt = (id: string, title: string, updatedAt: number): ArtifactMeta => ({
      id,
      workspaceId: run.workspaceId,
      sessionId: 'ses_plan',
      turnId: 'turn_1',
      kind: 'markdown',
      title,
      sourcePath: title,
      mimeType: 'text/markdown',
      sizeBytes: 128,
      latestVersionId: `ver_${id}`,
      rawUrl: `/api/artifacts/${id}/raw`,
      createdAt: updatedAt,
      updatedAt,
    });
    const art1 = makeArt('art_1', 'oldest.md', 100);
    const art2 = makeArt('art_2', 'middle.md', 200);
    const art3 = makeArt('art_3', 'newest.md', 300);
    run.nodeStates.n_plan = {
      ...run.nodeStates.n_plan!,
      artifactIds: ['art_1', 'art_2', 'art_3'],
    };
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
      artifactsById: { art_1: art1, art_2: art2, art_3: art3 },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={run.id}
        onBack={() => {}}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('data-mobile-node-artifact-primary="art_3"');
    expect(html).toContain('newest.md');
    expect(html).toContain('data-mobile-node-artifacts-overflow');
    expect(html).toContain('>+2<');
    expect(html).not.toContain('oldest.md');
    expect(html).not.toContain('middle.md');
  });

  it('renders MobileNodeArtifactsSheet artifacts in given newest-to-oldest order', () => {
    const makeArt = (id: string, title: string, updatedAt: number): ArtifactMeta => ({
      id,
      workspaceId: 'ws_test',
      sessionId: 'ses_plan',
      turnId: 'turn_1',
      kind: 'markdown',
      title,
      sourcePath: title,
      mimeType: 'text/markdown',
      sizeBytes: 256,
      latestVersionId: `ver_${id}`,
      rawUrl: `/api/artifacts/${id}/raw`,
      createdAt: updatedAt,
      updatedAt,
    });
    const html = renderToStaticMarkup(
      <MobileNodeArtifactsSheet
        open={true}
        workspaceId="ws_test"
        artifacts={[makeArt('art_3', 'newest.md', 300), makeArt('art_1', 'oldest.md', 100)]}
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
    useWorkbenchStore.setState({
      workflowRunsById: { [run.id]: run },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={run.id}
        onBack={() => {}}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );

    const devCardSlice = html.slice(html.indexOf('开发实现'));
    expect(devCardSlice).toContain('待推进');
    expect(devCardSlice).not.toContain('待确认');
  });
});

describe('mobile workflow status trigger buttons', () => {
  it('renders data-mobile-open-workflow only for hero cards tied to workflow runs', () => {
    const baseItem: AttentionWorkspaceItem = {
      workspace: {
        id: 'ws_1',
        directoryId: null,
        primarySessionId: 'ses_1',
        activeSessionId: 'ses_1',
        title: '工作区一',
        kind: 'scratch',
        status: 'active',
        sourcePath: '',
        worktreeState: 'none',
        dirtyFilesCount: 0,
        unreferencedCommits: 0,
        lastUsedAt: 100,
        createdAt: 100,
      },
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

    const html = renderToStaticMarkup(
      <MobileWorkflowRunScreen
        runId={draftRun.id}
        onEnterNodeSession={() => {}}
        onOpenArtifact={() => {}}
      />,
    );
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
