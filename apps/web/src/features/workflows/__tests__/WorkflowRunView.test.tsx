import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta, WorkflowRun } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { TooltipProvider } from '@/components/ui/tooltip';

let capturedOnOpenArtifact: ((artifactId: string, nodeId: string) => void) | undefined;

vi.mock('../WorkflowGraphCanvas', () => ({
  WorkflowGraphCanvas: (props: {
    onOpenArtifact?: (artifactId: string, nodeId: string) => void;
  }) => {
    capturedOnOpenArtifact = props.onOpenArtifact;
    return <div data-mock-workflow-graph-canvas="" />;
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
import { WorkflowRunView } from '../WorkflowRunView';

function makeRun(): WorkflowRun {
  return {
    id: 'wfr_1',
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
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '验证节点',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '执行回归',
        },
      ],
      edges: [],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: 'done',
        round: 1,
        sessionIds: [],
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

describe('WorkflowRunView', () => {
  afterEach(() => {
    capturedOnOpenArtifact = undefined;
    vi.restoreAllMocks();
  });

  it('opens node artifact chip in workflow drawer with node selected and returns to node inspector on close', () => {
    const prev = useWorkbenchStore.getState();
    const contentSpy = vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: 'art_1',
      versionId: 'ver_1',
      kind: 'markdown',
      content: '# report',
      updatedAt: 200,
    });

    try {
      useWorkbenchStore.setState({
        mainView: 'workspace',
        activeWorkspaceId: 'ws_1',
        workflowRunsById: { wfr_1: makeRun() },
        workflowRunStackByWorkspace: { ws_1: ['wfr_1'] },
        artifactsById: { art_1: makeArtifact() },
        artifactIdsByWorkspace: { ws_1: ['art_1'] },
        rightDrawerMode: 'closed',
        workflowInspectorTarget: null,
        workflowStackedArtifactId: null,
        activeArtifactIdByWorkspace: {},
      });

      renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowRunView runId="wfr_1" />
        </TooltipProvider>,
      );

      expect(capturedOnOpenArtifact).toBeTypeOf('function');
      capturedOnOpenArtifact!('art_1', 'n1');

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
    } finally {
      useWorkbenchStore.setState({
        mainView: prev.mainView,
        activeWorkspaceId: prev.activeWorkspaceId,
        workflowRunsById: prev.workflowRunsById,
        workflowRunStackByWorkspace: prev.workflowRunStackByWorkspace,
        artifactsById: prev.artifactsById,
        artifactIdsByWorkspace: prev.artifactIdsByWorkspace,
        rightDrawerMode: prev.rightDrawerMode,
        rightDrawerPrefs: prev.rightDrawerPrefs,
        workflowInspectorTarget: prev.workflowInspectorTarget,
        workflowStackedArtifactId: prev.workflowStackedArtifactId,
        activeArtifactIdByWorkspace: prev.activeArtifactIdByWorkspace,
        artifactContentById: prev.artifactContentById,
        artifactContentOrder: prev.artifactContentOrder,
      });
    }
  });
});
