import fs from 'node:fs/promises';
import type { WorkspaceSetupStage, WorkspaceSetupStageStatus } from '@izzy/shared';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';

export interface SetupProgressEventInput {
  readonly stage: WorkspaceSetupStage;
  readonly status: WorkspaceSetupStageStatus;
  readonly detail?: string;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export type SetupProgressReporter = (event: SetupProgressEventInput) => void;

export interface ActiveWorkspaceSetupHandle {
  readonly signal: AbortSignal;
  readonly markSettled: () => void;
}

interface ActiveWorkspaceSetupEntry {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly abortController: AbortController;
  readonly settled: Promise<void>;
  readonly markSettled: () => void;
}

export function throwIfSetupAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AppError(409, 'WORKSPACE_SETUP_CANCELLED', 'Workspace setup cancelled');
  }
}

export function createSetupProgressReporter(
  eventBus: EventBus,
  workspaceId: string,
  sessionId: string,
): SetupProgressReporter {
  return (evt) => {
    eventBus.publish({
      type: 'workspace_setup_progress',
      workspaceId,
      sessionId,
      stage: evt.stage,
      status: evt.status,
      ...(evt.detail ? { detail: evt.detail } : {}),
      ...(evt.errorCode ? { errorCode: evt.errorCode } : {}),
      ...(evt.errorMessage ? { errorMessage: evt.errorMessage } : {}),
      ts: Date.now(),
    });
  };
}

export async function prepareScratchDirectory(
  sourcePath: string,
  signal?: AbortSignal,
  reportSetup?: SetupProgressReporter,
): Promise<void> {
  reportSetup?.({ stage: 'scratch_dir', status: 'running', detail: sourcePath });
  try {
    await fs.mkdir(sourcePath, { recursive: true });
  } catch (err) {
    reportSetup?.({
      stage: 'scratch_dir',
      status: 'error',
      errorCode: 'VALIDATION_ERROR',
      errorMessage: err instanceof Error ? err.message : 'Failed to create scratch directory',
    });
    throw err;
  }
  throwIfSetupAborted(signal);
  reportSetup?.({ stage: 'scratch_dir', status: 'done', detail: sourcePath });
}

/** Coordinates in-flight initial workspace provisioning so setup can be aborted and cleaned up cleanly. */
export class WorkspaceSetupRegistry {
  private readonly active = new Map<string, ActiveWorkspaceSetupEntry>();

  begin(workspaceId: string, sessionId: string): ActiveWorkspaceSetupHandle {
    const prev = this.active.get(workspaceId);
    if (prev) {
      prev.abortController.abort();
      prev.markSettled();
      this.active.delete(workspaceId);
    }

    const abortController = new AbortController();
    const { promise: settled, resolve } = Promise.withResolvers<void>();
    let resolved = false;
    const markSettled = () => {
      if (resolved) return;
      resolved = true;
      if (this.active.get(workspaceId)?.abortController === abortController) {
        this.active.delete(workspaceId);
      }
      resolve();
    };

    this.active.set(workspaceId, {
      workspaceId,
      sessionId,
      abortController,
      settled,
      markSettled,
    });

    return {
      signal: abortController.signal,
      markSettled,
    };
  }

  has(workspaceId: string): boolean {
    return this.active.has(workspaceId);
  }

  isAborted(workspaceId: string): boolean {
    return this.active.get(workspaceId)?.abortController.signal.aborted ?? false;
  }

  async abort(workspaceId: string): Promise<void> {
    const entry = this.active.get(workspaceId);
    if (!entry) return;
    entry.abortController.abort();
    await Promise.race([
      entry.settled,
      new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
    ]);
  }
}
