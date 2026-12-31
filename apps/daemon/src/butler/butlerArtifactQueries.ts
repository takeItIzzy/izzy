import {
  ArtifactKindSchema,
  type ArtifactKind,
  type ButlerEntityKind,
  type ButlerEntityRef,
  type PendingUserInputRequest,
  type Workspace,
} from '@izzy/shared';
import { readArtifactTextSnapshot } from '../artifacts/artifactSnapshotOps';
import type { ArtifactRepo, StoredArtifact } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { TaskService } from '../services/taskService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import { formatArtifactListCursor, parseArtifactListCursor } from './butlerMcpCatalog';

export const ARTIFACTS_DEFAULT_LIMIT = 30;
export const ARTIFACTS_MAX_LIMIT = 100;
export const ARTIFACT_CONTENT_DEFAULT_MAX_CHARS = 8_000;
export const ARTIFACT_CONTENT_MAX_CHARS = 16_000;

const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  markdown: 'Markdown',
  html: 'HTML',
  image: '图片',
  video: '视频',
};

const TASK_STATUS_LABEL: Record<string, string> = {
  todo: '待办',
  in_progress: '进行中',
  review: '待验收',
  done: '已完成',
};

const WORKFLOW_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  running: '运行中',
  waiting_input: '等待确认',
  paused: '已暂停',
  paused_limit: '达到上限',
  error: '异常',
  stopped_without_handoff: '已停止',
  completed: '已完成',
};

export interface ButlerArtifactQueryDeps {
  readonly artifactRepo: ArtifactRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
}

export interface ButlerPresentDeps {
  readonly artifactRepo?: ArtifactRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly taskService: TaskService;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
  readonly workflowRunRepo?: WorkflowRunRepo;
}

export interface ButlerArtifactSummary {
  readonly id: string;
  readonly workspaceId: string;
  readonly workspaceTitle?: string;
  readonly sessionId: string;
  readonly sessionTitle?: string;
  readonly turnId?: string;
  readonly kind: ArtifactKind;
  readonly title: string;
  readonly sourcePath?: string;
  readonly sizeBytes: number;
  readonly updatedAt: number;
}

export interface ButlerArtifactListResult {
  readonly artifacts: ButlerArtifactSummary[];
  readonly totalCount: number;
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}

export function buildArtifactSubtitle(art: StoredArtifact, workspace?: Workspace | null): string {
  const kindLabel = ARTIFACT_KIND_LABEL[art.kind] ?? art.kind;
  return workspace ? `${kindLabel} · ${workspace.title}` : kindLabel;
}

export function toArtifactSummary(
  art: StoredArtifact,
  meta?: { readonly workspaceTitle?: string; readonly sessionTitle?: string },
): ButlerArtifactSummary {
  return {
    id: art.id,
    workspaceId: art.workspaceId,
    ...(meta?.workspaceTitle !== undefined ? { workspaceTitle: meta.workspaceTitle } : {}),
    sessionId: art.sessionId,
    ...(meta?.sessionTitle !== undefined ? { sessionTitle: meta.sessionTitle } : {}),
    ...(art.turnId ? { turnId: art.turnId } : {}),
    kind: art.kind,
    title: art.title,
    ...(art.sourcePath ? { sourcePath: art.sourcePath } : {}),
    sizeBytes: art.sizeBytes,
    updatedAt: art.updatedAt,
  };
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

export function formatPendingUserInputForButler(pending: PendingUserInputRequest) {
  return {
    requestId: pending.requestId,
    ...(pending.title ? { title: pending.title } : {}),
    questions: pending.questions,
  };
}

export function summarizePendingQuestion(pending: PendingUserInputRequest): string {
  const raw = (pending.questions[0]?.question ?? pending.title ?? '').replace(/\s+/g, ' ').trim();
  if (raw.length <= 120) return raw;
  return `${raw.slice(0, 119)}…`;
}

export function queryButlerArtifacts(
  deps: ButlerArtifactQueryDeps,
  args: {
    readonly workspaceId?: string;
    readonly id?: string;
    readonly cursor?: string | number;
    readonly filter?: Record<string, unknown>;
  },
): ButlerArtifactListResult {
  const kindParsed =
    typeof args.filter?.kind === 'string'
      ? ArtifactKindSchema.safeParse(args.filter.kind)
      : null;
  const filterKind = kindParsed?.success ? kindParsed.data : undefined;
  const limit = clampInt(args.filter?.limit, ARTIFACTS_DEFAULT_LIMIT, 1, ARTIFACTS_MAX_LIMIT);

  let parsedCursor: { readonly updatedAt: number; readonly id: string } | undefined;
  if (args.cursor !== undefined) {
    const parsed = parseArtifactListCursor(args.cursor);
    if (!parsed) {
      throw new Error(
        'Invalid cursor for izzy_query(scope="artifacts"): expected "<updatedAt>:<artifactId>" string returned as nextCursor.',
      );
    }
    parsedCursor = parsed;
  }

  const page = deps.artifactRepo.listPage({
    workspaceId: args.workspaceId,
    sessionId: args.id,
    kind: filterKind,
    cursor: parsedCursor,
    limit,
  });
  const workspaceMap = deps.workspaceRepo.findByIds(page.items.map((a) => a.workspaceId));
  const sessionMap = deps.sessionRepo.findByIds(page.items.map((a) => a.sessionId));
  const artifacts = page.items.map((art) =>
    toArtifactSummary(art, {
      workspaceTitle: workspaceMap.get(art.workspaceId)?.title,
      sessionTitle: sessionMap.get(art.sessionId)?.title,
    }),
  );
  const tail = page.items[page.items.length - 1];
  const nextCursor = page.hasMore && tail ? formatArtifactListCursor(tail) : undefined;
  return {
    artifacts,
    totalCount: page.totalCount,
    hasMore: page.hasMore,
    ...(nextCursor ? { nextCursor } : {}),
  };
}

export async function queryButlerArtifactDetail(
  deps: ButlerArtifactQueryDeps,
  args: {
    readonly id: string;
    readonly filter?: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  const art = deps.artifactRepo.findById(args.id);
  if (!art) {
    throw new Error(`Artifact not found: "${args.id}"`);
  }
  const workspace = deps.workspaceRepo.findById(art.workspaceId);
  const session = deps.sessionRepo.findById(art.sessionId);
  const artifact = {
    ...toArtifactSummary(art, {
      workspaceTitle: workspace?.title,
      sessionTitle: session?.title,
    }),
    mimeType: art.mimeType,
    createdAt: art.createdAt,
  };

  if (art.kind !== 'markdown' || args.filter?.includeContent === false) {
    return { artifact };
  }

  const latestVersion = deps.artifactRepo.findLatestVersion(art.id);
  const { payload } = await readArtifactTextSnapshot(art, latestVersion);
  const fullText = payload.content;
  const totalChars = fullText.length;
  const maxChars = clampInt(
    args.filter?.maxChars,
    ARTIFACT_CONTENT_DEFAULT_MAX_CHARS,
    1,
    ARTIFACT_CONTENT_MAX_CHARS,
  );
  const start = Math.min(clampInt(args.filter?.charOffset, 0, 0, Number.MAX_SAFE_INTEGER), totalChars);
  const end = Math.min(start + maxChars, totalChars);
  const truncated = end < totalChars;

  return {
    artifact,
    content: fullText.slice(start, end),
    truncated,
    totalChars,
    ...(start > 0 ? { charOffset: start } : {}),
    ...(truncated ? { nextCharOffset: end } : {}),
  };
}

export interface SessionDetailLike {
  readonly session: {
    readonly id: string;
    readonly workspaceId: string;
    readonly [key: string]: unknown;
  };
  readonly turns: ReadonlyArray<{
    readonly artifactIds: readonly string[];
    readonly [key: string]: unknown;
  }>;
}

export function enrichSessionDetailForButler(
  detail: SessionDetailLike,
  deps: {
    readonly artifactRepo?: ArtifactRepo;
    readonly orchestrator: Pick<SessionOrchestrator, 'listPendingUserInputs'>;
  },
): Record<string, unknown> {
  const pending = deps.orchestrator.listPendingUserInputs()[detail.session.id];
  const allArtifactIds = detail.turns.flatMap((t) => t.artifactIds);
  const artMap = deps.artifactRepo ? deps.artifactRepo.findByIds(allArtifactIds) : new Map<string, StoredArtifact>();
  const workspaceArtifactCount = deps.artifactRepo
    ? deps.artifactRepo.countByWorkspace(detail.session.workspaceId)
    : undefined;

  const turns = detail.turns.map((turn) => ({
    ...turn,
    artifacts: turn.artifactIds
      .map((id) => artMap.get(id))
      .filter((a): a is StoredArtifact => Boolean(a))
      .map((a) => ({
        id: a.id,
        title: a.title,
        kind: a.kind,
        sizeBytes: a.sizeBytes,
        updatedAt: a.updatedAt,
      })),
  }));

  return {
    session: detail.session,
    ...(pending ? { pendingUserInput: formatPendingUserInputForButler(pending) } : {}),
    ...(workspaceArtifactCount !== undefined ? { workspaceArtifactCount } : {}),
    turns,
  };
}

function resolveSingleEntityRef(
  deps: ButlerPresentDeps,
  kind: ButlerEntityKind,
  id: string,
): ButlerEntityRef | null {
  switch (kind) {
    case 'artifact': {
      const art = deps.artifactRepo?.findById(id);
      if (!art) return null;
      const ws = deps.workspaceRepo.findById(art.workspaceId);
      return {
        kind: 'artifact',
        id: art.id,
        title: art.title,
        subtitle: buildArtifactSubtitle(art, ws),
        workspaceId: art.workspaceId,
        artifactKind: art.kind,
      };
    }
    case 'session': {
      const ses = deps.sessionRepo.findById(id);
      if (!ses) return null;
      const ws = deps.workspaceRepo.findById(ses.workspaceId);
      return {
        kind: 'session',
        id: ses.id,
        title: ses.title,
        subtitle: ws ? `会话 · ${ws.title}` : '会话',
        workspaceId: ses.workspaceId,
      };
    }
    case 'workspace': {
      const ws = deps.workspaceRepo.findById(id);
      if (!ws) return null;
      return {
        kind: 'workspace',
        id: ws.id,
        title: ws.title,
        subtitle: ws.status === 'archived' ? '工作区 · 已归档' : '工作区',
      };
    }
    case 'task': {
      try {
        const task = deps.taskService.getTaskOrThrow(id);
        return {
          kind: 'task',
          id: task.id,
          title: task.title,
          subtitle: `任务 · ${TASK_STATUS_LABEL[task.status] ?? task.status}`,
        };
      } catch (err) {
        if (err instanceof AppError && err.status === 404) return null;
        throw err;
      }
    }
    case 'workflow_run': {
      const run = deps.workflowRunRepo
        ? deps.workflowRunRepo.findById(id)
        : (deps.workflowRunService.listRuns().find((r) => r.id === id) ?? null);
      if (!run) return null;
      return {
        kind: 'workflow_run',
        id: run.id,
        title: run.name,
        subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
        workspaceId: run.workspaceId,
      };
    }
    case 'workflow_template': {
      const tpl = deps.workflowTemplateService.listTemplates().find((t) => t.id === id);
      if (!tpl) return null;
      return {
        kind: 'workflow_template',
        id: tpl.id,
        title: tpl.name,
        subtitle: `工作流模板 · ${tpl.graph.nodes.length} 个节点`,
      };
    }
  }
}

export function resolveButlerPresentRefs(
  deps: ButlerPresentDeps,
  refs: ReadonlyArray<{ readonly kind: ButlerEntityKind; readonly id: string }>,
): {
  readonly validRefs: ButlerEntityRef[];
  readonly skipped: Array<{ readonly kind: ButlerEntityKind; readonly id: string; readonly reason: string }>;
} {
  const validRefs: ButlerEntityRef[] = [];
  const skipped: Array<{ readonly kind: ButlerEntityKind; readonly id: string; readonly reason: string }> = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const resolved = resolveSingleEntityRef(deps, ref.kind, ref.id);
    if (!resolved) {
      skipped.push({ kind: ref.kind, id: ref.id, reason: 'not_found' });
      continue;
    }
    validRefs.push(resolved);
  }

  return { validRefs, skipped };
}
