import {
  ButlerWatchModeSchema,
  ButlerWatchTargetKindSchema,
  type ButlerEntityRef,
  type ButlerWatchTargetKind,
} from '@izzy/shared';
import { z } from 'zod';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import { formatPendingUserInputForButler } from './butlerArtifactQueries';
import { buildWorkflowRunInspectionContext, WORKFLOW_STATUS_LABEL } from './butlerWatchFormatter';
import type { ButlerWatchService, ButlerWatchTarget } from './butlerWatchService';

export interface ButlerWatchActionDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly orchestrator: SessionOrchestrator;
  readonly workflowRunService: WorkflowRunService;
  readonly artifactRepo?: ArtifactRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly watchService?: Pick<ButlerWatchService, 'isSessionCoveredByWorkflowWatch'>;
}

export interface ButlerWatchActionEntry {
  readonly name: string;
  readonly topic: 'watch' | 'session';
  readonly schema: z.ZodType<unknown>;
  readonly helpSpec: string;
  readonly formatStep: (args: unknown) => string;
  readonly execute: (
    deps: ButlerWatchActionDeps,
    args: unknown,
  ) => Promise<{
    readonly result: unknown;
    readonly entityRefs?: readonly ButlerEntityRef[];
    readonly watchTargets?: readonly ButlerWatchTarget[];
    readonly unwatchTargets?: ReadonlyArray<{ readonly kind: ButlerWatchTargetKind; readonly id: string }>;
    readonly clearSessionWatchTurnId?: string;
  }>;
}

const WatchTargetSchema = z.object({
  kind: ButlerWatchTargetKindSchema,
  id: z.string().trim().min(1),
  mode: ButlerWatchModeSchema.default('notify'),
  guidance: z.string().trim().max(1000).optional(),
});

const UnwatchTargetSchema = z.object({
  kind: ButlerWatchTargetKindSchema,
  id: z.string().trim().min(1),
});

const STALLED_WORKFLOW_STATUSES = new Set([
  'waiting_input',
  'paused_limit',
  'stopped_without_handoff',
  'error',
]);

function watchEntry<TArgs>(def: {
  readonly name: string;
  readonly topic: 'watch' | 'session';
  readonly schema: z.ZodType<TArgs>;
  readonly helpSpec: string;
  readonly formatStep: (args: TArgs) => string;
  readonly execute: (
    deps: ButlerWatchActionDeps,
    args: TArgs,
  ) => Promise<{
    readonly result: unknown;
    readonly entityRefs?: readonly ButlerEntityRef[];
    readonly watchTargets?: readonly ButlerWatchTarget[];
    readonly unwatchTargets?: ReadonlyArray<{ readonly kind: ButlerWatchTargetKind; readonly id: string }>;
    readonly clearSessionWatchTurnId?: string;
  }>;
}): ButlerWatchActionEntry {
  return def as unknown as ButlerWatchActionEntry;
}

export const BUTLER_WATCH_ACTIONS: readonly ButlerWatchActionEntry[] = [
  watchEntry({
    name: 'watch_target',
    topic: 'watch',
    schema: WatchTargetSchema,
    helpSpec: '{ kind: "session"|"workflow_run", id: string, mode?: "notify"|"delegate", guidance?: string }',
    formatStep: (args) => (args.kind === 'session' ? '关注会话动态' : '关注工作流动态'),
    execute: async (deps, args) => {
      if (args.kind === 'session') {
        const session = deps.sessionRepo.findById(args.id);
        if (!session) {
          throw new AppError(404, 'NOT_FOUND', `Session not found: ${args.id}`);
        }
        const workspace = deps.workspaceRepo.findById(session.workspaceId);
        const pending = deps.orchestrator.listPendingUserInputs()[session.id];
        const covered = deps.watchService?.isSessionCoveredByWorkflowWatch(session.id) ?? null;
        if (covered) {
          const run = deps.workflowRunRepo?.findById(covered.runId);
          return {
            result: {
              watched: true,
              kind: 'session',
              id: session.id,
              alreadyCoveredByWorkflowRunId: covered.runId,
              mode: covered.mode,
              ...(pending ? { pendingUserInput: formatPendingUserInputForButler(pending) } : {}),
            },
            entityRefs: [
              run
                ? {
                    kind: 'workflow_run',
                    id: run.id,
                    title: run.name,
                    subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
                    workspaceId: run.workspaceId,
                  }
                : {
                    kind: 'session',
                    id: session.id,
                    title: session.title,
                    subtitle: workspace ? `会话 · ${workspace.title}` : '会话',
                    workspaceId: session.workspaceId,
                  },
            ],
          };
        }

        return {
          result: {
            watched: true,
            kind: 'session',
            id: session.id,
            workspaceId: session.workspaceId,
            title: session.title,
            mode: args.mode,
            ...(args.guidance !== undefined ? { guidance: args.guidance } : {}),
            ...(pending ? { pendingUserInput: formatPendingUserInputForButler(pending) } : {}),
          },
          entityRefs: [
            {
              kind: 'session',
              id: session.id,
              title: session.title,
              subtitle: workspace ? `会话 · ${workspace.title}` : '会话',
              workspaceId: session.workspaceId,
            },
          ],
          watchTargets: [
            {
              kind: 'session',
              sessionId: session.id,
              workspaceId: session.workspaceId,
              title: session.title,
              mode: args.mode,
              ...(args.guidance !== undefined ? { guidance: args.guidance } : {}),
            },
          ],
        };
      }

      const run = deps.workflowRunService.getRunOrThrow(args.id);
      if (run.status === 'completed') {
        throw new AppError(409, 'WORKFLOW_INVALID_STATE', `Workflow run "${args.id}" is already completed`);
      }
      const stalledSnapshot = STALLED_WORKFLOW_STATUSES.has(run.status)
        ? {
            status: run.status,
            ...(run.pendingQuestionPrompt ? { pendingQuestionPrompt: run.pendingQuestionPrompt } : {}),
            ...(run.errorMessage ? { errorMessage: run.errorMessage } : {}),
            ...buildWorkflowRunInspectionContext(run, {
              artifactRepo: deps.artifactRepo,
              getPendingUserInput: (sid) => deps.orchestrator.listPendingUserInputs()[sid] ?? null,
            }),
          }
        : undefined;

      return {
        result: {
          watched: true,
          kind: 'workflow_run',
          id: run.id,
          workspaceId: run.workspaceId,
          title: run.name,
          mode: args.mode,
          ...(args.guidance !== undefined ? { guidance: args.guidance } : {}),
          ...(stalledSnapshot ? { stalledSnapshot } : {}),
        },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        watchTargets: [
          {
            kind: 'workflow_run',
            runId: run.id,
            workspaceId: run.workspaceId,
            name: run.name,
            mode: args.mode,
            ...(args.guidance !== undefined ? { guidance: args.guidance } : {}),
          },
        ],
      };
    },
  }),
  watchEntry({
    name: 'unwatch_target',
    topic: 'watch',
    schema: UnwatchTargetSchema,
    helpSpec: '{ kind: "session"|"workflow_run", id: string }',
    formatStep: (args) => (args.kind === 'session' ? '取消关注会话' : '取消关注工作流'),
    execute: async (_deps, args) => ({
      result: { unwatched: true, kind: args.kind, id: args.id },
      unwatchTargets: [{ kind: args.kind, id: args.id }],
    }),
  }),
];
