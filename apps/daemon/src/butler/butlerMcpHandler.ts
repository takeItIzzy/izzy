import type { ButlerEntityRef, ButlerModelConfig } from '@izzy/shared';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { McpCallGuard } from '../mcp/guard';
import type { McpPrincipalHandler } from '../mcp/mcpBridgeServer';
import {
  listProductSessions,
  listProductSessionTurns,
  readProductSessionTurns,
} from '../mcp/mcpSessionReaders';
import type { ModelCatalogService } from '../services/modelCatalogService';
import type { TaskService } from '../services/taskService';
import type { WorkspaceService } from '../services/workspaceService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import type { WorktreeService } from '../worktree/worktreeService';
import type { ButlerActionExecutor } from './butlerActionExecutor';
import {
  type ButlerActionDeps,
  buildButlerTopicHelp,
  executeButlerAction,
} from './butlerActionRegistry';
import {
  enrichSessionDetailForButler,
  queryButlerArtifactDetail,
  queryButlerArtifacts,
  resolveButlerPresentRefs,
  summarizePendingQuestion,
} from './butlerArtifactQueries';
import {
  BUTLER_MCP_INSTRUCTIONS,
  BUTLER_MCP_TOOL_NAMES,
  BUTLER_MCP_TOOLS,
  ButlerConfirmArgsSchema,
  ButlerMemoryArgsSchema,
  ButlerPresentArgsSchema,
  IzzyExecuteArgsSchema,
  IzzyQueryArgsSchema,
  PositiveIntCursorSchema,
} from './butlerMcpCatalog';
import { listButlerHistory, readButlerHistoryDetail } from './butlerHistoryReader';
import type { ButlerMemoryService } from './butlerMemoryService';
import { formatButlerToolStep } from './butlerStepFormatter';
import { buildWorkflowRunInspectionContext } from './butlerWatchFormatter';
import type { ButlerWatchService } from './butlerWatchService';
import type { ButlerEntryRepo } from './repos/butlerEntryRepo';

export interface ActiveButlerMcpSink {
  readonly entryId: string;
  readonly segmentId: string;
  onToolStart(stepId: string, toolName: string, label: string): void;
  onToolEnd(stepId: string, ok: boolean): void;
  onEntityRefs(refs: readonly ButlerEntityRef[]): void;
}

export interface ButlerMcpHandlerDeps {
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
  readonly artifactRepo?: ArtifactRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly workspaceService: WorkspaceService;
  readonly worktreeService: WorktreeService;
  readonly orchestrator: SessionOrchestrator;
  readonly taskService: TaskService;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
  readonly modelCatalogService: ModelCatalogService;
  readonly mcpGuard: McpCallGuard;
  readonly memoryService: ButlerMemoryService;
  readonly butlerEntryRepo: ButlerEntryRepo;
  readonly getActionExecutor?: () => ButlerActionExecutor | null;
  readonly getActiveSink: () => ActiveButlerMcpSink | null;
  readonly getDispatchModel?: () => ButlerModelConfig | null;
  readonly watchService?: Pick<
    ButlerWatchService,
    | 'watch'
    | 'unwatch'
    | 'unwatchWorkflowRun'
    | 'clearSessionWatchTurnId'
    | 'isSessionCoveredByWorkflowWatch'
    | 'listActiveWatches'
  >;
}

export class ButlerMcpHandler implements McpPrincipalHandler {
  readonly instructions = BUTLER_MCP_INSTRUCTIONS;
  private stepSeq = 0;

  constructor(private readonly deps: ButlerMcpHandlerDeps) {}

  getTools() {
    return BUTLER_MCP_TOOLS;
  }

  getAllowedToolNames(): readonly string[] {
    return BUTLER_MCP_TOOL_NAMES;
  }

  async executeTool(toolName: string, rawArgs: unknown): Promise<unknown> {
    const sink = this.deps.getActiveSink();
    const stepId = `bstp_${++this.stepSeq}_${Date.now().toString(36)}`;
    const label = formatButlerToolStep(toolName, rawArgs);
    sink?.onToolStart(stepId, toolName, label);

    try {
      const result = await this.dispatchTool(toolName, rawArgs, sink);
      sink?.onToolEnd(stepId, true);
      return result;
    } catch (err) {
      sink?.onToolEnd(stepId, false);
      throw err;
    }
  }

  private actionDeps(): ButlerActionDeps {
    return {
      workspaceRepo: this.deps.workspaceRepo,
      sessionRepo: this.deps.sessionRepo,
      workspaceService: this.deps.workspaceService,
      worktreeService: this.deps.worktreeService,
      orchestrator: this.deps.orchestrator,
      taskService: this.deps.taskService,
      workflowTemplateService: this.deps.workflowTemplateService,
      workflowRunService: this.deps.workflowRunService,
      modelCatalogService: this.deps.modelCatalogService,
      mcpGuard: this.deps.mcpGuard,
      artifactRepo: this.deps.artifactRepo,
      workflowRunRepo: this.deps.workflowRunRepo,
      watchService: this.deps.watchService,
      getDispatchModel: this.deps.getDispatchModel,
    };
  }

  private async dispatchTool(
    toolName: string,
    rawArgs: unknown,
    sink: ActiveButlerMcpSink | null,
  ): Promise<unknown> {
    if (toolName === 'izzy_query') {
      const parsed = IzzyQueryArgsSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        const detail = parsed.error.issues
          .slice(0, 4)
          .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
          .join('; ');
        throw new Error(
          `Invalid arguments for izzy_query: ${detail}. Allowed keys: scope, id, workspaceId, topic, cursor, filter. Note: session_turns, session_detail, task, and workflow_run use "id" (not sessionId/taskId/runId).`,
        );
      }
      return this.handleQuery(parsed.data, sink);
    }

    if (toolName === 'izzy_execute') {
      const parsed = IzzyExecuteArgsSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        const detail = parsed.error.issues
          .slice(0, 4)
          .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
          .join('; ');
        throw new Error(
          `Invalid arguments for izzy_execute: ${detail}. Wrap all action fields inside "payload", e.g. { "action": "...", "payload": { ... } }.`,
        );
      }
      const args = parsed.data;
      const out = await executeButlerAction(this.actionDeps(), args.action, args.payload);
      if (out.unwatchWorkflowRunId) {
        this.deps.watchService?.unwatchWorkflowRun(out.unwatchWorkflowRunId);
      }
      if (out.unwatchTargets) {
        for (const t of out.unwatchTargets) {
          this.deps.watchService?.unwatch(t.kind, t.id);
        }
      }
      if (out.clearSessionWatchTurnId) {
        this.deps.watchService?.clearSessionWatchTurnId(out.clearSessionWatchTurnId);
      }
      if (out.watchTargets && out.watchTargets.length > 0) {
        this.deps.watchService?.watch(out.watchTargets);
      }
      if (out.entityRefs && out.entityRefs.length > 0) {
        sink?.onEntityRefs(out.entityRefs);
      }
      return out.result;
    }

    if (toolName === 'butler_present') {
      if (!sink) {
        throw new Error('butler_present requires an active Butler turn');
      }
      const parsed = ButlerPresentArgsSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        const detail = parsed.error.issues
          .slice(0, 4)
          .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
          .join('; ');
        throw new Error(
          `Invalid arguments for butler_present: ${detail}. Expected { refs: [{ kind, id }] } (1-8 items).`,
        );
      }
      const { validRefs, skipped } = resolveButlerPresentRefs(
        {
          artifactRepo: this.deps.artifactRepo,
          workspaceRepo: this.deps.workspaceRepo,
          sessionRepo: this.deps.sessionRepo,
          taskService: this.deps.taskService,
          workflowTemplateService: this.deps.workflowTemplateService,
          workflowRunService: this.deps.workflowRunService,
          workflowRunRepo: this.deps.workflowRunRepo,
        },
        parsed.data.refs,
      );
      if (validRefs.length > 0) {
        sink.onEntityRefs(validRefs);
      }
      return { presented: validRefs, skipped };
    }

    if (toolName === 'butler_memory') {
      const args = ButlerMemoryArgsSchema.parse(rawArgs ?? {});
      if (args.op === 'add') return { memory: this.deps.memoryService.add(args.content, 'butler') };
      if (args.op === 'update') {
        return { memory: this.deps.memoryService.update(args.id, args.content) };
      }
      this.deps.memoryService.remove(args.id);
      return { removed: true, id: args.id };
    }

    if (toolName === 'butler_confirm') {
      const args = ButlerConfirmArgsSchema.parse(rawArgs ?? {});
      const executor = this.deps.getActionExecutor?.() ?? null;
      if (!executor || !sink) {
        throw new Error('Confirmation executor requires an active Butler turn');
      }
      if (args.op === 'propose') {
        return executor.proposeConfirmation(sink.entryId, args);
      }
      return executor.resolveByButlerTool(sink.entryId, sink.segmentId, args);
    }

    throw new Error(`Unknown Butler MCP tool: ${toolName}`);
  }

  private async handleQuery(
    args: ReturnType<typeof IzzyQueryArgsSchema.parse>,
    sink: ActiveButlerMcpSink | null,
  ): Promise<unknown> {
    const readerDeps = {
      workspaceRepo: this.deps.workspaceRepo,
      sessionRepo: this.deps.sessionRepo,
      turnRepo: this.deps.turnRepo,
    };

    switch (args.scope) {
      case 'overview': {
        const directories = this.deps.directoryRepo.listAll().map((d) => ({
          id: d.id,
          name: d.name,
          kind: d.kind,
        }));
        const allSessions = this.deps.sessionRepo.listAll();
        const pendingBySession = this.deps.orchestrator.listPendingUserInputs();
        const runningWs = new Set(
          allSessions.filter((s) => s.status === 'running').map((s) => s.workspaceId),
        );
        const waitingWs = new Set(
          allSessions
            .filter((s) => Boolean(pendingBySession[s.id]))
            .map((s) => s.workspaceId),
        );
        const workspaces = this.deps.workspaceRepo
          .listAll()
          .filter((w) => w.status === 'active')
          .slice(0, 20)
          .map((w) => ({
            id: w.id,
            title: w.title,
            kind: w.kind,
            directoryId: w.directoryId,
            running: runningWs.has(w.id),
            waitingUserInput: waitingWs.has(w.id),
          }));
        const tasks = this.deps.taskService
          .listTasks({ archived: 'active' })
          .filter((t) => t.status !== 'done')
          .slice(0, 20)
          .map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
            priority: t.priority,
            workspaceIds: t.workspaceIds,
          }));
        const workflowTemplates = this.deps.workflowTemplateService.listTemplates().length;
        const workflowRuns = this.deps.workflowRunService
          .listRuns()
          .slice(0, 10)
          .map((r) => ({ id: r.id, workspaceId: r.workspaceId, name: r.name, status: r.status }));
        const activeWatches = (this.deps.watchService?.listActiveWatches() ?? []).map((w) => ({
          kind: w.kind,
          id: w.id,
          title: w.title,
          mode: w.mode,
        }));
        return { directories, workspaces, tasks, workflowTemplates, workflowRuns, activeWatches };
      }
      case 'directories':
        return {
          directories: this.deps.directoryRepo.listAll().map((d) => ({
            id: d.id,
            name: d.name,
            path: d.path,
            kind: d.kind,
          })),
        };
      case 'workspaces': {
        const runningWs = new Set(
          this.deps.sessionRepo
            .listAll()
            .filter((s) => s.status === 'running')
            .map((s) => s.workspaceId),
        );
        return {
          workspaces: this.deps.workspaceRepo
            .listAll()
            .filter((w) => !args.filter?.status || w.status === args.filter.status)
            .filter((w) => !args.filter?.directoryId || w.directoryId === args.filter.directoryId)
            .map((w) => ({
              id: w.id,
              title: w.title,
              kind: w.kind,
              status: w.status,
              directoryId: w.directoryId,
              running: runningWs.has(w.id),
            })),
        };
      }
      case 'sessions': {
        const listed = listProductSessions(readerDeps, {
          workspaceId: args.workspaceId,
          includeArchived: args.filter?.includeArchived === true,
        });
        const pendingBySession = this.deps.orchestrator.listPendingUserInputs();
        return {
          sessions: listed.sessions.map((s) => {
            const pending = pendingBySession[s.id];
            return {
              ...s,
              waitingUserInput: Boolean(pending),
              ...(pending ? { pendingQuestionSummary: summarizePendingQuestion(pending) } : {}),
            };
          }),
        };
      }
      case 'session_turns':
        if (!args.id) throw new Error('izzy_query(scope="session_turns") requires id (ses_*)');
        return listProductSessionTurns(readerDeps, {
          sessionId: args.id,
          beforeSeq: args.cursor !== undefined ? PositiveIntCursorSchema.parse(args.cursor) : undefined,
          limit: typeof args.filter?.limit === 'number' ? args.filter.limit : 20,
        });
      case 'session_detail': {
        if (!args.id) throw new Error('izzy_query(scope="session_detail") requires id (ses_*)');
        const detail = readProductSessionTurns(readerDeps, {
          sessionId: args.id,
          tailTurns: typeof args.filter?.tailTurns === 'number' ? args.filter.tailTurns : 5,
          turnSeqs: Array.isArray(args.filter?.turnSeqs) ? args.filter.turnSeqs : undefined,
          maxCharsPerTurn:
            typeof args.filter?.maxCharsPerTurn === 'number'
              ? args.filter.maxCharsPerTurn
              : undefined,
          charOffset:
            typeof args.filter?.charOffset === 'number' ? args.filter.charOffset : undefined,
        });
        return enrichSessionDetailForButler(detail, {
          artifactRepo: this.deps.artifactRepo,
          orchestrator: this.deps.orchestrator,
        });
      }
      case 'artifacts': {
        if (!this.deps.artifactRepo) throw new Error('Artifact repository is unavailable');
        return queryButlerArtifacts(
          {
            artifactRepo: this.deps.artifactRepo,
            workspaceRepo: this.deps.workspaceRepo,
            sessionRepo: this.deps.sessionRepo,
          },
          {
            workspaceId: args.workspaceId,
            id: args.id,
            cursor: args.cursor,
            filter: args.filter,
          },
        );
      }
      case 'artifact': {
        if (!args.id) throw new Error('izzy_query(scope="artifact") requires id (art_*)');
        if (!this.deps.artifactRepo) throw new Error('Artifact repository is unavailable');
        return queryButlerArtifactDetail(
          {
            artifactRepo: this.deps.artifactRepo,
            workspaceRepo: this.deps.workspaceRepo,
            sessionRepo: this.deps.sessionRepo,
          },
          { id: args.id, filter: args.filter },
        );
      }
      case 'tasks': {
        const status =
          typeof args.filter?.status === 'string'
            ? (args.filter.status as 'todo' | 'in_progress' | 'review' | 'done')
            : undefined;
        const tasks = this.deps.taskService.listTasks({
          archived: args.filter?.includeArchived === true ? 'all' : 'active',
          status,
          workspaceId: args.workspaceId,
        });
        return {
          tasks: tasks.map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
            priority: t.priority,
            dueDate: t.dueDate,
            workspaceIds: t.workspaceIds,
          })),
        };
      }
      case 'task': {
        if (!args.id) throw new Error('izzy_query(scope="task") requires id (tsk_*)');
        const task = this.deps.taskService.getTaskOrThrow(args.id);
        const workspaces = task.workspaceIds
          .map((wid) => this.deps.workspaceRepo.findById(wid))
          .filter((w): w is NonNullable<typeof w> => Boolean(w))
          .map((w) => ({ id: w.id, title: w.title, status: w.status }));
        return { task, workspaces };
      }
      case 'workflows':
        return {
          templates: this.deps.workflowTemplateService.listTemplates().map((t) => ({
            id: t.id,
            name: t.name,
            description: t.description,
            nodeCount: t.graph.nodes.length,
          })),
          runs: this.deps.workflowRunService.listRuns(args.workspaceId).map((r) => ({
            id: r.id,
            workspaceId: r.workspaceId,
            name: r.name,
            status: r.status,
            currentNodeId: r.currentNodeId,
          })),
        };
      case 'workflow_run': {
        if (!args.id) throw new Error('izzy_query(scope="workflow_run") requires id (wfr_*)');
        const run = this.deps.workflowRunService.getRunOrThrow(args.id);
        return {
          run,
          ...buildWorkflowRunInspectionContext(run, {
            artifactRepo: this.deps.artifactRepo,
            getPendingUserInput: (sid) => this.deps.orchestrator.listPendingUserInputs()[sid] ?? null,
          }),
        };
      }
      case 'watches':
        return { watches: this.deps.watchService?.listActiveWatches() ?? [] };
      case 'memories':
        return { memories: this.deps.memoryService.list() };
      case 'butler_history':
        return listButlerHistory(
          { entryRepo: this.deps.butlerEntryRepo },
          { cursor: args.cursor, filter: args.filter },
          { excludeEntryId: sink?.entryId },
        );
      case 'butler_history_detail':
        return readButlerHistoryDetail(
          { entryRepo: this.deps.butlerEntryRepo },
          { filter: args.filter },
          { excludeEntryId: sink?.entryId },
        );
      case 'help':
        return buildButlerTopicHelp(args.topic ?? 'workspace', {
          modelCatalogService: this.deps.modelCatalogService,
        });
    }
  }
}
