import type { ArtifactMeta, ButlerEntry, Session, WorkflowRun, Workspace } from '@izzy/shared';

export function makeTestWorkspace(
  id: string,
  title: string,
  lastUsedAt = 2,
  dirId = 'dir_acme',
): Workspace {
  return {
    id,
    directoryId: dirId,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    kind: 'git',
    title,
    sourcePath: '/repo/acme-backend',
    worktreePath: `/wt/${id}`,
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    status: 'active',
    createdAt: 1,
    lastUsedAt,
  };
}

export function makeTestSession(
  id: string,
  workspaceId: string,
  title: string,
  status: Session['status'],
  turnCount = 1,
): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title,
    provider: 'antigravity',
    providerLocked: true,
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'high',
    status,
    turnCount,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 2,
  };
}

export function makeAssistantEntry(
  id: string,
  seq: number,
  overrides: Partial<Extract<ButlerEntry, { role: 'assistant' }>> = {},
): Extract<ButlerEntry, { role: 'assistant' }> {
  return {
    id,
    seq,
    role: 'assistant',
    segmentId: 'seg_1',
    provider: 'antigravity',
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'high',
    bubbles: [{ id: 'b1', text: '处理进展如下。' }],
    steps: [],
    entityRefs: [],
    confirmations: [],
    status: 'completed',
    createdAt: Date.now(),
    completedAt: Date.now(),
    ...overrides,
  };
}

export function makeTestArtifact(
  id: string,
  kind: ArtifactMeta['kind'],
  title: string,
): ArtifactMeta {
  const mimeByKind: Record<ArtifactMeta['kind'], string> = {
    html: 'text/html',
    markdown: 'text/markdown',
    image: 'image/png',
    video: 'video/mp4',
  };
  return {
    id,
    workspaceId: 'ws_run',
    sessionId: 'ses_run',
    turnId: 'trn_1',
    kind,
    title,
    sourcePath: title,
    mimeType: mimeByKind[kind],
    sizeBytes: 2048,
    latestVersionId: `av_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 200,
  };
}

export function makeTestWorkflowRun(
  id: string,
  status: WorkflowRun['status'],
  name: string,
): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_run',
    templateId: 'wf_tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name,
    goal: 'Ship feature',
    status,
    currentNodeId: status === 'completed' ? null : 'n1',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '方案',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n2',
          kind: 'agent',
          title: '实现',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e1',
          from: 'n1',
          to: 'n2',
          label: '下一步',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: status === 'draft' ? 'pending' : 'done',
        round: status === 'draft' ? 0 : 1,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      },
      n2: {
        status: status === 'running' ? 'running' : 'pending',
        round: status === 'running' ? 1 : 0,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: status === 'completed' ? 300 : null,
  };
}
