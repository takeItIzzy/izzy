import type { DirtyLruConflictDetails, Session, WorkDirectory, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import * as notifyToastModule from '@/components/patterns/notifyToast';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { DRAFT_WORKSPACE_COMPOSER_KEY } from '../sessionTabsSlice';
import { DEFAULT_DRAFT_COMPOSER } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { formatWorkspaceCreationErrorToast } from '../workspaceCreationSteps';

const gitDir: WorkDirectory = {
  id: 'dir_git',
  name: 'demo-repo',
  path: '/tmp/demo-repo',
  kind: 'git',
  defaultRef: 'origin/main',
  collapsed: false,
  createdAt: 100,
};

function makeWorkspace(id: string, title = '新工作区'): Workspace {
  return {
    id,
    directoryId: gitDir.id,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title,
    kind: 'git',
    status: 'active',
    sourcePath: gitDir.path,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 200,
    createdAt: 200,
  };
}

function makeSession(wsId: string): Session {
  return {
    id: `ses_${wsId}`,
    workspaceId: wsId,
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
}

function seedDraft() {
  useWorkbenchStore.setState({
    ...INITIAL_ENTITIES_STATE,
    directoriesById: { [gitDir.id]: gitDir },
    directoryOrder: [gitDir.id],
    activeWorkspaceId: null,
    mainView: 'workspace',
    rightDrawerMode: 'closed',
    draftComposer: {
      directoryId: gitDir.id,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    },
    composerTextBySessionKey: {
      [DRAFT_WORKSPACE_COMPOSER_KEY]: 'Run background setup',
    },
  });
}

describe('workspaceCreation background & toast behaviors', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      mainView: 'workspace',
      rightDrawerMode: 'closed',
      workspaceCreationJob: null,
      draftPendingAttachments: [],
      composerTextBySessionKey: {},
      draftComposer: { ...DEFAULT_DRAFT_COMPOSER },
      pendingDirtyLru: null,
    });
  });

  it('formats error toast message with fallback and avoids duplicated prefix', () => {
    expect(formatWorkspaceCreationErrorToast()).toBe('创建工作区失败');
    expect(formatWorkspaceCreationErrorToast('   ')).toBe('创建工作区失败');
    expect(formatWorkspaceCreationErrorToast('网络中断')).toBe('创建工作区失败：网络中断');
    expect(formatWorkspaceCreationErrorToast('创建工作区失败：超时')).toBe('创建工作区失败：超时');
  });

  it('notifies user when a second draft workspace creation is blocked by an active job', async () => {
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => {});
    seedDraft();
    const createGate = Promise.withResolvers<{ workspace: Workspace; session: Session }>();
    vi.spyOn(daemonClient, 'createWorkspace').mockReturnValue(createGate.promise);

    const first = useWorkbenchStore.getState().startDraftWorkspaceCreation('first');
    expect(useWorkbenchStore.getState().workspaceCreationJob?.phase).toBe('provisioning');

    const second = await useWorkbenchStore.getState().startDraftWorkspaceCreation('second');
    expect(second).toBe(false);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith('info', '已有工作区正在创建中，请稍候');

    createGate.reject(new Error('abort test'));
    await first;
  });

  it('toasts on attachment upload failure and falls back when error is non-Error or blank', async () => {
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-1');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    seedDraft();

    const ws = makeWorkspace('ws_up');
    const ses = makeSession('ws_up');
    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValue({ workspace: ws, session: ses });
    const uploadSpy = vi
      .spyOn(daemonClient, 'uploadAttachments')
      .mockRejectedValueOnce(new Error('上传超时'))
      .mockRejectedValueOnce('raw string failure');

    const file = new File([new Uint8Array([1, 2, 3])], 'note.txt', { type: 'text/plain' });
    const ok1 = await useWorkbenchStore.getState().startDraftWorkspaceCreation('hello', [file]);
    expect(ok1).toBe(false);
    expect(useWorkbenchStore.getState().workspaceCreationJob?.phase).toBe('error');
    expect(toastSpy).toHaveBeenNthCalledWith(1, 'error', '创建工作区失败：上传超时');

    await useWorkbenchStore.getState().retryWorkspaceCreation();
    expect(uploadSpy).toHaveBeenCalledTimes(2);
    expect(toastSpy).toHaveBeenNthCalledWith(2, 'error', '创建工作区失败');
  });

  it('deduplicates WS + HTTP errors, suppresses toast for dirty LRU conflict, and toasts again after retry', async () => {
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => {});
    seedDraft();

    const ws = makeWorkspace('ws_ws');
    const ses = makeSession('ws_ws');
    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValue({ workspace: ws, session: ses });

    // Case A: WS error arrives before HTTP rejection -> single toast
    const sendGate1 = Promise.withResolvers<never>();
    const sendSpy = vi.spyOn(daemonClient, 'sendTurn').mockReturnValueOnce(sendGate1.promise);
    const p1 = useWorkbenchStore.getState().startDraftWorkspaceCreation('test ws first');
    await Promise.resolve();
    await Promise.resolve();

    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 1,
      type: 'workspace_setup_progress',
      workspaceId: ws.id,
      sessionId: ses.id,
      stage: 'session_connect',
      status: 'error',
      errorMessage: '模型连接失败',
      ts: 1000,
    });
    sendGate1.reject(new Error('模型连接失败'));
    expect(await p1).toBe(false);
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(toastSpy).toHaveBeenCalledWith('error', '创建工作区失败：模型连接失败');

    // Case B: Retry fails via HTTP rejection first, then WS error arrives -> single new toast
    const sendGate2 = Promise.withResolvers<never>();
    sendSpy.mockReturnValueOnce(sendGate2.promise);
    const p2 = useWorkbenchStore.getState().retryWorkspaceCreation();
    sendGate2.reject(new Error('HTTP 失败'));
    await p2;
    expect(useWorkbenchStore.getState().workspaceCreationJob?.phase).toBe('error');
    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 2,
      type: 'workspace_setup_progress',
      workspaceId: ws.id,
      sessionId: ses.id,
      stage: 'session_connect',
      status: 'error',
      errorMessage: 'WS 重复错误',
      ts: 2000,
    });
    expect(toastSpy).toHaveBeenCalledTimes(2);
    expect(toastSpy).toHaveBeenNthCalledWith(2, 'error', '创建工作区失败：HTTP 失败');

    // Case C: Dirty LRU conflict sets pendingDirtyLru without error toast
    const lruDetails: DirtyLruConflictDetails = {
      maxWorktrees: 15,
      dirtyCandidates: [
        {
          workspaceId: 'ws_old',
          title: 'old',
          lastUsedAt: 100,
          dirtyFiles: [{ path: 'a.ts', status: 'modified' }],
          unreferencedCommits: 0,
        },
      ],
    };
    sendSpy.mockRejectedValueOnce(
      new DaemonApiError(409, 'WORKTREE_LRU_DIRTY_BLOCKED', 'worktree full', lruDetails),
    );
    await useWorkbenchStore.getState().retryWorkspaceCreation();
    expect(useWorkbenchStore.getState().pendingDirtyLru).not.toBeNull();
    expect(useWorkbenchStore.getState().workspaceCreationJob?.phase).toBe('error');
    expect(toastSpy).toHaveBeenCalledTimes(2);

    // WS dirty LRU error also does not toast
    useWorkbenchStore.setState((s) => ({
      workspaceCreationJob: s.workspaceCreationJob
        ? { ...s.workspaceCreationJob, phase: 'provisioning' }
        : null,
    }));
    useWorkbenchStore.getState().applyWorkspaceSetupProgress({
      eventSeq: 3,
      type: 'workspace_setup_progress',
      workspaceId: ws.id,
      sessionId: ses.id,
      stage: 'lru_evict',
      status: 'error',
      errorCode: 'WORKTREE_LRU_DIRTY_BLOCKED',
      errorMessage: 'worktree full',
      ts: 3000,
    });
    expect(toastSpy).toHaveBeenCalledTimes(2);
  });

  it('preserves activeWorkspaceId and rightDrawerMode when user navigated away before createWorkspace resolved', async () => {
    const otherWs = makeWorkspace('ws_other', 'Other');
    const createdWs = makeWorkspace('ws_bg', '新工作区');
    const createdSes = makeSession('ws_bg');

    seedDraft();
    useWorkbenchStore.setState({
      workspacesById: { [otherWs.id]: otherWs },
      workspaceOrder: [otherWs.id],
    });

    const createGate = Promise.withResolvers<{ workspace: Workspace; session: Session }>();
    vi.spyOn(daemonClient, 'createWorkspace').mockReturnValueOnce(createGate.promise);
    const uploadSpy = vi.spyOn(daemonClient, 'uploadAttachments').mockResolvedValueOnce({
      attachments: [
        {
          id: 'att_1',
          workspaceId: createdWs.id,
          name: 'bg.txt',
          mimeType: 'text/plain',
          kind: 'file',
          sizeBytes: 3,
          localPath: '/tmp/bg.txt',
          assetUrl: '/api/attachments/att_1/raw',
        },
      ],
    });
    const sendSpy = vi.spyOn(daemonClient, 'sendTurn').mockResolvedValueOnce({
      turn: {
        id: 'trn_bg',
        sessionId: createdSes.id,
        seq: 1,
        userText: 'bg',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 300,
      },
      workspace: createdWs,
      session: { ...createdSes, providerLocked: true, status: 'running', turnCount: 1 },
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:bg');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const file = new File([new Uint8Array([1, 2, 3])], 'bg.txt', { type: 'text/plain' });
    const runPromise = useWorkbenchStore.getState().startDraftWorkspaceCreation('bg', [file]);

    // Simulate user switching to another workspace while createWorkspace is in flight
    useWorkbenchStore.setState({ activeWorkspaceId: otherWs.id, rightDrawerMode: 'artifacts' });
    createGate.resolve({ workspace: createdWs, session: createdSes });

    expect(await runPromise).toBe(true);
    const afterWsSwitch = useWorkbenchStore.getState();
    expect(afterWsSwitch.activeWorkspaceId).toBe(otherWs.id);
    expect(afterWsSwitch.rightDrawerMode).toBe('artifacts');
    expect(afterWsSwitch.workspacesById[createdWs.id]).toBeDefined();
    expect(afterWsSwitch.workspaceCreationJob?.workspaceId).toBe(createdWs.id);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Also verify non-workspace mainView prevents stealing focus
    useWorkbenchStore.setState({
      workspaceCreationJob: null,
      activeWorkspaceId: null,
      mainView: 'tasks',
      rightDrawerMode: 'task',
    });
    const createdWs2 = makeWorkspace('ws_bg2', '新工作区 2');
    const createdSes2 = makeSession('ws_bg2');
    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValueOnce({
      workspace: createdWs2,
      session: createdSes2,
    });
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValueOnce({
      turn: {
        id: 'trn_bg2',
        sessionId: createdSes2.id,
        seq: 1,
        userText: 'bg2',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 400,
      },
      workspace: createdWs2,
      session: { ...createdSes2, providerLocked: true, status: 'running', turnCount: 1 },
    });

    expect(await useWorkbenchStore.getState().startDraftWorkspaceCreation('bg2')).toBe(true);
    const afterTasks = useWorkbenchStore.getState();
    expect(afterTasks.activeWorkspaceId).toBeNull();
    expect(afterTasks.mainView).toBe('tasks');
    expect(afterTasks.rightDrawerMode).toBe('task');
    expect(afterTasks.workspacesById[createdWs2.id]).toBeDefined();
  });
});
