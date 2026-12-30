import type { FileAttachment, Session, WorkDirectory, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { DRAFT_WORKSPACE_COMPOSER_KEY } from '../sessionTabsSlice';
import { DEFAULT_DRAFT_COMPOSER } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { buildWorkspaceCreationSteps } from '../workspaceCreationSlice';
import { dispatchServerWsEvent } from '../wsEventHandler';

const gitDir: WorkDirectory = {
  id: 'dir_git',
  name: 'demo-repo',
  path: '/tmp/demo-repo',
  kind: 'git',
  defaultRef: 'origin/main',
  collapsed: false,
  createdAt: 100,
};

const plainDir: WorkDirectory = {
  id: 'dir_plain',
  name: 'docs',
  path: '/tmp/docs',
  kind: 'dir',
  collapsed: false,
  createdAt: 100,
};

describe('workspaceCreationSlice & real-time setup flow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      workspaceCreationJob: null,
      draftPendingAttachments: [],
      composerTextBySessionKey: {},
      draftComposer: { ...DEFAULT_DRAFT_COMPOSER },
      pendingDirtyLru: null,
    });
  });

  it('builds ONLY real steps across git, new-path, plain dir, and scratch targets', () => {
    const gitUnderCap = buildWorkspaceCreationSteps({
      directory: gitDir,
      attachmentNames: [],
      activeWorktreeCount: 2,
      maxWorktrees: 15,
      modelLabel: 'GPT-6.3-Astra',
    });
    expect(gitUnderCap.map((s) => s.key)).toEqual(['worktree_create', 'session_connect']);
    expect(gitUnderCap[0]!.state).toBe('running');

    const gitAtCapWithAtt = buildWorkspaceCreationSteps({
      directory: gitDir,
      attachmentNames: ['trace.png', 'schema.sql'],
      activeWorktreeCount: 15,
      maxWorktrees: 15,
      modelLabel: 'GPT-6.3-Astra',
    });
    expect(gitAtCapWithAtt.map((s) => s.key)).toEqual([
      'attachments',
      'lru_evict',
      'worktree_create',
      'session_connect',
    ]);

    const unregistered = buildWorkspaceCreationSteps({
      directory: null,
      pendingDirectoryPath: '/tmp/brand-new',
      attachmentNames: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      modelLabel: 'GPT-6.3-Astra',
    });
    expect(unregistered.map((s) => s.key)).toEqual(['directory', 'session_connect']);

    const plainFolder = buildWorkspaceCreationSteps({
      directory: plainDir,
      attachmentNames: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      modelLabel: 'GPT-6.3-Astra',
    });
    expect(plainFolder.map((s) => s.key)).toEqual(['session_connect']);

    const scratch = buildWorkspaceCreationSteps({
      directory: null,
      attachmentNames: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      modelLabel: 'GPT-6.3-Astra',
    });
    expect(scratch.map((s) => s.key)).toEqual(['scratch_dir', 'session_connect']);
  });

  it('tracks WS progress, supports mid-creation cancel rollback preserving blob URLs, and revokes on completion', async () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-png-1');

    const createdWs: Workspace = {
      id: 'ws_new',
      directoryId: gitDir.id,
      primarySessionId: 'ses_new',
      activeSessionId: 'ses_new',
      title: '新工作区',
      kind: 'git',
      status: 'active',
      sourcePath: gitDir.path,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 200,
      createdAt: 200,
    };
    const createdSes: Session = {
      id: 'ses_new',
      workspaceId: 'ws_new',
      kind: 'primary',
      title: '新会话',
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

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      directoriesById: { [gitDir.id]: gitDir },
      directoryOrder: [gitDir.id],
      activeWorkspaceId: null,
      draftComposer: {
        directoryId: gitDir.id,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      },
      composerTextBySessionKey: {
        [DRAFT_WORKSPACE_COMPOSER_KEY]: 'Investigate oversell race',
      },
    });

    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'trace.png', {
      type: 'image/png',
    });
    useWorkbenchStore.getState().addDraftAttachments([pngFile]);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(useWorkbenchStore.getState().draftPendingAttachments).toHaveLength(1);

    const turnGate = Promise.withResolvers<never>();
    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValue({
      workspace: createdWs,
      session: createdSes,
    });
    vi.spyOn(daemonClient, 'uploadAttachments').mockResolvedValue({
      attachments: [
        {
          id: 'att_1',
          workspaceId: 'ws_new',
          name: 'trace.png',
          mimeType: 'image/png',
          kind: 'image',
          sizeBytes: 4,
          localPath: '/tmp/trace.png',
          assetUrl: '/api/attachments/att_1/raw',
        },
      ],
    });
    vi.spyOn(daemonClient, 'sendTurn').mockReturnValue(turnGate.promise);
    const cancelSpy = vi.spyOn(daemonClient, 'cancelWorkspaceSetup').mockResolvedValue({
      cancelled: true,
      workspaceId: 'ws_new',
    });

    const sendPromise = useWorkbenchStore.getState().sendDraftMessage('Investigate oversell race');
    await new Promise((r) => setTimeout(r, 15));

    let job = useWorkbenchStore.getState().workspaceCreationJob!;
    expect(job).toBeTruthy();
    expect(job.workspaceId).toBe('ws_new');
    expect(job.sessionId).toBe('ses_new');
    expect(useWorkbenchStore.getState().sessionsById['ses_new']?.title).toBe('新会话');
    expect(useWorkbenchStore.getState().draftPendingAttachments).toHaveLength(0);

    // Simulate WS progress for worktree checkout -> session_connect
    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 1,
      type: 'workspace_setup_progress',
      workspaceId: 'ws_new',
      sessionId: 'ses_new',
      stage: 'worktree_create',
      status: 'running',
      detail: 'origin/main',
      ts: 1000,
    });
    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 2,
      type: 'workspace_setup_progress',
      workspaceId: 'ws_new',
      sessionId: 'ses_new',
      stage: 'worktree_create',
      status: 'done',
      detail: '/tmp/wt/ws_new',
      ts: 1400,
    });
    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 3,
      type: 'workspace_setup_progress',
      workspaceId: 'ws_new',
      sessionId: 'ses_new',
      stage: 'session_connect',
      status: 'running',
      ts: 1400,
    });

    job = useWorkbenchStore.getState().workspaceCreationJob!;
    expect(job.steps.find((s) => s.key === 'worktree_create')?.state).toBe('done');
    expect(job.steps.find((s) => s.key === 'session_connect')?.state).toBe('running');
    expect(revokeSpy).not.toHaveBeenCalled();

    // Cancel mid-creation -> restores text, attachment (WITHOUT revoking blob URL), directory & model
    await useWorkbenchStore.getState().cancelWorkspaceCreation();
    expect(await sendPromise).toBe(false);
    expect(cancelSpy).toHaveBeenCalledWith('ws_new', {});
    expect(revokeSpy).not.toHaveBeenCalled();

    const restored = useWorkbenchStore.getState();
    expect(restored.workspaceCreationJob).toBeNull();
    expect(restored.activeWorkspaceId).toBeNull();
    expect(restored.workspacesById['ws_new']).toBeUndefined();
    expect(restored.sessionsById['ses_new']).toBeUndefined();
    expect(restored.composerTextBySessionKey[DRAFT_WORKSPACE_COMPOSER_KEY]).toBe(
      'Investigate oversell race',
    );
    expect(restored.draftPendingAttachments).toHaveLength(1);
    expect(restored.draftPendingAttachments[0]!.previewUrl).toBe('blob:mock-png-1');
    expect(restored.draftComposer.directoryId).toBe(gitDir.id);

    // Second send completes -> revokes blob URLs & clears job after brief morph settle
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      turn: {
        id: 'trn_1',
        sessionId: 'ses_new',
        seq: 1,
        userText: 'Investigate oversell race',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 2000,
      },
      workspace: createdWs,
      session: { ...createdSes, providerLocked: true, status: 'running', turnCount: 1 },
    });

    vi.useFakeTimers();
    const retrySend = useWorkbenchStore.getState().sendDraftMessage('Investigate oversell race');
    await vi.advanceTimersByTimeAsync(20);
    expect(await retrySend).toBe(true);

    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 4,
      type: 'workspace_setup_progress',
      workspaceId: 'ws_new',
      sessionId: 'ses_new',
      stage: 'session_connect',
      status: 'done',
      ts: 2500,
    });
    expect(useWorkbenchStore.getState().workspaceCreationJob?.phase).toBe('completing');
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-png-1');

    await vi.advanceTimersByTimeAsync(260);
    expect(useWorkbenchStore.getState().workspaceCreationJob).toBeNull();
  });

  it('keeps activeWorkspaceId intact when workspace_deleted arrives during active cancel', () => {
    const ws: Workspace = {
      id: 'ws_new',
      directoryId: null,
      primarySessionId: 'ses_new',
      activeSessionId: 'ses_new',
      title: '新工作区',
      kind: 'scratch',
      status: 'active',
      sourcePath: '',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 200,
      createdAt: 200,
    };
    const deps = {
      set: useWorkbenchStore.setState,
      get: useWorkbenchStore.getState,
      getPinnedSessionIdsForState: () => [],
      syncSubscribedSessions: () => {},
    };

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { [ws.id]: ws },
      workspaceOrder: [ws.id],
      activeWorkspaceId: ws.id,
      workspaceCreationJob: {
        clientJobId: 'wcj_cancel_race',
        workspaceId: ws.id,
        sessionId: 'ses_new',
        createdDirectoryId: null,
        uploadedAttachmentIds: [],
        phase: 'canceling',
        startedAt: 100,
        targetLabel: '临时项目',
        targetFooterContext: '目录: 临时项目 · 取消将撤回创建并还原输入',
        promptText: 'Draft prompt',
        rollback: {
          text: 'Draft prompt',
          attachments: [],
          directoryId: null,
          model: { provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
        },
        steps: [],
      },
    });

    dispatchServerWsEvent({ type: 'workspace_deleted', workspaceId: ws.id, eventSeq: 10 }, deps);
    expect(useWorkbenchStore.getState().workspacesById[ws.id]).toBeUndefined();
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBe(ws.id);

    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      workspaceOrder: [ws.id],
      activeWorkspaceId: ws.id,
      workspaceCreationJob: null,
    });
    dispatchServerWsEvent({ type: 'workspace_deleted', workspaceId: ws.id, eventSeq: 11 }, deps);
    expect(useWorkbenchStore.getState().workspacesById[ws.id]).toBeUndefined();
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBeNull();
  });

  it('updates attachment step progress during upload and rejects oversized draft files upfront', async () => {
    const draftWs: Workspace = {
      id: 'ws_up',
      directoryId: null,
      primarySessionId: 'ses_up',
      activeSessionId: 'ses_up',
      title: '新工作区',
      kind: 'scratch',
      status: 'active',
      sourcePath: '',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 100,
      createdAt: 100,
    };
    const draftSes: Session = {
      id: 'ses_up',
      workspaceId: 'ws_up',
      kind: 'primary',
      title: '新会话',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: 100,
      createdAt: 100,
      updatedAt: 100,
    };

    const oversized = {
      name: 'huge.zip',
      size: 500 * 1024 * 1024 + 1,
      type: 'application/zip',
    } as File;
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      draftPendingAttachments: [],
      draftComposer: {
        directoryId: null,
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      },
      workspaceCreationJob: null,
    });
    useWorkbenchStore.getState().addDraftAttachments([oversized]);
    expect(useWorkbenchStore.getState().draftPendingAttachments).toHaveLength(0);

    const zipFile = new File([new Uint8Array(1000)], '归档.zip', { type: 'application/zip' });
    useWorkbenchStore.getState().addDraftAttachments([zipFile]);
    expect(useWorkbenchStore.getState().draftPendingAttachments).toHaveLength(1);

    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValue({
      workspace: draftWs,
      session: draftSes,
    });
    let capturedOnProgress:
      | ((p: {
          loadedBytes: number;
          totalBytes: number;
          percent: number | null;
          completedFiles: number;
          totalFiles: number;
          currentFileName?: string;
        }) => void)
      | undefined;
    const uploadGate = Promise.withResolvers<{ attachments: FileAttachment[] }>();
    vi.spyOn(daemonClient, 'uploadAttachments').mockImplementation(async (_wsId, _files, opts) => {
      if (opts && !(opts instanceof AbortSignal)) {
        capturedOnProgress = opts.onProgress;
      }
      return uploadGate.promise;
    });
    vi.spyOn(daemonClient, 'sendTurn').mockReturnValue(Promise.withResolvers<never>().promise);

    void useWorkbenchStore.getState().sendDraftMessage('Process archive');
    await vi.waitFor(() => {
      expect(capturedOnProgress).toBeDefined();
    });
    capturedOnProgress?.({
      loadedBytes: 420,
      totalBytes: 1000,
      percent: 42,
      completedFiles: 0,
      totalFiles: 1,
      currentFileName: '归档.zip',
    });

    const attStep = useWorkbenchStore
      .getState()
      .workspaceCreationJob?.steps.find((s) => s.key === 'attachments');
    expect(attStep?.state).toBe('running');
    expect(attStep?.progress?.percent).toBe(42);
    expect(attStep?.detail).toContain('归档.zip');

    uploadGate.resolve({
      attachments: [
        {
          id: 'att_z1',
          workspaceId: 'ws_up',
          kind: 'file',
          name: '归档.zip',
          mimeType: 'application/zip',
          sizeBytes: 1000,
          localPath: '/tmp/att_z1.zip',
          assetUrl: '/api/attachments/att_z1/raw',
        },
      ],
    });
    await vi.waitFor(() => {
      const doneStep = useWorkbenchStore
        .getState()
        .workspaceCreationJob?.steps.find((s) => s.key === 'attachments');
      expect(doneStep?.state).toBe('done');
      expect(doneStep?.progress).toBeUndefined();
    });
  });
});
