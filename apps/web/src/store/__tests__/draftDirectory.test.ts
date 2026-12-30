import type { Session, WorkDirectory, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { DEFAULT_DRAFT_COMPOSER } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';

describe('deferred draft directory selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defers persisting a newly selected draft directory until the first message is sent', async () => {
    const existingDir: WorkDirectory = {
      id: 'dir_existing',
      name: 'demo-repo',
      path: '/tmp/demo-repo',
      kind: 'git',
      collapsed: false,
      createdAt: 100,
    };
    const lazyDir: WorkDirectory = {
      id: 'dir_lazy',
      name: 'lazy-project',
      path: '/tmp/lazy-project',
      kind: 'git',
      collapsed: false,
      createdAt: 200,
    };
    const lazyWs: Workspace = {
      id: 'ws_lazy',
      directoryId: lazyDir.id,
      primarySessionId: 'ses_lazy',
      activeSessionId: 'ses_lazy',
      title: '新工作区',
      kind: 'git',
      status: 'active',
      sourcePath: lazyDir.path,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 200,
      createdAt: 200,
    };
    const lazySession: Session = {
      id: 'ses_lazy',
      workspaceId: lazyWs.id,
      kind: 'primary',
      title: '新工作区',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: 200,
      createdAt: 200,
      updatedAt: 200,
    };

    const addDirSpy = vi
      .spyOn(daemonClient, 'addDirectory')
      .mockResolvedValue({ directory: lazyDir });
    const createWsSpy = vi
      .spyOn(daemonClient, 'createWorkspace')
      .mockResolvedValue({ workspace: lazyWs, session: lazySession });
    const sendTurnSpy = vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      turn: {
        id: 'trn_1',
        sessionId: lazySession.id,
        seq: 1,
        userText: 'hello',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 210,
      },
      workspace: lazyWs,
      session: { ...lazySession, providerLocked: true, status: 'running', turnCount: 1 },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      directoriesById: { [existingDir.id]: existingDir },
      directoryOrder: [existingDir.id],
      activeWorkspaceId: null,
      draftComposer: { ...DEFAULT_DRAFT_COMPOSER, directoryId: null },
    });

    // Selecting an already-added path matches the existing directoryId cleanly
    useWorkbenchStore
      .getState()
      .updateDraftComposerTarget({ kind: 'path', path: '/tmp/demo-repo/' });
    expect(useWorkbenchStore.getState().draftComposer).toMatchObject({
      directoryId: existingDir.id,
    });
    expect(useWorkbenchStore.getState().draftComposer.pendingDirectoryPath).toBeUndefined();
    expect(addDirSpy).not.toHaveBeenCalled();

    // Selecting a brand-new path keeps it only in draftComposer without polluting sidebar directories
    useWorkbenchStore
      .getState()
      .updateDraftComposerTarget({ kind: 'path', path: '/tmp/lazy-project' });
    let state = useWorkbenchStore.getState();
    expect(state.draftComposer.directoryId).toBeNull();
    expect(state.draftComposer.pendingDirectoryPath).toBe('/tmp/lazy-project');
    expect(state.directoryOrder).toEqual([existingDir.id]);
    expect(addDirSpy).not.toHaveBeenCalled();

    // Switching back to scratch clears pendingDirectoryPath without side effects
    useWorkbenchStore.getState().updateDraftComposerTarget({ kind: 'scratch' });
    expect(useWorkbenchStore.getState().draftComposer.pendingDirectoryPath).toBeUndefined();

    // Re-selecting and sending actually registers the directory + workspace together
    useWorkbenchStore
      .getState()
      .updateDraftComposerTarget({ kind: 'path', path: '/tmp/lazy-project' });
    const sent = await useWorkbenchStore.getState().sendDraftMessage('hello');
    expect(sent).toBe(true);
    expect(addDirSpy).toHaveBeenCalledWith({ path: '/tmp/lazy-project' });
    expect(createWsSpy).toHaveBeenCalledWith(expect.objectContaining({ directoryId: lazyDir.id }));
    expect(sendTurnSpy).toHaveBeenCalledWith(
      lazySession.id,
      expect.objectContaining({ text: 'hello' }),
    );

    state = useWorkbenchStore.getState();
    expect(state.directoryOrder).toEqual([existingDir.id, lazyDir.id]);
    expect(state.directoriesById[lazyDir.id]).toEqual(lazyDir);
    expect(state.activeWorkspaceId).toBe(lazyWs.id);
    expect(state.draftComposer.pendingDirectoryPath).toBeUndefined();
    expect(state.draftComposer.directoryId).toBe(lazyDir.id);
  });

  it('uses explicit directoryId or null in openDraftComposer even when activeWorkspaceId is set', () => {
    const dirA: WorkDirectory = {
      id: 'dir_a',
      name: 'repo-a',
      path: '/tmp/repo-a',
      kind: 'git',
      collapsed: false,
      createdAt: 100,
    };
    const dirB: WorkDirectory = {
      id: 'dir_b',
      name: 'repo-b',
      path: '/tmp/repo-b',
      kind: 'git',
      collapsed: false,
      createdAt: 110,
    };
    const wsA: Workspace = {
      id: 'ws_a',
      directoryId: dirA.id,
      primarySessionId: 'ses_a',
      activeSessionId: 'ses_a',
      title: 'Workspace A',
      kind: 'git',
      status: 'active',
      sourcePath: dirA.path,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 120,
      createdAt: 120,
    };
    const sesA: Session = {
      id: 'ses_a',
      workspaceId: wsA.id,
      kind: 'primary',
      title: 'Session A',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: 120,
      createdAt: 120,
      updatedAt: 120,
    };

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      directoriesById: { [dirA.id]: dirA, [dirB.id]: dirB },
      directoryOrder: [dirA.id, dirB.id],
      workspacesById: { [wsA.id]: wsA },
      workspaceOrder: [wsA.id],
      sessionsById: { [sesA.id]: sesA },
      primarySessionIdsByWorkspace: { [wsA.id]: [sesA.id] },
      activeWorkspaceId: wsA.id,
      draftComposer: {
        ...DEFAULT_DRAFT_COMPOSER,
        directoryId: null,
        pendingDirectoryPath: '/tmp/stale-pending',
      },
    });

    useWorkbenchStore.getState().openDraftComposer(dirB.id);
    let next = useWorkbenchStore.getState();
    expect(next.activeWorkspaceId).toBeNull();
    expect(next.draftComposer.directoryId).toBe(dirB.id);
    expect(next.draftComposer.pendingDirectoryPath).toBeUndefined();

    useWorkbenchStore.setState({
      activeWorkspaceId: wsA.id,
      draftComposer: {
        ...DEFAULT_DRAFT_COMPOSER,
        directoryId: dirA.id,
        pendingDirectoryPath: '/tmp/stale-pending',
      },
    });

    useWorkbenchStore.getState().openDraftComposer(null);
    next = useWorkbenchStore.getState();
    expect(next.activeWorkspaceId).toBeNull();
    expect(next.draftComposer.directoryId).toBeNull();
    expect(next.draftComposer.pendingDirectoryPath).toBeUndefined();
  });

  it('registers pendingDirectoryPath when launching a workflow from draft workspace creation', async () => {
    const registeredDir: WorkDirectory = {
      id: 'dir_wf_lazy',
      name: 'lazy-wf-project',
      path: '/tmp/lazy-wf-project',
      kind: 'git',
      collapsed: false,
      createdAt: 300,
    };
    const createdWs: Workspace = {
      id: 'ws_wf_1',
      directoryId: registeredDir.id,
      primarySessionId: 'ses_wf_1',
      activeSessionId: 'ses_wf_1',
      title: 'WF Workspace',
      kind: 'git',
      status: 'active',
      sourcePath: registeredDir.path,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 310,
      createdAt: 310,
    };
    const createdRun: WorkflowRun = {
      id: 'run_1',
      workspaceId: createdWs.id,
      templateId: 'tpl_1',
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'WF #1',
      goal: 'ship it',
      status: 'running',
      currentNodeId: null,
      graph: { nodes: [], edges: [] },
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {},
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: 310,
      updatedAt: 310,
      completedAt: null,
    };

    const addDirSpy = vi
      .spyOn(daemonClient, 'addDirectory')
      .mockResolvedValue({ directory: registeredDir });
    const createRunSpy = vi
      .spyOn(workflowApi, 'createRun')
      .mockResolvedValue({ run: createdRun, workspace: createdWs });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      draftComposer: {
        ...DEFAULT_DRAFT_COMPOSER,
        directoryId: null,
        pendingDirectoryPath: '/tmp/lazy-wf-project',
      },
    });

    const launched = await useWorkbenchStore.getState().launchWorkflowFromDraft({
      workspaceId: null,
      directoryId: null,
      pendingDirectoryPath: '/tmp/lazy-wf-project',
      templateId: 'tpl_1',
      goal: 'ship it',
      composerKey: '__draft_ws__',
    });

    expect(launched).toEqual(createdRun);
    expect(addDirSpy).toHaveBeenCalledTimes(1);
    expect(addDirSpy).toHaveBeenCalledWith({ path: '/tmp/lazy-wf-project' });
    expect(createRunSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: null,
        directoryId: registeredDir.id,
        templateId: 'tpl_1',
        goal: 'ship it',
      }),
    );

    const state = useWorkbenchStore.getState();
    expect(state.directoriesById[registeredDir.id]).toEqual(registeredDir);
    expect(state.directoryOrder).toContain(registeredDir.id);
    expect(state.draftComposer.directoryId).toBe(registeredDir.id);
    expect(state.draftComposer.pendingDirectoryPath).toBeUndefined();

    addDirSpy.mockClear();
    createRunSpy.mockClear();
    await useWorkbenchStore.getState().launchWorkflowFromDraft({
      workspaceId: createdWs.id,
      directoryId: null,
      pendingDirectoryPath: '/tmp/should-be-ignored',
      templateId: 'tpl_1',
      goal: 'existing ws',
      composerKey: '__draft_tab__:ws_wf_1',
    });

    expect(addDirSpy).not.toHaveBeenCalled();
    expect(createRunSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: createdWs.id,
        directoryId: null,
      }),
    );
  });
});
