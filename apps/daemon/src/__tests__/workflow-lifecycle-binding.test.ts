import {
  type ServerWsEvent,
  type Session,
  type WorkflowRun,
  type Workspace,
} from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { ArtifactRepo } from '../db/repos/artifactRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import { dispatchDynamicSubworkflowOp } from '../workflows/workflowDynamicDispatchOps';
import { WorkflowExecutionEngine } from '../workflows/workflowExecutionEngine';

function createHarness() {
  const db = new DaemonDatabase(':memory:');
  const workspaceRepo = new WorkspaceRepo(db);
  const sessionRepo = new SessionRepo(db);
  const artifactRepo = new ArtifactRepo(db);
  const workflowTemplateRepo = new WorkflowTemplateRepo(db);
  const workflowRunRepo = new WorkflowRunRepo(db);
  const eventBus = new EventBus();
  const events: ServerWsEvent[] = [];
  eventBus.subscribe((ev) => events.push(ev));

  const now = 1_760_000_000_000;
  const workspace: Workspace = workspaceRepo.insert({
    id: 'ws_lc',
    directoryId: null,
    primarySessionId: 'ses_n1_old',
    activeSessionId: 'ses_n1_old',
    title: 'Lifecycle WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/ws_lc',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  });

  const makeNodeSession = (id: string, link: string, overrides: Partial<Session> = {}): Session =>
    sessionRepo.insert({
      id,
      workspaceId: workspace.id,
      kind: 'workflow_node',
      title: id,
      provider: 'codex',
      providerLocked: false,
      modelId: 'm1',
      thinkingLevel: 'high',
      workflowNodeRunId: link,
      status: 'idle',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });

  let activeTurnId: string | undefined;
  const orchestrator = {
    getActiveTurnId: () => activeTurnId,
    hasPendingUserInput: () => false,
    isSessionRunning: () => false,
    waitForIdle: async () => {},
    sendTurn: async () => {},
    interruptSession: async () => {},
    resumeSession: async () => {},
    appendTurnWorkflowRunRef: vi.fn(),
    enqueueMessage: vi.fn(async () => {}),
  } as unknown as SessionOrchestrator;

  const processPool = {
    evict: vi.fn(async () => {}),
  } as unknown as ProviderProcessPool;

  const executionEngine = new WorkflowExecutionEngine({
    db,
    sessionRepo,
    artifactRepo,
    artifactService: {} as never,
    workflowRunRepo,
    processPool,
    eventBus,
    orchestrator,
  });

  const baseGraph: WorkflowRun['graph'] = {
    nodes: [
      {
        id: 'n1',
        kind: 'agent',
        title: 'Build',
        mode: 'auto',
        reentry: 'new',
        provider: 'codex',
        modelId: 'm1',
        thinkingLevel: 'high',
        sop: '',
      },
      {
        id: 'n2',
        kind: 'agent',
        title: 'Verify',
        mode: 'auto',
        reentry: 'new',
        provider: 'codex',
        modelId: 'm1',
        thinkingLevel: 'high',
        sop: '',
      },
    ],
    edges: [
      {
        id: 'e_1_2',
        from: 'n1',
        to: 'n2',
        label: 'next',
        maxTraversals: null,
        onLimitReached: 'pause',
      },
    ],
  };

  const makeRun = (overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
    id: 'wfr_lc',
    workspaceId: workspace.id,
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'LC Run',
    goal: 'test',
    status: 'running',
    currentNodeId: 'n1',
    graph: baseGraph,
    edgeTraversals: { e_1_2: 0 },
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: 'running',
        round: 2,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_n1_old', 'ses_n1_cur'],
      },
      n2: {
        status: 'pending',
        round: 0,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  });

  return {
    db,
    workspace,
    sessionRepo,
    artifactRepo,
    workflowTemplateRepo,
    workflowRunRepo,
    eventBus,
    events,
    orchestrator,
    executionEngine,
    makeNodeSession,
    makeRun,
    setActiveTurnId: (id: string | undefined) => {
      activeTurnId = id;
    },
    now,
  };
}

describe('workflow_node lifecycle binding', () => {
  it('ignores historical reentry=new rounds on lifecycle hooks and rejects handoff with 409', async () => {
    const h = createHarness();
    h.makeNodeSession('ses_n1_old', 'wfr_lc:n1');
    h.makeNodeSession('ses_n1_cur', 'wfr_lc:n1');
    const run = h.workflowRunRepo.insert(h.makeRun({ status: 'paused' }));
    h.events.length = 0;

    h.executionEngine.onTurnStarted({ sessionId: 'ses_n1_old' });
    h.executionEngine.onTurnSettled({
      sessionId: 'ses_n1_old',
      turnId: 'trn_old',
      turnSeq: 2,
      finalStatus: 'failed',
      replySummary: 'old fail',
      artifactIds: [],
      errorMessage: 'should not leak',
    });
    h.executionEngine.onUserInputChanged({
      sessionId: 'ses_n1_old',
      pending: {
        requestId: 'req_old',
        sessionId: 'ses_n1_old',
        turnId: 'trn_old',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: h.now,
        questions: [
          {
            id: 'q1',
            kind: 'text',
            question: 'Old?',
            options: [],
            required: true,
            allowCustomInput: true,
          },
        ],
      },
    });

    expect(h.workflowRunRepo.findById(run.id)?.status).toBe('paused');
    expect(h.events).toHaveLength(0);

    h.workflowRunRepo.update({ ...run, status: 'running' });
    await expect(
      h.executionEngine.handleCompleteWorkflowNode({
        sessionId: 'ses_n1_old',
        summary: 'stale handoff',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('dispatches dynamic subworkflow standalone from a completed workflow_node without reviving parent run', () => {
    const h = createHarness();
    h.makeNodeSession('ses_n2_done', 'wfr_lc:n2');
    h.workflowRunRepo.insert(
      h.makeRun({
        status: 'completed',
        currentNodeId: null,
        completedAt: h.now,
        nodeStates: {
          n1: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: ['ses_n1_cur'] },
          n2: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: ['ses_n2_done'] },
        },
      }),
    );

    const enterNodeSpy = vi.spyOn(h.executionEngine, 'enterNode').mockImplementation(({ run }) => ({
      run,
      session: h.sessionRepo.findById('ses_n2_done')!,
    }));

    const result = dispatchDynamicSubworkflowOp(
      {
        db: h.db,
        artifactRepo: h.artifactRepo,
        workflowTemplateRepo: h.workflowTemplateRepo,
        workflowRunRepo: h.workflowRunRepo,
        eventBus: h.eventBus,
        executionEngine: h.executionEngine,
        orchestrator: h.orchestrator,
      },
      {
        callerSessionId: 'ses_n2_done',
        workspaceId: h.workspace.id,
        sessionKind: 'workflow_node',
        graph: {
          nodes: [
            {
              id: 'sub_n1',
              kind: 'agent',
              title: 'Sub',
              mode: 'auto',
              reentry: 'reuse',
              provider: 'codex',
              modelId: 'm1',
              thinkingLevel: 'high',
              sop: '',
            },
          ],
          edges: [],
        },
        goal: 'follow-up subflow',
        suspendParent: true,
      },
      () => {},
    );

    expect(enterNodeSpy).toHaveBeenCalledOnce();
    expect(result.parentSuspended).toBe(false);
    expect(result.childRun.parentRunId).toBeNull();
    expect(result.childRun.parentNodeId).toBeNull();
    expect(result.childRun.parentSessionId).toBe('ses_n2_done');
    expect(result.depth).toBe(0);
    expect(h.workflowRunRepo.findById('wfr_lc')?.status).toBe('completed');
    expect(h.workflowRunRepo.findById('wfr_lc')?.currentNodeId).toBeNull();
  });

  it('clears unread on traversed handoff settle but preserves unread on terminal completion and follow-up turns', async () => {
    const h = createHarness();
    h.makeNodeSession('ses_n1_cur', 'wfr_lc:n1');
    h.workflowRunRepo.insert(h.makeRun());
    vi.spyOn(h.executionEngine, 'dispatchTurnAsync').mockImplementation(() => {});

    // Traversed handoff from n1 -> n2 with active turn trn_1 (seq 1)
    h.setActiveTurnId('trn_1');
    await h.executionEngine.handleCompleteWorkflowNode({
      sessionId: 'ses_n1_cur',
      edgeId: 'e_1_2',
      summary: 'handed off',
    });

    // Simulate turn completion persistence + onTurnSettled
    h.sessionRepo.markTurnCompleted('ses_n1_cur', 'idle', 1, h.now + 10);
    h.events.length = 0;
    h.executionEngine.onTurnSettled({
      sessionId: 'ses_n1_cur',
      turnId: 'trn_1',
      turnSeq: 1,
      finalStatus: 'completed',
      replySummary: 'handed off',
      artifactIds: [],
    });
    const traversedSes = h.sessionRepo.findById('ses_n1_cur')!;
    expect(traversedSes.lastCompletedTurnSeq).toBe(1);
    expect(traversedSes.lastReadTurnSeq).toBe(1);
    expect(h.events.some((e) => e.type === 'session_read_updated' && e.lastReadTurnSeq === 1)).toBe(
      true,
    );

    // Follow-up turn on n1 after workflow moved to n2 stays unread
    h.sessionRepo.markTurnCompleted('ses_n1_cur', 'idle', 2, h.now + 20);
    h.events.length = 0;
    h.executionEngine.onTurnSettled({
      sessionId: 'ses_n1_cur',
      turnId: 'trn_followup',
      turnSeq: 2,
      finalStatus: 'completed',
      replySummary: 'follow-up done',
      artifactIds: [],
    });
    expect(h.sessionRepo.findById('ses_n1_cur')?.lastReadTurnSeq).toBe(1);
    expect(h.events.some((e) => e.type === 'session_read_updated')).toBe(false);

    // Terminal handoff on n2 preserves unread
    const runAtN2 = h.workflowRunRepo.findById('wfr_lc')!;
    const n2Sid = runAtN2.nodeStates.n2!.sessionIds[0]!;
    h.setActiveTurnId('trn_final');
    await h.executionEngine.handleCompleteWorkflowNode({
      sessionId: n2Sid,
      summary: 'all done',
    });
    h.sessionRepo.setStatus(n2Sid, 'idle', h.now + 30);
    h.sessionRepo.markTurnCompleted(n2Sid, 'idle', 1, h.now + 30);
    // Open tab so unread tracking applies
    h.db.sqlite.prepare('UPDATE sessions SET closed_at = NULL WHERE id = ?').run(n2Sid);
    h.sessionRepo.markTurnCompleted(n2Sid, 'idle', 1, h.now + 31);
    h.events.length = 0;
    h.executionEngine.onTurnSettled({
      sessionId: n2Sid,
      turnId: 'trn_final',
      turnSeq: 1,
      finalStatus: 'completed',
      replySummary: 'all done',
      artifactIds: [],
    });
    expect(h.workflowRunRepo.findById('wfr_lc')?.status).toBe('completed');
    expect(h.sessionRepo.findById(n2Sid)?.lastCompletedTurnSeq).toBe(1);
    expect(h.sessionRepo.findById(n2Sid)?.lastReadTurnSeq).toBe(0);
    expect(h.events.some((e) => e.type === 'session_read_updated')).toBe(false);
  });
});
