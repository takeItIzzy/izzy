import {
  isAgentWorkflowNode,
  MAX_WORKFLOW_NESTING_DEPTH,
  type ButlerEntityRef,
  type ButlerWatchMode,
  type ButlerWatchTargetKind,
  type PendingUserInputRequest,
  type TurnStatus,
  type WorkflowRun,
  type WorkflowRunStatus,
} from '@izzy/shared';
import type { ArtifactRepo, StoredArtifact } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { formatPendingUserInputForButler } from './butlerArtifactQueries';
import type { ButlerWatchRepo } from './repos/butlerWatchRepo';

export const REPLY_SUMMARY_MAX_CHARS = 16_000;
const MAX_CLAIMED_KEYS = 200;

export interface SessionWatchState {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title: string;
  mode: ButlerWatchMode;
  guidance?: string;
  turnId?: string;
  skipTurnId?: string;
  lastNotifiedKey?: string;
  readonly createdAt: number;
  updatedAt: number;
}

export interface WorkflowWatchState {
  readonly runId: string;
  readonly workspaceId: string;
  readonly name: string;
  mode: ButlerWatchMode;
  guidance?: string;
  lastNotifiedKey?: string;
  readonly createdAt: number;
  updatedAt: number;
}

export interface CompletionNotice {
  readonly targetKey: string;
  readonly watchKey?: string;
  readonly workspaceId: string;
  readonly kind: 'workflow' | 'user_input' | 'settled';
  readonly text: string;
  readonly mode: ButlerWatchMode;
  readonly entityRefs: readonly ButlerEntityRef[];
}

export interface ButlerActiveWatchSnapshot {
  readonly kind: ButlerWatchTargetKind;
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export function pruneNotices(
  notices: CompletionNotice[],
  shouldRemove: (notice: CompletionNotice) => boolean,
): void {
  for (let i = notices.length - 1; i >= 0; i -= 1) {
    if (shouldRemove(notices[i]!)) notices.splice(i, 1);
  }
}

export function resolveWatchGuidance(
  mode: ButlerWatchMode,
  targetGuidance: string | undefined,
  existingGuidance: string | undefined,
): string | undefined {
  if (mode !== 'delegate') return undefined;
  const raw = targetGuidance !== undefined ? targetGuidance : existingGuidance;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function toActiveWatchSnapshots(
  watchedSessions: Iterable<SessionWatchState>,
  watchedWorkflows: Iterable<WorkflowWatchState>,
): ButlerActiveWatchSnapshot[] {
  const snapshots: ButlerActiveWatchSnapshot[] = [];
  for (const w of watchedSessions) {
    snapshots.push({
      kind: 'session',
      id: w.sessionId,
      workspaceId: w.workspaceId,
      title: w.title,
      mode: w.mode,
      ...(w.guidance !== undefined ? { guidance: w.guidance } : {}),
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    });
  }
  for (const w of watchedWorkflows) {
    snapshots.push({
      kind: 'workflow_run',
      id: w.runId,
      workspaceId: w.workspaceId,
      title: w.name,
      mode: w.mode,
      ...(w.guidance !== undefined ? { guidance: w.guidance } : {}),
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    });
  }
  return snapshots;
}

export function buildWorkflowWatchDedupeKey(run: WorkflowRun): string {
  return `${run.status}:${run.currentNodeId ?? ''}:${run.pendingQuestionPrompt ?? ''}:${run.errorMessage ?? ''}`;
}

export function recordBoundedKey(set: Set<string>, key: string): void {
  if (set.has(key)) set.delete(key);
  set.add(key);
  while (set.size > MAX_CLAIMED_KEYS) {
    const oldest = set.values().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

export function hydrateWatchesFromRepo(deps: {
  readonly watchRepo?: ButlerWatchRepo;
  readonly sessionRepo?: SessionRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly watchedSessions: Map<string, SessionWatchState>;
  readonly watchedWorkflows: Map<string, WorkflowWatchState>;
}): void {
  const repo = deps.watchRepo;
  if (!repo) return;
  for (const row of repo.listAll()) {
    if (row.targetKind === 'session') {
      if (deps.sessionRepo && !deps.sessionRepo.findById(row.targetId)) {
        repo.delete('session', row.targetId);
        continue;
      }
      deps.watchedSessions.set(row.targetId, {
        sessionId: row.targetId,
        workspaceId: row.workspaceId,
        title: row.title,
        mode: row.mode,
        ...(row.guidance !== undefined ? { guidance: row.guidance } : {}),
        ...(row.turnId !== undefined ? { turnId: row.turnId } : {}),
        ...(row.skipTurnId !== undefined ? { skipTurnId: row.skipTurnId } : {}),
        ...(row.lastNotifiedKey !== undefined ? { lastNotifiedKey: row.lastNotifiedKey } : {}),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      continue;
    }
    if (deps.workflowRunRepo) {
      const run = deps.workflowRunRepo.findById(row.targetId);
      if (!run || run.status === 'completed') {
        repo.delete('workflow_run', row.targetId);
        continue;
      }
    }
    deps.watchedWorkflows.set(row.targetId, {
      runId: row.targetId,
      workspaceId: row.workspaceId,
      name: row.title,
      mode: row.mode,
      ...(row.guidance !== undefined ? { guidance: row.guidance } : {}),
      ...(row.lastNotifiedKey !== undefined ? { lastNotifiedKey: row.lastNotifiedKey } : {}),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }
}

export function resolveEffectiveWorkflowWatch(
  run: WorkflowRun,
  watchedWorkflows: ReadonlyMap<string, WorkflowWatchState>,
  workflowRunRepo?: WorkflowRunRepo,
): { readonly watch: WorkflowWatchState; readonly inherited: boolean } | null {
  const direct = watchedWorkflows.get(run.id);
  if (direct) return { watch: direct, inherited: false };
  if (!run.parentRunId || !workflowRunRepo) return null;

  const visited = new Set<string>([run.id]);
  let cursorParentId: string | null = run.parentRunId;
  for (let step = 0; step < MAX_WORKFLOW_NESTING_DEPTH + 1 && cursorParentId; step += 1) {
    if (visited.has(cursorParentId)) return null;
    visited.add(cursorParentId);
    const ancestorWatch = watchedWorkflows.get(cursorParentId);
    if (ancestorWatch) return { watch: ancestorWatch, inherited: true };
    const parentRun = workflowRunRepo.findById(cursorParentId);
    cursorParentId = parentRun?.parentRunId ?? null;
  }
  return null;
}

export const REPORTABLE_WORKFLOW_STATUSES = new Set<WorkflowRunStatus>([
  'completed',
  'error',
  'waiting_input',
  'paused_limit',
  'stopped_without_handoff',
]);

export const INHERITED_CHILD_REPORTABLE_STATUSES = new Set<WorkflowRunStatus>([
  'waiting_input',
  'paused_limit',
  'error',
  'stopped_without_handoff',
]);

export const WORKFLOW_STATUS_LABEL: Record<WorkflowRunStatus, string> = {
  draft: '草稿',
  running: '运行中',
  waiting_input: '等待输入/确认',
  paused: '已暂停',
  paused_limit: '达到循环上限',
  error: '执行异常',
  stopped_without_handoff: '未交接已停止',
  completed: '已完成',
};

export interface WorkflowInspectionDeps {
  readonly artifactRepo?: ArtifactRepo;
  readonly getPendingUserInput?: (sessionId: string) => PendingUserInputRequest | null;
}

export interface WorkflowRunInspectionContext {
  readonly activeNodeSessionId?: string;
  readonly pendingUserInput?: ReturnType<typeof formatPendingUserInputForButler>;
  readonly outgoingEdges: Array<{
    readonly edgeId: string;
    readonly label: string;
    readonly to: string | null;
    readonly targetExitId?: string;
  }>;
  readonly latestArtifacts: Array<{
    readonly id: string;
    readonly title: string;
    readonly kind: StoredArtifact['kind'];
    readonly sizeBytes: number;
  }>;
}

export function clipText(
  text: string,
  maxChars: number,
): { readonly text: string; readonly truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return { text: trimmed, truncated: false };
  return { text: `${trimmed.slice(0, maxChars)}\n…（内容较长，已截断）`, truncated: true };
}

export function buildWorkflowRunInspectionContext(
  run: WorkflowRun,
  deps: WorkflowInspectionDeps,
): WorkflowRunInspectionContext {
  const currentState = run.currentNodeId ? run.nodeStates[run.currentNodeId] : undefined;
  const sessionIds = currentState?.sessionIds ?? [];
  const activeNodeSessionId = sessionIds.length > 0 ? sessionIds[sessionIds.length - 1] : undefined;
  const pending = activeNodeSessionId ? (deps.getPendingUserInput?.(activeNodeSessionId) ?? null) : null;
  const outgoingEdges = run.currentNodeId
    ? run.graph.edges
        .filter((e) => e.from === run.currentNodeId)
        .map((e) => ({
          edgeId: e.id,
          label: e.label,
          to: e.to,
          ...(e.targetExitId ? { targetExitId: e.targetExitId } : {}),
        }))
    : [];

  const candidateIds =
    currentState?.latestArtifactIds && currentState.latestArtifactIds.length > 0
      ? currentState.latestArtifactIds
      : (currentState?.artifactIds ?? []);
  const artMap = deps.artifactRepo ? deps.artifactRepo.findByIds(candidateIds) : new Map<string, StoredArtifact>();
  const latestArtifacts = candidateIds
    .map((id) => artMap.get(id))
    .filter((a): a is StoredArtifact => Boolean(a))
    .map((a) => ({
      id: a.id,
      title: a.title,
      kind: a.kind,
      sizeBytes: a.sizeBytes,
    }));

  return {
    ...(activeNodeSessionId ? { activeNodeSessionId } : {}),
    ...(pending ? { pendingUserInput: formatPendingUserInputForButler(pending) } : {}),
    outgoingEdges,
    latestArtifacts,
  };
}

function appendModeAndGuidanceLines(
  lines: string[],
  mode: ButlerWatchMode,
  guidance?: string,
): void {
  lines.push(`- 关注模式：${mode}`);
  if (mode === 'delegate' && guidance?.trim()) {
    lines.push(`- 用户授权原则：${clipText(guidance, 1000).text}`);
  }
}

export function formatSessionSettledNotice(opts: {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly finalStatus: TurnStatus;
  readonly replySummary: string;
  readonly artifactIds: readonly string[];
  readonly errorMessage?: string;
  readonly artifactRepo?: ArtifactRepo;
}): string {
  const statusLabel = opts.finalStatus === 'completed' ? '已完成' : '执行失败';
  const lines = [
    `- 类型：异步会话`,
    `- 标题：「${opts.title}」（sessionId=${opts.sessionId}, workspaceId=${opts.workspaceId}）`,
    `- 结果：${statusLabel}`,
  ];
  appendModeAndGuidanceLines(lines, opts.mode, opts.guidance);
  if (opts.errorMessage) {
    lines.push(`- 错误信息：${clipText(opts.errorMessage, 800).text}`);
  }
  if (opts.replySummary.trim()) {
    const clipped = clipText(opts.replySummary, REPLY_SUMMARY_MAX_CHARS);
    lines.push(`- 最终回复摘要：\n${clipped.text}`);
    if (clipped.truncated) {
      lines.push(
        `（如需查看后续完整内容，可调用 izzy_query({ scope: "session_detail", id: "${opts.sessionId}", filter: { tailTurns: 1, charOffset: ${REPLY_SUMMARY_MAX_CHARS} } })）`,
      );
    }
  }
  if (opts.artifactIds.length > 0) {
    const artMap = opts.artifactRepo ? opts.artifactRepo.findByIds(opts.artifactIds) : new Map<string, StoredArtifact>();
    const items = opts.artifactIds
      .map((id) => artMap.get(id))
      .filter((a): a is StoredArtifact => Boolean(a));
    lines.push(`- 产生产物数量：${opts.artifactIds.length}`);
    if (items.length > 0) {
      lines.push(
        `- 产物清单：${items.map((a) => `「${a.title}」(id=${a.id}, kind=${a.kind})`).join('、')}`,
      );
    }
  }
  return lines.join('\n');
}

export function formatSessionUserInputNotice(opts: {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly pending: PendingUserInputRequest;
}): string {
  const lines = [
    `- 类型：会话等待输入`,
    `- 标题：「${opts.title}」（sessionId=${opts.sessionId}, workspaceId=${opts.workspaceId}）`,
    `- 当前状态：等待回答（requestId=${opts.pending.requestId}）`,
  ];
  appendModeAndGuidanceLines(lines, opts.mode, opts.guidance);
  if (opts.pending.title) {
    lines.push(`- 提问标题：${clipText(opts.pending.title, 200).text}`);
  }
  lines.push(`- 问题详情：${JSON.stringify(opts.pending.questions)}`);
  return lines.join('\n');
}

export function formatWorkflowUpdateNotice(opts: {
  readonly run: WorkflowRun;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly inheritedFromRunId?: string;
  readonly inspection: WorkflowRunInspectionContext;
}): string {
  const { run, inspection } = opts;
  const label = WORKFLOW_STATUS_LABEL[run.status] ?? run.status;
  const lines = [
    `- 类型：${opts.inheritedFromRunId ? '嵌套子工作流运行' : '工作流运行'}`,
    `- 名称：「${run.name}」（runId=${run.id}, workspaceId=${run.workspaceId}）`,
    `- 当前状态：${label}`,
  ];
  if (opts.inheritedFromRunId) {
    lines.push(`- 继承自父工作流关注：parentWatchRunId=${opts.inheritedFromRunId}`);
  }
  appendModeAndGuidanceLines(lines, opts.mode, opts.guidance);
  if (run.currentNodeId) {
    const node = run.graph.nodes.find((n) => n.id === run.currentNodeId);
    if (node) {
      const nodeMode = isAgentWorkflowNode(node) ? node.mode : 'subworkflow';
      lines.push(`- 当前节点：${node.title}（mode=${nodeMode}）`);
    }
    const summary = run.nodeStates[run.currentNodeId]?.summary;
    if (summary?.trim()) {
      lines.push(`- 最新节点摘要：${clipText(summary, 1200).text}`);
    }
  }
  if (inspection.activeNodeSessionId) {
    lines.push(`- 活跃节点会话：sessionId=${inspection.activeNodeSessionId}`);
  }
  if (run.pendingQuestionPrompt) {
    lines.push(`- 待处理问题：${clipText(run.pendingQuestionPrompt, 800).text}`);
  }
  if (inspection.pendingUserInput) {
    lines.push(
      `- 节点待回答问题：requestId=${inspection.pendingUserInput.requestId}, questions=${JSON.stringify(inspection.pendingUserInput.questions)}`,
    );
  }
  if (inspection.outgoingEdges.length > 0) {
    lines.push(
      `- 可选出边：${inspection.outgoingEdges.map((e) => `${e.edgeId}(${e.label || e.to || e.targetExitId || ''})`).join('、')}`,
    );
  }
  if (inspection.latestArtifacts.length > 0) {
    lines.push(
      `- 本轮产物：${inspection.latestArtifacts.map((a) => `「${a.title}」(id=${a.id}, kind=${a.kind})`).join('、')}`,
    );
  }
  if (run.errorMessage) {
    lines.push(`- 错误信息：${clipText(run.errorMessage, 800).text}`);
  }
  return lines.join('\n');
}

export function buildDrainCallbackPrompt(
  notices: ReadonlyArray<{ readonly text: string; readonly mode: ButlerWatchMode }>,
): string {
  const hasDelegate = notices.some((n) => n.mode === 'delegate');
  const hasNotify = notices.some((n) => n.mode === 'notify');
  const policyLines: string[] = [];
  if (hasNotify) {
    policyLines.push(
      '- 对于 `mode=notify` 的条目：仅向用户简洁汇报进展或待处理问题，并按需调用 `butler_present` 推送相关卡片，严禁代答提问或推进工作流。',
    );
  }
  if (hasDelegate) {
    policyLines.push(
      '- 对于 `mode=delegate` 的条目：严格参照用户授权原则。在授权范围内且判断明确时，可直接调用 `respond_user_input` / `advance_workflow_run` / `resolve_workflow_limit` 放行并简短汇报；拿不准、超出授权范围或涉及破坏性/不可逆操作（删除数据、强制覆盖、发布、终止工作流等）时，严禁擅自放行，必须调用 `butler_confirm(op="propose")` 向用户请示。',
    );
  }

  return [
    '<delegated_task_completed>',
    notices.map((n) => n.text).join('\n\n'),
    '</delegated_task_completed>',
    '',
    '以上是你关注的会话或工作流状态更新。请用自然、简短、无内部术语的中文处理（不要露出内部 ID 或工具名）；如需核对完整详情，可再按需调用 `izzy_query`。',
    ...policyLines,
  ].join('\n');
}
