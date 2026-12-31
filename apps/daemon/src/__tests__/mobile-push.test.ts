import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { WorkflowRun } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import { ButlerSegmentRepo } from '../butler/repos/butlerSegmentRepo';
import { ButlerWatchService } from '../butler/butlerWatchService';
import { DaemonDatabase } from '../db/database';
import { PairedDeviceRepo } from '../db/repos/pairedDeviceRepo';
import { PushSubscriptionRepo } from '../db/repos/pushSubscriptionRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TaskRepo } from '../db/repos/taskRepo';
import { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { EventBus } from '../http/wsHub';
import type {
  DesktopHostPresence,
  DesktopNotificationTransport,
} from '../mobile/desktopNotificationClient';
import {
  PushNotificationService,
  type PushNotificationPayload,
} from '../mobile/pushNotificationService';
import { VapidKeyStore } from '../mobile/vapidKeyStore';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true })));
});

function seedWorkspaceAndSession(db: DaemonDatabase) {
  const workspaceRepo = new WorkspaceRepo(db);
  const sessionRepo = new SessionRepo(db);
  const now = Date.now();
  const ws = workspaceRepo.insert({
    id: 'ws_push',
    directoryId: null,
    primarySessionId: 'ses_push',
    activeSessionId: 'ses_push',
    title: 'Izzy Mobile',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/izzy',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  });
  const ses = sessionRepo.insert({
    id: 'ses_push',
    workspaceId: ws.id,
    kind: 'primary',
    title: 'Implement Web Push',
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-5.4',
    thinkingLevel: 'medium',
    status: 'idle',
    turnCount: 0,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  const wfSes = sessionRepo.insert({
    id: 'ses_wf_node',
    workspaceId: ws.id,
    kind: 'workflow_node',
    title: 'Workflow Node Session',
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-5.4',
    thinkingLevel: 'medium',
    status: 'idle',
    turnCount: 0,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  return { workspaceRepo, sessionRepo, ws, ses, wfSes };
}

function makeWorkflowRun(
  status: WorkflowRun['status'],
  overrides: Partial<WorkflowRun> = {},
): WorkflowRun {
  const now = Date.now();
  return {
    id: 'wf_run_1',
    workspaceId: 'ws_push',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Release Pipeline',
    goal: 'Ship mobile PWA',
    status,
    currentNodeId: 'n1',
    graph: {
      nodes: [
        { id: 'n1',
          kind: 'agent', title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-5.4',
          thinkingLevel: 'medium',
          sop: '',
        },
        { id: 'n2',
          kind: 'agent', title: 'Review',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-5.4',
          thinkingLevel: 'medium',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e1',
          from: 'n1',
          to: 'n2',
          label: 'handoff',
          maxTraversals: 1,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: { status: 'done', round: 1, summary: 'Plan ready', artifactIds: [], sessionIds: [] },
      n2: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  };
}

function createFakeDesktopNotifier(opts: {
  getPresence: () => DesktopHostPresence;
  onShow: (payload: PushNotificationPayload) => boolean;
}): DesktopNotificationTransport {
  return {
    isAvailable: true,
    getPresence: async () => opts.getPresence(),
    showNotification: async (payload) => opts.onShow(payload),
  };
}

describe('VapidKeyStore', () => {
  it('generates, persists with 0600 mode, uses non-localhost subject, and reuses keys', async () => {
    const dir = await makeTempDir('izzy-vapid-');
    const store1 = new VapidKeyStore(dir);
    const keys1 = store1.getKeys();
    expect(keys1.publicKey.length).toBeGreaterThan(20);
    expect(keys1.privateKey.length).toBeGreaterThan(20);
    expect(keys1.subject).toBe('https://github.com/takeItIzzy/izzy');

    const stat = await fs.stat(store1.getFilePath());
    expect(stat.mode & 0o777).toBe(0o600);

    const store2 = new VapidKeyStore(dir);
    expect(store2.getKeys()).toEqual(keys1);
  });

  it('migrates legacy localhost subject in-place while preserving existing keypair', async () => {
    const dir = await makeTempDir('izzy-vapid-migrate-');
    const seedStore = new VapidKeyStore(dir);
    const original = seedStore.getKeys();
    const legacy = { ...original, subject: 'mailto:izzy@localhost' };
    await fs.writeFile(seedStore.getFilePath(), `${JSON.stringify(legacy, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });

    const migrated = new VapidKeyStore(dir).getKeys();
    expect(migrated.publicKey).toBe(original.publicKey);
    expect(migrated.privateKey).toBe(original.privateKey);
    expect(migrated.subject).toBe('https://github.com/takeItIzzy/izzy');

    const persisted = JSON.parse(await fs.readFile(seedStore.getFilePath(), 'utf8')) as {
      subject: string;
      publicKey: string;
      privateKey: string;
    };
    expect(persisted.subject).toBe('https://github.com/takeItIzzy/izzy');
    expect(persisted.publicKey).toBe(original.publicKey);
    const stat = await fs.stat(seedStore.getFilePath());
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it('respects IZZY_VAPID_SUBJECT env override when valid', async () => {
    const prev = process.env.IZZY_VAPID_SUBJECT;
    process.env.IZZY_VAPID_SUBJECT = 'mailto:ops@example.com';
    try {
      const dir = await makeTempDir('izzy-vapid-env-');
      const store = new VapidKeyStore(dir);
      const keys = store.getKeys();
      expect(keys.subject).toBe('mailto:ops@example.com');
    } finally {
      if (prev === undefined) {
        delete process.env.IZZY_VAPID_SUBJECT;
      } else {
        process.env.IZZY_VAPID_SUBJECT = prev;
      }
    }
  });
});

describe('PushNotificationService', () => {
  it('routes Butler, Agent, Workflow, and Task events with ButlerWatch dedup and global presence', async () => {
    const dir = await makeTempDir('izzy-push-svc-');
    const db = new DaemonDatabase(':memory:');
    const { workspaceRepo, sessionRepo } = seedWorkspaceAndSession(db);
    const deviceRepo = new PairedDeviceRepo(db);
    const pushRepo = new PushSubscriptionRepo(db);
    const taskRepo = new TaskRepo(db);
    const workflowRunRepo = new WorkflowRunRepo(db);
    const butlerSegmentRepo = new ButlerSegmentRepo(db);
    const butlerConfirmationRepo = new ButlerConfirmationRepo(db);
    const butlerEntryRepo = new ButlerEntryRepo(db, butlerConfirmationRepo);
    const eventBus = new EventBus();
    const vapidStore = new VapidKeyStore(dir);
    const butlerWatch = new ButlerWatchService({
      eventBus,
      isButlerRunning: () => true,
      triggerCallbackTurn: () => {},
    });

    const now = Date.now();
    deviceRepo.insert({
      id: 'dev_1',
      label: 'iPhone',
      tokenHash: 'hash_1',
      userAgent: 'iPhone',
      createdAt: now,
      lastSeenAt: now,
    });
    pushRepo.upsert({
      id: 'psh_1',
      deviceId: 'dev_1',
      endpoint: 'https://push.example/sub/1',
      p256dh: 'p256dh_key_value_123456',
      auth: 'auth_key_1234',
      now,
    });

    const mobileDelivered: PushNotificationPayload[] = [];
    const desktopDelivered: PushNotificationPayload[] = [];
    let currentTime = 100_000;
    let shouldReturn410 = false;
    let webVisible = false;
    let notificationsEnabled = true;
    let desktopShowResult = true;
    let desktopPresence: DesktopHostPresence = {
      available: true,
      windowFocused: false,
      screenLocked: true,
      systemIdleSec: 120,
    };

    eventBus.hasActiveVisibleClient = () => webVisible;

    const service = new PushNotificationService({
      pushRepo,
      vapidStore,
      workspaceRepo,
      sessionRepo,
      taskRepo,
      workflowRunRepo,
      butlerEntryRepo,
      butlerWatch,
      eventBus,
      desktopNotifier: createFakeDesktopNotifier({
        getPresence: () => desktopPresence,
        onShow: (payload) => {
          if (desktopShowResult) desktopDelivered.push(payload);
          return desktopShowResult;
        },
      }),
      isNotificationsEnabled: () => notificationsEnabled,
      now: () => currentTime,
      sendPush: async (_sub, payloadJson) => {
        if (shouldReturn410) {
          throw Object.assign(new Error('Gone'), { statusCode: 410 });
        }
        mobileDelivered.push(JSON.parse(payloadJson) as PushNotificationPayload);
      },
    });

    // Global presence: active Mac Izzy suppresses everything
    desktopPresence = {
      available: true,
      windowFocused: true,
      screenLocked: false,
      systemIdleSec: 5,
    };
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 't_suppressed_mac',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(0);
    expect(desktopDelivered).toHaveLength(0);

    // Global presence: active web/mobile WS suppresses everything
    desktopPresence = {
      available: true,
      windowFocused: false,
      screenLocked: true,
      systemIdleSec: 200,
    };
    webVisible = true;
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 't_suppressed_web',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(0);
    expect(desktopDelivered).toHaveLength(0);

    // Global presence: Mac active in another app sends desktop ONLY
    webVisible = false;
    desktopPresence = {
      available: true,
      windowFocused: false,
      screenLocked: false,
      systemIdleSec: 12,
    };
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 't_mac_only',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(desktopDelivered).toHaveLength(1);
    expect(mobileDelivered).toHaveLength(0);
    expect(desktopDelivered[0]?.url).toBe('/?ws=ws_push&ses=ses_push');

    // Global switch disables all delivery
    notificationsEnabled = false;
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 't_disabled',
      status: 'failed',
      completedAt: now,
    });
    await service.flush();
    expect(desktopDelivered).toHaveLength(1);
    expect(mobileDelivered).toHaveLength(0);
    notificationsEnabled = true;

    // Mac active but desktop showNotification returns false -> falls back to mobile Web Push
    desktopShowResult = false;
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 't_fallback',
      status: 'failed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(1);
    expect(mobileDelivered[0]?.title).toContain('执行失败');
    desktopShowResult = true;

    // Switch to away-from-Mac mode for remaining event rule checks
    desktopPresence = {
      available: true,
      windowFocused: false,
      screenLocked: true,
      systemIdleSec: 180,
    };

    // Active workflow run bound to ses_wf_node suppresses session-level pushes
    const activeWfRun = makeWorkflowRun('running', {
      id: 'wf_active_suppress',
      currentNodeId: 'n1',
      nodeStates: {
        n1: {
          status: 'running',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_wf_node'],
        },
        n2: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      },
    });
    workflowRunRepo.insert(activeWfRun);
    sessionRepo.adoptAsWorkflowNode('ses_wf_node', `${activeWfRun.id}:n1`, now);

    // Actively bound workflow_node session turn_finished & user_input_updated are suppressed
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_wf_node',
      turnId: 't_wf',
      status: 'completed',
      completedAt: now,
    });
    eventBus.publish({
      type: 'user_input_updated',
      sessionId: 'ses_wf_node',
      pending: {
        requestId: 'req_wf',
        sessionId: 'ses_wf_node',
        turnId: 't_wf',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: now,
        questions: [
          {
            id: 'q1',
            question: 'Ignore?',
            kind: 'text',
            required: true,
            allowCustomInput: true,
            options: [],
          },
        ],
      },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(1);

    // Once the workflow moves off n1, is historical round, or completes, follow-up turns DO push
    workflowRunRepo.update({ ...activeWfRun, currentNodeId: 'n2' });
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_wf_node',
      turnId: 't_wf_moved',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(2);
    expect(mobileDelivered[1]?.body).toContain('Workflow Node Session');

    workflowRunRepo.update({
      ...activeWfRun,
      currentNodeId: 'n1',
      nodeStates: {
        ...activeWfRun.nodeStates,
        n1: {
          ...activeWfRun.nodeStates.n1!,
          sessionIds: ['ses_wf_node', 'ses_wf_round2'],
        },
      },
    });
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_wf_node',
      turnId: 't_wf_hist',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(3);

    workflowRunRepo.update({
      ...activeWfRun,
      status: 'completed',
      currentNodeId: null,
      completedAt: now,
    });
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_wf_node',
      turnId: 't_wf_post',
      status: 'completed',
      completedAt: now,
    });
    currentTime += 5_000;
    eventBus.publish({
      type: 'user_input_updated',
      sessionId: 'ses_wf_node',
      pending: {
        requestId: 'req_wf_post',
        sessionId: 'ses_wf_node',
        turnId: 't_wf_post',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: now,
        questions: [
          {
            id: 'q1',
            question: 'Post workflow confirm?',
            kind: 'text',
            required: true,
            allowCustomInput: true,
            options: [],
          },
        ],
      },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(5);
    expect(mobileDelivered[4]?.body).toContain('Post workflow confirm?');
    mobileDelivered.splice(1);
    currentTime += 5_000;

    // Normal user_input pushes + 3s dedup suppresses duplicate
    eventBus.publish({
      type: 'user_input_updated',
      sessionId: 'ses_push',
      pending: {
        requestId: 'req_1',
        sessionId: 'ses_push',
        turnId: 'turn_1',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: now,
        questions: [
          {
            id: 'q1',
            question: 'Confirm deployment?',
            kind: 'text',
            required: true,
            allowCustomInput: true,
            options: [],
          },
        ],
      },
    });
    currentTime += 1_000;
    eventBus.publish({
      type: 'user_input_updated',
      sessionId: 'ses_push',
      pending: {
        requestId: 'req_2',
        sessionId: 'ses_push',
        turnId: 'turn_1',
        provider: 'codex',
        origin: 'codex_request_user_input',
        createdAt: now,
        questions: [
          {
            id: 'q1',
            question: 'Duplicate?',
            kind: 'text',
            required: true,
            allowCustomInput: true,
            options: [],
          },
        ],
      },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(2);
    expect(mobileDelivered[1]?.body).toBe('Confirm deployment?');

    // Workflow: draft/paused silent; node handoff pushes; ButlerWatch suppresses reportable terminal transition
    eventBus.publish({ type: 'workflow_run_upserted', run: makeWorkflowRun('draft') });
    eventBus.publish({ type: 'workflow_run_upserted', run: makeWorkflowRun('paused') });
    eventBus.publish({ type: 'workflow_run_upserted', run: makeWorkflowRun('running') });
    await service.flush();
    expect(mobileDelivered).toHaveLength(2);

    butlerWatch.watch([
      { kind: 'workflow_run', runId: 'wf_run_1', workspaceId: 'ws_push', name: 'Release Pipeline' },
    ]);
    eventBus.publish({
      type: 'workflow_run_upserted',
      run: makeWorkflowRun('running', {
        currentNodeId: 'n2',
        lastTraversedEdgeId: 'e1',
      }),
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(3);
    expect(mobileDelivered[2]?.title).toContain('进入「Review」');
    expect(mobileDelivered[2]?.body).toBe('Plan ready');

    // Reportable waiting_input claimed by ButlerWatch -> suppressed here
    eventBus.publish({
      type: 'workflow_run_upserted',
      run: makeWorkflowRun('waiting_input', {
        currentNodeId: 'n2',
        pendingQuestionPrompt: 'Approve step?',
      }),
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(3);

    // Unwatched workflow error pushes
    butlerWatch.unwatchWorkflowRun('wf_run_1');
    eventBus.publish({
      type: 'workflow_run_upserted',
      run: makeWorkflowRun('error', {
        currentNodeId: 'n2',
        errorMessage: 'Build failed',
      }),
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(4);
    expect(mobileDelivered[3]?.url).toBe('/?ws=ws_push&wf=wf_run_1');
    expect(mobileDelivered[3]?.title).toContain('执行异常');

    // ButlerWatch suppresses watched session turn_finished
    butlerWatch.watch([
      { kind: 'session', sessionId: 'ses_push', workspaceId: 'ws_push', title: 'Impl' },
    ]);
    butlerWatch.onSessionTurnSettled({
      workspaceId: 'ws_push',
      sessionId: 'ses_push',
      turnId: 'turn_watched',
      finalStatus: 'completed',
      replySummary: 'Done',
      artifactIds: [],
    });
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 'turn_watched',
      status: 'completed',
      completedAt: now,
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(4);

    // Task status transitions push; edit & archive do not
    const task = taskRepo.create({
      title: 'Fix push notifications',
      description: '',
      status: 'todo',
      priority: 'high',
      dueDate: null,
      workspaceIds: [],
      sortOrder: 1000,
      now,
    });
    eventBus.publish({ type: 'task_upserted', task });
    eventBus.publish({ type: 'task_upserted', task: { ...task, title: 'Renamed only' } });
    await service.flush();
    expect(mobileDelivered).toHaveLength(4);

    const movedTask = { ...task, title: 'Renamed only', status: 'review' as const };
    eventBus.publish({ type: 'task_upserted', task: movedTask });
    eventBus.publish({
      type: 'task_upserted',
      task: { ...movedTask, status: 'done', archivedAt: now },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(5);
    expect(mobileDelivered[4]?.url).toBe(`/?tab=tasks&task=${task.id}`);
    expect(mobileDelivered[4]?.title).toContain('待确认');

    // Butler: confirmation pushes once & suppresses completed for same entry; plain completed pushes; empty skipped; failed pushes
    const seg = butlerSegmentRepo.create(
      {
        provider: 'codex',
        handoffFromSeq: 0,
      },
      now,
    );
    const confirmEntry = butlerEntryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'codex',
      modelId: 'gpt-5.4',
      thinkingLevel: 'medium',
      status: 'running',
      bubbles: [{ id: 'b1', text: 'Need approval' }],
      createdAt: now,
    });
    const confirmCard = butlerConfirmationRepo.insert({
      entryId: confirmEntry.id,
      title: '归档工作区',
      summary: '确认归档 Izzy Mobile',
      confirmLabel: '确认',
      cancelLabel: '取消',
      actions: [],
      createdAt: now,
    });
    eventBus.publish({ type: 'butler_confirmation_upserted', confirmation: confirmCard });
    eventBus.publish({
      type: 'butler_entry_patched',
      entryId: confirmEntry.id,
      patch: { status: 'completed', completedAt: now },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(6);
    expect(mobileDelivered[5]?.title).toBe('管家 · 待确认');
    expect(mobileDelivered[5]?.url).toBe('/?view=butler');

    const replyEntry = butlerEntryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'codex',
      modelId: 'gpt-5.4',
      thinkingLevel: 'medium',
      status: 'completed',
      bubbles: [{ id: 'b2', text: '任务已完成，请查收' }],
      createdAt: now,
      completedAt: now,
    });
    eventBus.publish({
      type: 'butler_entry_patched',
      entryId: replyEntry.id,
      patch: { status: 'completed', completedAt: now },
    });
    const emptyEntry = butlerEntryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'codex',
      modelId: 'gpt-5.4',
      thinkingLevel: 'medium',
      status: 'completed',
      bubbles: [],
      createdAt: now,
      completedAt: now,
    });
    eventBus.publish({
      type: 'butler_entry_patched',
      entryId: emptyEntry.id,
      patch: { status: 'completed', completedAt: now },
    });
    const failedEntry = butlerEntryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'codex',
      modelId: 'gpt-5.4',
      thinkingLevel: 'medium',
      status: 'failed',
      errorMessage: 'Provider timeout',
      createdAt: now,
      completedAt: now,
    });
    eventBus.publish({
      type: 'butler_entry_patched',
      entryId: failedEntry.id,
      patch: { status: 'failed', errorMessage: 'Provider timeout', completedAt: now },
    });
    await service.flush();
    expect(mobileDelivered).toHaveLength(8);
    expect(mobileDelivered[6]?.title).toBe('管家 · 新消息');
    expect(mobileDelivered[6]?.body).toBe('任务已完成，请查收');
    expect(mobileDelivered[7]?.title).toBe('管家 · 执行失败');
    expect(mobileDelivered[7]?.body).toBe('Provider timeout');

    // 410 prunes dead endpoint
    shouldReturn410 = true;
    currentTime += 5_000;
    eventBus.publish({
      type: 'turn_finished',
      sessionId: 'ses_push',
      turnId: 'turn_410',
      status: 'failed',
      completedAt: now,
    });
    await service.flush();
    expect(pushRepo.listAllEnabled()).toHaveLength(0);

    butlerWatch.dispose();
    service.dispose();
    db.close();
  });

  it('registers and deletes push subscriptions over HTTP only for paired_device credentials', async () => {
    const dir = await makeTempDir('izzy-push-http-');
    const config = loadDaemonConfig({ izzyHome: dir, token: 'host-secret-token' });
    const container = createDaemonContainer(config, {
      sendPush: async () => {},
      tailscaleDetector: { detectHttpsOrigin: async () => null },
    });

    try {
      const startRes = await container.app.request('/api/mobile/pair/start', {
        method: 'POST',
        headers: { authorization: 'Bearer host-secret-token' },
      });
      const { pairing } = (await startRes.json()) as { pairing: { code: string } };
      const exchangeRes = await container.app.request('/api/mobile/pair/exchange', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: pairing.code, label: 'Test iPhone' }),
      });
      const cookie = exchangeRes.headers.get('set-cookie')?.split(';')[0] ?? '';

      const keyRes = await container.app.request('/api/mobile/push/public-key', {
        headers: { cookie },
      });
      expect(keyRes.status).toBe(200);
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      expect(publicKey.length).toBeGreaterThan(20);

      const hostPut = await container.app.request('/api/mobile/push/subscription', {
        method: 'PUT',
        headers: {
          authorization: 'Bearer host-secret-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          endpoint: 'https://push.example/host',
          keys: { p256dh: 'p256dh_key_value_123456', auth: 'auth_key_1234' },
        }),
      });
      expect(hostPut.status).toBe(403);

      const putRes = await container.app.request('/api/mobile/push/subscription', {
        method: 'PUT',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example/device/1',
          keys: { p256dh: 'p256dh_key_value_123456', auth: 'auth_key_1234' },
        }),
      });
      expect(putRes.status).toBe(204);

      const listRes = await container.app.request('/api/mobile/devices', {
        headers: { authorization: 'Bearer host-secret-token' },
      });
      const { devices } = (await listRes.json()) as {
        devices: Array<{ pushEnabled: boolean }>;
      };
      expect(devices[0]?.pushEnabled).toBe(true);

      const delRes = await container.app.request('/api/mobile/push/subscription', {
        method: 'DELETE',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: 'https://push.example/device/1' }),
      });
      expect(delRes.status).toBe(204);
    } finally {
      await container.close();
    }
  });
});
