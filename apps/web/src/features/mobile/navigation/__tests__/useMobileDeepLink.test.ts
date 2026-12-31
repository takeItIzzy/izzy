import type { ArtifactMeta, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { MobileStackEntry } from '../mobileRouteTypes';
import { applyMobileDeepLinkTarget, type MobileDeepLinkRouter } from '../useMobileDeepLink';

function makeWorkspace(id: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `WS ${id}`,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeArtifact(id: string, workspaceId: string): ArtifactMeta {
  return {
    id,
    workspaceId,
    sessionId: `ses_${workspaceId}`,
    kind: 'html',
    title: `${id}.html`,
    mimeType: 'text/html; charset=utf-8',
    sizeBytes: 1024,
    latestVersionId: 'ver_1',
    rawUrl: `/api/artifacts/${id}/versions/ver_1/raw`,
    previewUrl: `/preview/artifacts/tok/${id}/ver_1/${id}.html`,
    createdAt: 100,
    updatedAt: 200,
  };
}

function makeRouter(stack: readonly MobileStackEntry[] = []) {
  return {
    setTab: vi.fn(),
    push: vi.fn(),
    replaceTop: vi.fn(),
    navigateToRunPath: vi.fn(),
    resetToWorkspace: vi.fn(),
    route: { stack },
  } satisfies MobileDeepLinkRouter;
}

const initialState = useWorkbenchStore.getState();

describe('applyMobileDeepLinkTarget', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({
      workspacesById: {
        ws_1: makeWorkspace('ws_1'),
        ws_2: makeWorkspace('ws_2'),
      },
      artifactsById: {
        art_1: makeArtifact('art_1', 'ws_1'),
        art_2: makeArtifact('art_2', 'ws_2'),
      },
      workflowRunsById: {
        wfr_1: {
          id: 'wfr_1',
          workspaceId: 'ws_1',
          templateId: null,
          seedSessionId: null,
          parentRunId: null,
          parentNodeId: null,
          parentSessionId: null,
          depth: 0,
          roundInParent: null,
          completedExitId: null,
          name: 'Run 1',
          goal: '',
          status: 'running',
          currentNodeId: 'n1',
          graph: { nodes: [], edges: [] },
          edgeTraversals: {},
          lastTraversedEdgeId: null,
          nodeStates: {},
          limitEdgeId: null,
          errorMessage: null,
          pendingQuestionPrompt: null,
          tabOpen: true,
          createdAt: 1,
          updatedAt: 1,
          completedAt: null,
        } satisfies WorkflowRun,
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState(initialState, true);
  });

  it('pushes artifact_preview when ws and matching artifactId are present on an empty stack', () => {
    const selectWorkspaceSpy = vi
      .spyOn(useWorkbenchStore.getState(), 'selectWorkspace')
      .mockResolvedValue();
    const router = makeRouter([]);

    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', artifactId: 'art_1' }, router);

    expect(router.push).toHaveBeenCalledWith({
      kind: 'artifact_preview',
      workspaceId: 'ws_1',
      artifactId: 'art_1',
    });
    expect(router.replaceTop).not.toHaveBeenCalled();
    expect(router.resetToWorkspace).not.toHaveBeenCalled();
    expect(selectWorkspaceSpy).not.toHaveBeenCalled();
  });

  it('replaces top when already on another artifact_preview and no-ops when identical', () => {
    const routerReplace = makeRouter([
      { kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_old' },
    ]);
    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', artifactId: 'art_1' }, routerReplace);
    expect(routerReplace.replaceTop).toHaveBeenCalledWith({
      kind: 'artifact_preview',
      workspaceId: 'ws_1',
      artifactId: 'art_1',
    });
    expect(routerReplace.push).not.toHaveBeenCalled();

    const routerSame = makeRouter([
      { kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_1' },
    ]);
    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', artifactId: 'art_1' }, routerSame);
    expect(routerSame.push).not.toHaveBeenCalled();
    expect(routerSame.replaceTop).not.toHaveBeenCalled();
    expect(routerSame.resetToWorkspace).not.toHaveBeenCalled();
  });

  it('falls back to resetToWorkspace when artifactId is missing or belongs to another workspace', () => {
    const selectWorkspaceSpy = vi
      .spyOn(useWorkbenchStore.getState(), 'selectWorkspace')
      .mockResolvedValue();

    const routerMissing = makeRouter([]);
    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', artifactId: 'art_missing' }, routerMissing);
    expect(routerMissing.push).not.toHaveBeenCalled();
    expect(routerMissing.resetToWorkspace).toHaveBeenCalledWith('ws_1');
    expect(selectWorkspaceSpy).toHaveBeenCalledWith('ws_1');

    selectWorkspaceSpy.mockClear();
    const routerWrongWs = makeRouter([]);
    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', artifactId: 'art_2' }, routerWrongWs);
    expect(routerWrongWs.push).not.toHaveBeenCalled();
    expect(routerWrongWs.resetToWorkspace).toHaveBeenCalledWith('ws_1');
    expect(selectWorkspaceSpy).toHaveBeenCalledWith('ws_1');
  });

  it('preserves butler, task, and workflowRunId routing behavior', () => {
    const butlerRouter = makeRouter([]);
    applyMobileDeepLinkTarget({ view: 'butler' }, butlerRouter);
    expect(butlerRouter.push).toHaveBeenCalledWith({ kind: 'butler' });

    const taskRouter = makeRouter([]);
    applyMobileDeepLinkTarget({ taskId: 'tsk_1' }, taskRouter);
    expect(taskRouter.setTab).toHaveBeenCalledWith('tasks');

    const wfRouter = makeRouter([]);
    applyMobileDeepLinkTarget({ workspaceId: 'ws_1', workflowRunId: 'wfr_1' }, wfRouter);
    expect(wfRouter.navigateToRunPath).toHaveBeenCalledWith('ws_1', ['wfr_1']);
  });
});
