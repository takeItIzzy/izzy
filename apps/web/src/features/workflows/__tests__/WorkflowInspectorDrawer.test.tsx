import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';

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
import { WorkflowInspectorDrawer } from '../WorkflowInspectorDrawer';

function makeTemplate(description: string): WorkflowTemplate {
  return {
    id: 'wf_tpl_1',
    name: '大需求端到端交付（方案→多轮审查→Dev 录屏回归→生产上线）',
    description,
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '方案讨论',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '明确本次范围与交付物',
        },
      ],
      edges: [],
    },
    createdAt: 100,
    updatedAt: 200,
  };
}

describe('WorkflowInspectorDrawer template info mode', () => {
  it('renders full template name and description when no node is selected, and switches to node config when selected', () => {
    const prev = useWorkbenchStore.getState();
    try {
      const fullDesc = '面向大型复杂需求的标准交付 SOP：人机深度对齐方案与一镜到底回归验证。';
      useWorkbenchStore.setState({
        mainView: 'workflows',
        workflowsById: { wf_tpl_1: makeTemplate(fullDesc) },
        workflowOrder: ['wf_tpl_1'],
        activeWorkflowTemplateId: 'wf_tpl_1',
        workflowTemplateInspectorTarget: null,
        workflowStackedArtifactId: null,
      });

      const infoHtml = renderToStaticMarkup(<WorkflowInspectorDrawer />);
      expect(infoHtml).toContain('模板信息');
      expect(infoHtml).toContain('大需求端到端交付（方案→多轮审查→Dev 录屏回归→生产上线）');
      expect(infoHtml).toContain(fullDesc);
      expect(infoHtml).not.toContain('data-inspector-node-config');

      useWorkbenchStore.setState({
        workflowsById: { wf_tpl_1: makeTemplate('') },
      });
      const emptyDescHtml = renderToStaticMarkup(<WorkflowInspectorDrawer />);
      expect(emptyDescHtml).toContain('添加描述...');

      useWorkbenchStore.setState({
        workflowsById: { wf_tpl_1: makeTemplate(fullDesc) },
        workflowTemplateInspectorTarget: { type: 'node', id: 'n1' },
      });
      const nodeHtml = renderToStaticMarkup(<WorkflowInspectorDrawer />);
      expect(nodeHtml).toContain('data-inspector-node-config');
      expect(nodeHtml).not.toContain('data-inspector-template-info');
      expect(nodeHtml).toContain('方案讨论');
    } finally {
      useWorkbenchStore.setState({
        mainView: prev.mainView,
        workflowsById: prev.workflowsById,
        workflowOrder: prev.workflowOrder,
        activeWorkflowTemplateId: prev.activeWorkflowTemplateId,
        workflowTemplateInspectorTarget: prev.workflowTemplateInspectorTarget,
        workflowStackedArtifactId: prev.workflowStackedArtifactId,
      });
    }
  });

  it('renders unified stacked preview sheet with prev/next boundary states for node artifacts', () => {
    const prev = useWorkbenchStore.getState();
    const art1: ArtifactMeta = {
      id: 'art_1',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      turnId: 'turn_1',
      kind: 'markdown',
      title: 'spec.md',
      sourcePath: 'spec.md',
      mimeType: 'text/markdown',
      sizeBytes: 120,
      latestVersionId: 'ver_1',
      rawUrl: '/api/artifacts/art_1/raw',
      createdAt: 100,
      updatedAt: 200,
    };
    const art2: ArtifactMeta = {
      ...art1,
      id: 'art_2',
      title: 'plan.md',
      sourcePath: 'plan.md',
      latestVersionId: 'ver_2',
      rawUrl: '/api/artifacts/art_2/raw',
    };
    const run: WorkflowRun = {
      id: 'run_1',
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
      graph: makeTemplate('').graph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: {
          status: 'done',
          round: 1,
          sessionIds: [],
          artifactIds: ['art_1', 'art_2'],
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
    };

    try {
      useWorkbenchStore.setState({
        mainView: 'workspace',
        activeWorkspaceId: 'ws_1',
        activeWorkflowRunIdByWorkspace: { ws_1: 'run_1' },
        workflowRunsById: { run_1: run },
        workflowInspectorTarget: { type: 'node', id: 'n1' },
        artifactsById: { art_1: art1, art_2: art2 },
        workflowStackedArtifactId: 'art_1',
      });

      const firstHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );

      expect(firstHtml).toContain('aria-label="返回工作流详情"');
      expect(firstHtml).toContain('spec.md');
      expect(firstHtml.match(/<button[^>]*aria-label="上一个"[^>]*>/)?.[0]).toContain(
        'disabled=""',
      );
      expect(firstHtml.match(/<button[^>]*aria-label="下一个"[^>]*>/)?.[0]).not.toContain(
        'disabled=""',
      );

      useWorkbenchStore.setState({ workflowStackedArtifactId: 'art_2' });
      const secondHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );

      expect(secondHtml).toContain('plan.md');
      expect(secondHtml.match(/<button[^>]*aria-label="上一个"[^>]*>/)?.[0]).not.toContain(
        'disabled=""',
      );
      expect(secondHtml.match(/<button[^>]*aria-label="下一个"[^>]*>/)?.[0]).toContain(
        'disabled=""',
      );
    } finally {
      useWorkbenchStore.setState({
        mainView: prev.mainView,
        activeWorkspaceId: prev.activeWorkspaceId,
        activeWorkflowRunIdByWorkspace: prev.activeWorkflowRunIdByWorkspace,
        workflowRunsById: prev.workflowRunsById,
        workflowInspectorTarget: prev.workflowInspectorTarget,
        artifactsById: prev.artifactsById,
        workflowStackedArtifactId: prev.workflowStackedArtifactId,
      });
    }
  });

  it('orders inspector artifact list and stacked preview navigation newest-to-oldest', () => {
    const prev = useWorkbenchStore.getState();
    const artOld: ArtifactMeta = {
      id: 'art_old',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      turnId: 'turn_1',
      kind: 'markdown',
      title: 'old-spec.md',
      sourcePath: 'old-spec.md',
      mimeType: 'text/markdown',
      sizeBytes: 120,
      latestVersionId: 'ver_old',
      rawUrl: '/api/artifacts/art_old/raw',
      createdAt: 100,
      updatedAt: 100,
    };
    const artNew: ArtifactMeta = {
      ...artOld,
      id: 'art_new',
      title: 'new-plan.md',
      sourcePath: 'new-plan.md',
      latestVersionId: 'ver_new',
      rawUrl: '/api/artifacts/art_new/raw',
      createdAt: 200,
      updatedAt: 300,
    };
    const run: WorkflowRun = {
      id: 'run_sort',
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
      graph: makeTemplate('').graph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: {
          status: 'done',
          round: 1,
          sessionIds: [],
          artifactIds: ['art_old', 'art_new'],
          summary: 'done',
        },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 100,
      updatedAt: 300,
      completedAt: null,
    };

    try {
      useWorkbenchStore.setState({
        mainView: 'workspace',
        activeWorkspaceId: 'ws_1',
        activeWorkflowRunIdByWorkspace: { ws_1: 'run_sort' },
        workflowRunsById: { run_sort: run },
        workflowInspectorTarget: { type: 'node', id: 'n1' },
        artifactsById: { art_old: artOld, art_new: artNew },
        workflowStackedArtifactId: null,
      });

      const listHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );
      expect(listHtml.indexOf('data-inspector-artifact="art_new"')).toBeGreaterThan(-1);
      expect(listHtml.indexOf('data-inspector-artifact="art_old"')).toBeGreaterThan(-1);
      expect(listHtml.indexOf('data-inspector-artifact="art_new"')).toBeLessThan(
        listHtml.indexOf('data-inspector-artifact="art_old"'),
      );

      useWorkbenchStore.setState({ workflowStackedArtifactId: 'art_new' });
      const newPreviewHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );
      expect(newPreviewHtml.match(/<button[^>]*aria-label="上一个"[^>]*>/)?.[0]).toContain(
        'disabled=""',
      );
      expect(newPreviewHtml.match(/<button[^>]*aria-label="下一个"[^>]*>/)?.[0]).not.toContain(
        'disabled=""',
      );

      useWorkbenchStore.setState({ workflowStackedArtifactId: 'art_old' });
      const oldPreviewHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );
      expect(oldPreviewHtml.match(/<button[^>]*aria-label="上一个"[^>]*>/)?.[0]).not.toContain(
        'disabled=""',
      );
      expect(oldPreviewHtml.match(/<button[^>]*aria-label="下一个"[^>]*>/)?.[0]).toContain(
        'disabled=""',
      );
    } finally {
      useWorkbenchStore.setState({
        mainView: prev.mainView,
        activeWorkspaceId: prev.activeWorkspaceId,
        activeWorkflowRunIdByWorkspace: prev.activeWorkflowRunIdByWorkspace,
        workflowRunsById: prev.workflowRunsById,
        workflowInspectorTarget: prev.workflowInspectorTarget,
        artifactsById: prev.artifactsById,
        workflowStackedArtifactId: prev.workflowStackedArtifactId,
      });
    }
  });

  it('renders markdown, line breaks, and 5-line collapsed state for node handoff summary', () => {
    const prev = useWorkbenchStore.getState();
    const summary =
      '- **交付**：`#9917` https://github.com/example/repo/pull/1\n  - 子项\n- 下一步\n第二行';
    const run: WorkflowRun = {
      id: 'run_summary',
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
      graph: makeTemplate('').graph,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n1: {
          status: 'done',
          round: 1,
          sessionIds: ['ses_1'],
          artifactIds: [],
          summary,
        },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 100,
      updatedAt: 200,
      completedAt: null,
    };

    try {
      useWorkbenchStore.setState({
        mainView: 'workspace',
        activeWorkspaceId: 'ws_1',
        activeWorkflowRunIdByWorkspace: { ws_1: 'run_summary' },
        workflowRunsById: { run_summary: run },
        workflowInspectorTarget: { type: 'node', id: 'n1' },
        workflowStackedArtifactId: null,
      });

      const html = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowInspectorDrawer />
        </TooltipProvider>,
      );

      expect(html).toContain('data-workflow-summary-body="true"');
      expect(html).toContain('data-collapsed="true"');
      expect(html).toContain('max-h-[8em]');
      expect(html).toContain('overflow-hidden');
      expect(html).toContain('<ul>');
      expect(html).toContain('<li>');
      expect(html).toContain('<strong>交付</strong>');
      expect(html).toMatch(/<code(?:\s[^>]*)?>#9917<\/code>/);
      expect(html).toContain('href="https://github.com/example/repo/pull/1"');
      expect(html).toMatch(/下一步<br\s*\/?>\s*第二行/);
      expect(html).not.toMatch(/<\/li>\s*<br\s*\/?>/);
    } finally {
      useWorkbenchStore.setState({
        mainView: prev.mainView,
        activeWorkspaceId: prev.activeWorkspaceId,
        activeWorkflowRunIdByWorkspace: prev.activeWorkflowRunIdByWorkspace,
        workflowRunsById: prev.workflowRunsById,
        workflowInspectorTarget: prev.workflowInspectorTarget,
        workflowStackedArtifactId: prev.workflowStackedArtifactId,
      });
    }
  });
});
