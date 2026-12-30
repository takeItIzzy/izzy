import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DesktopBrowserActData,
  DesktopBrowserCheckMountedData,
  DesktopBrowserEvalData,
  DesktopBrowserInspectData,
  DesktopBrowserRpcRequest,
  DesktopBrowserScreenshotData,
} from '@izzy/shared';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { EventBus } from '../http/wsHub';
import { AsyncLock } from '../worktree/asyncLock';
import { DesktopBrowserRpcError, type DesktopBrowserClient } from './desktopBrowserClient';

const MOUNT_WAIT_TIMEOUT_MS = 8_000;
const PULSE_THROTTLE_MS = 250;

interface WorkspaceActivityEntry {
  activeOps: number;
  activeTurnSessions: Set<string>;
  pulseSeq: number;
  lastPulseTs: number;
  lastAction?: string;
}

export interface BrowserOpMeta {
  readonly sessionId?: string;
}

export type InspectBrowserOptions = Omit<
  Extract<DesktopBrowserRpcRequest, { op: 'inspect' }>,
  'op' | 'workspaceId'
>;
export type ScreenshotBrowserOptions = Omit<
  Extract<DesktopBrowserRpcRequest, { op: 'screenshot' }>,
  'op' | 'workspaceId'
> & { readonly savePath?: string };
export type ActBrowserOptions = Omit<
  Extract<DesktopBrowserRpcRequest, { op: 'act' }>,
  'op' | 'workspaceId'
>;
export type EvalBrowserOptions = Omit<
  Extract<DesktopBrowserRpcRequest, { op: 'evaluate' }>,
  'op' | 'workspaceId'
>;

function resolveContainedPath(rootDir: string, candidatePath: string): string {
  const rootAbs = path.resolve(rootDir);
  const resolved = path.isAbsolute(candidatePath)
    ? path.resolve(candidatePath)
    : path.resolve(rootAbs, candidatePath);
  const rel = path.relative(rootAbs, resolved);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Screenshot savePath must stay inside workspace root: ${rootAbs}`);
  }
  return resolved;
}

/**
 * Coordinates workspace-scoped built-in browser operations across the daemon EventBus
 * and the Electron main-process browser bridge, guaranteeing serialization, silent on-demand
 * mounting, accurate running-state signaling, and partition cleanup on workspace teardown.
 */
export class BrowserControllerService {
  private readonly locks = new Map<string, AsyncLock>();
  private readonly activity = new Map<string, WorkspaceActivityEntry>();
  private isSessionTurnActive?: (sessionId: string) => boolean;

  constructor(
    private readonly client: DesktopBrowserClient,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly eventBus: EventBus,
  ) {}

  setTurnActiveChecker(fn: (sessionId: string) => boolean): void {
    this.isSessionTurnActive = fn;
  }

  private getLock(workspaceId: string): AsyncLock {
    let lock = this.locks.get(workspaceId);
    if (!lock) {
      lock = new AsyncLock();
      this.locks.set(workspaceId, lock);
    }
    return lock;
  }

  private getActivity(workspaceId: string): WorkspaceActivityEntry {
    let entry = this.activity.get(workspaceId);
    if (!entry) {
      entry = { activeOps: 0, activeTurnSessions: new Set(), pulseSeq: 0, lastPulseTs: 0 };
      this.activity.set(workspaceId, entry);
    }
    return entry;
  }

  private publishActivity(workspaceId: string, entry: WorkspaceActivityEntry): void {
    this.eventBus.publish({
      type: 'browser_activity_updated',
      workspaceId,
      running: entry.activeOps > 0 || entry.activeTurnSessions.size > 0,
      activeOps: entry.activeOps,
      ...(entry.lastAction ? { lastAction: entry.lastAction } : {}),
      pulseSeq: entry.pulseSeq,
    });
  }

  releaseSessionTurn(workspaceId: string, sessionId: string): void {
    const entry = this.activity.get(workspaceId);
    if (!entry) return;
    if (!entry.activeTurnSessions.delete(sessionId)) return;
    if (entry.activeOps === 0 && entry.activeTurnSessions.size === 0) {
      this.publishActivity(workspaceId, entry);
    }
  }

  private async ensureMounted(workspaceId: string): Promise<void> {
    const first = await this.client.call<DesktopBrowserCheckMountedData>({
      op: 'check_mounted',
      workspaceId,
    });
    if (first.mounted) return;

    this.eventBus.publish({ type: 'browser_ensure_mounted', workspaceId });
    const afterWait = await this.client.call<DesktopBrowserCheckMountedData>(
      {
        op: 'check_mounted',
        workspaceId,
        waitMs: MOUNT_WAIT_TIMEOUT_MS,
      },
      MOUNT_WAIT_TIMEOUT_MS + 4_000,
    );
    if (!afterWait.mounted) {
      throw new DesktopBrowserRpcError(
        'NOT_MOUNTED',
        `Timed out waiting for workspace "${workspaceId}" built-in browser to mount silently.`,
      );
    }
  }

  private async runWorkspaceOp<T>(
    workspaceId: string,
    actionLabel: string,
    pulse: boolean,
    meta: BrowserOpMeta | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const entry = this.getActivity(workspaceId);
    const wasRunning = entry.activeOps > 0 || entry.activeTurnSessions.size > 0;
    entry.activeOps += 1;
    entry.lastAction = actionLabel;
    if (meta?.sessionId && this.isSessionTurnActive?.(meta.sessionId)) {
      entry.activeTurnSessions.add(meta.sessionId);
    }
    const now = Date.now();
    let pulsedNow = false;
    if (pulse && now - entry.lastPulseTs >= PULSE_THROTTLE_MS) {
      entry.pulseSeq += 1;
      entry.lastPulseTs = now;
      pulsedNow = true;
    }
    if (!wasRunning || pulsedNow) {
      this.publishActivity(workspaceId, entry);
    }

    try {
      return await this.getLock(workspaceId).runExclusive(async () => {
        await this.ensureMounted(workspaceId);
        return fn();
      });
    } finally {
      entry.activeOps = Math.max(0, entry.activeOps - 1);
      if (meta?.sessionId && !this.isSessionTurnActive?.(meta.sessionId)) {
        entry.activeTurnSessions.delete(meta.sessionId);
      }
      if (entry.activeOps === 0 && entry.activeTurnSessions.size === 0) {
        this.publishActivity(workspaceId, entry);
      }
    }
  }

  inspect(
    workspaceId: string,
    opts: InspectBrowserOptions,
    meta?: BrowserOpMeta,
  ): Promise<DesktopBrowserInspectData> {
    return this.runWorkspaceOp(workspaceId, 'browser_inspect', false, meta, () =>
      this.client.call<DesktopBrowserInspectData>({
        op: 'inspect',
        workspaceId,
        ...opts,
      }),
    );
  }

  screenshot(
    workspaceId: string,
    opts: ScreenshotBrowserOptions,
    meta?: BrowserOpMeta,
  ): Promise<DesktopBrowserScreenshotData & { savedPath?: string }> {
    return this.runWorkspaceOp(workspaceId, 'browser_screenshot', true, meta, async () => {
      const { savePath, ...rpcOpts } = opts;
      const result = await this.client.call<DesktopBrowserScreenshotData>({
        op: 'screenshot',
        workspaceId,
        ...rpcOpts,
      });

      if (!savePath?.trim()) {
        return result;
      }

      const workspace = this.workspaceRepo.findById(workspaceId);
      const rootDir = workspace?.worktreePath ?? workspace?.sourcePath;
      if (!rootDir) {
        throw new Error(`Workspace not found for screenshot savePath: ${workspaceId}`);
      }
      const targetPath = resolveContainedPath(rootDir, savePath.trim());
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, Buffer.from(result.dataBase64, 'base64'));
      return { ...result, savedPath: targetPath };
    });
  }

  act(
    workspaceId: string,
    opts: ActBrowserOptions,
    meta?: BrowserOpMeta,
  ): Promise<DesktopBrowserActData> {
    return this.runWorkspaceOp(workspaceId, 'browser_act', true, meta, () =>
      this.client.call<DesktopBrowserActData>(
        {
          op: 'act',
          workspaceId,
          ...opts,
        },
        45_000,
      ),
    );
  }

  evaluate(
    workspaceId: string,
    opts: EvalBrowserOptions,
    meta?: BrowserOpMeta,
  ): Promise<DesktopBrowserEvalData> {
    return this.runWorkspaceOp(workspaceId, 'browser_eval', true, meta, () =>
      this.client.call<DesktopBrowserEvalData>({
        op: 'evaluate',
        workspaceId,
        ...opts,
      }),
    );
  }

  async clearWorkspacePartition(workspaceId: string): Promise<void> {
    this.activity.delete(workspaceId);
    this.locks.delete(workspaceId);
    if (!this.client.isAvailable) return;
    await this.client
      .call({ op: 'clear_partition', workspaceId }, 10_000)
      .catch(() => {
        // Best-effort partition cleanup should not block workspace archive or rollback
      });
  }
}
