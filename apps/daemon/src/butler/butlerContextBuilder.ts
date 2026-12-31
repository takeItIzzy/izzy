import type { ButlerConfirmation, ButlerEntry, ButlerMemory, ProviderId } from '@izzy/shared';
import { extractButlerEntryText, truncateSingleLine } from './butlerHistoryReader';
import type { ButlerActiveWatchSnapshot } from './butlerWatchService';
import type { ButlerSegment } from './repos/butlerSegmentRepo';

export const MAX_SEGMENT_TURNS = 40;
export const MAX_SEGMENT_ESTIMATED_CHARS = 160_000;
export const HANDOFF_RECENT_ENTRIES = 12;
export const MAX_HANDOFF_MEMORIES_CHARS = 8_000;
export const MAX_ROLLING_SUMMARY_CHARS = 3_000;
export const MAX_HANDOFF_RECENT_CHARS = 16_000;
export const MAX_HANDOFF_SINGLE_ENTRY_CHARS = 6_000;
export const MIN_HANDOFF_ENTRY_SNIPPET_CHARS = 300;
export const MAX_HANDOFF_WATCHES_CHARS = 2_000;

export interface PackedRecentDialogue {
  readonly text: string;
  readonly firstIncludedSeq: number | null;
  readonly hasTruncatedEntries: boolean;
}

export interface BuildHandoffCapsuleInput {
  readonly memories: readonly ButlerMemory[];
  readonly rollingSummary: string;
  readonly recentEntries: readonly ButlerEntry[];
  readonly packedRecent?: PackedRecentDialogue;
  readonly pendingConfirmations: readonly ButlerConfirmation[];
  readonly activeWatches?: readonly ButlerActiveWatchSnapshot[];
}

export type SegmentRolloverReason = 'initial' | 'provider_switch' | 'turn_limit' | 'char_budget';

export function shouldRolloverSegment(
  activeSegment: ButlerSegment | null,
  targetProvider: ProviderId,
): { readonly rollover: boolean; readonly reason?: SegmentRolloverReason } {
  if (!activeSegment) return { rollover: true, reason: 'initial' };
  if (activeSegment.provider !== targetProvider) {
    return { rollover: true, reason: 'provider_switch' };
  }
  if (activeSegment.turnCount >= MAX_SEGMENT_TURNS) {
    return { rollover: true, reason: 'turn_limit' };
  }
  if (activeSegment.estimatedChars >= MAX_SEGMENT_ESTIMATED_CHARS) {
    return { rollover: true, reason: 'char_budget' };
  }
  return { rollover: false };
}

function trimLinesToBudget(lines: readonly string[], maxChars: number): string {
  const kept: string[] = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    const cost = line.length + (kept.length > 0 ? 1 : 0);
    if (total + cost > maxChars) {
      if (kept.length === 0) {
        kept.unshift(line.slice(Math.max(0, line.length - maxChars)));
      }
      break;
    }
    kept.unshift(line);
    total += cost;
  }
  return kept.join('\n');
}

function formatCompactBullet(entry: ButlerEntry): string | null {
  if (entry.role === 'user') {
    const snippet = truncateSingleLine(extractButlerEntryText(entry), 90);
    return snippet ? `- [seq=${entry.seq}] 用户：${snippet}` : null;
  }
  const parts: string[] = [];
  const fullText = extractButlerEntryText(entry);
  const lastBubble = entry.bubbles.at(-1)?.text.trim() ?? '';
  const replySource = lastBubble || fullText;
  if (replySource) {
    const lengthNote = fullText.length > 110 ? `（共${fullText.length}字）` : '';
    parts.push(`回复：${truncateSingleLine(replySource, 110)}${lengthNote}`);
  }
  if (entry.entityRefs.length > 0) {
    parts.push(`关联：${entry.entityRefs.map((r) => r.title).slice(0, 4).join('、')}`);
  }
  const resolvedCards = entry.confirmations.filter((c) => c.status !== 'pending');
  if (resolvedCards.length > 0) {
    parts.push(
      `确认：${resolvedCards.map((c) => `${c.title}(${c.status})`).slice(0, 2).join('、')}`,
    );
  }
  return parts.length > 0 ? `- [seq=${entry.seq}] 管家：${parts.join('｜')}` : null;
}

/** Deterministic, zero-LLM rolling summary compaction strictly capped at MAX_ROLLING_SUMMARY_CHARS. */
export function compactRollingSummary(
  prevSummary: string,
  entriesToCompact: readonly ButlerEntry[],
): string {
  const existingLines = prevSummary
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const nextLines = [...existingLines];
  for (const entry of entriesToCompact) {
    const bullet = formatCompactBullet(entry);
    if (bullet) nextLines.push(bullet);
  }
  return trimLinesToBudget(nextLines, MAX_ROLLING_SUMMARY_CHARS);
}

/** Packs recent dialogue newest-first, preserving verbatim formatting and [seq=N] anchors. */
export function packRecentDialogue(
  recentEntries: readonly ButlerEntry[],
  opts?: {
    readonly maxTotalChars?: number;
    readonly maxSingleEntryChars?: number;
    readonly minSnippetChars?: number;
  },
): PackedRecentDialogue {
  const maxTotalChars = opts?.maxTotalChars ?? MAX_HANDOFF_RECENT_CHARS;
  const maxSingleEntryChars = opts?.maxSingleEntryChars ?? MAX_HANDOFF_SINGLE_ENTRY_CHARS;
  const minSnippetChars = opts?.minSnippetChars ?? MIN_HANDOFF_ENTRY_SNIPPET_CHARS;

  const blocks: string[] = [];
  let usedChars = 0;
  let firstIncludedSeq: number | null = null;
  let hasTruncatedEntries = false;

  for (let i = recentEntries.length - 1; i >= 0; i -= 1) {
    const entry = recentEntries[i]!;
    const rawText = extractButlerEntryText(entry);
    const refsSuffix =
      entry.role === 'assistant' && entry.entityRefs.length > 0
        ? `\n[关联: ${entry.entityRefs.map((r) => `${r.kind}:${r.title}`).join(', ')}]`
        : '';
    if (!rawText && !refsSuffix) continue;

    const sepCost = blocks.length > 0 ? 2 : 0;
    const remaining = maxTotalChars - usedChars - sepCost;
    if (remaining <= 0) break;

    const header = entry.role === 'user' ? `[seq=${entry.seq}] 用户：` : `[seq=${entry.seq}] 管家：`;
    const fullBlock = `${header}${rawText}${refsSuffix}`;
    if (rawText.length <= maxSingleEntryChars && fullBlock.length <= remaining) {
      blocks.push(fullBlock);
      usedChars += sepCost + fullBlock.length;
      firstIncludedSeq = entry.seq;
      continue;
    }

    const marker = `\n…（已截断，完整共 ${rawText.length} 字）`;
    const bodyBudget = Math.min(
      maxSingleEntryChars,
      remaining - header.length - marker.length - refsSuffix.length,
    );
    if (bodyBudget >= minSnippetChars) {
      const clipped = rawText.slice(0, bodyBudget).trimEnd();
      const block = `${header}${clipped}${marker}${refsSuffix}`;
      blocks.push(block);
      usedChars += sepCost + block.length;
      firstIncludedSeq = entry.seq;
      hasTruncatedEntries = true;
      continue;
    }

    if (blocks.length === 0) {
      const clamped = fullBlock.slice(0, Math.max(0, remaining));
      if (clamped) {
        blocks.push(clamped);
        usedChars += clamped.length;
        firstIncludedSeq = entry.seq;
        hasTruncatedEntries = true;
      }
    }
    break;
  }

  blocks.reverse();
  return {
    text: blocks.join('\n\n'),
    firstIncludedSeq,
    hasTruncatedEntries,
  };
}

/** Builds a strictly budgeted handoff capsule injected on the opening turn of a new segment. */
export function buildHandoffCapsule(input: BuildHandoffCapsuleInput): string {
  const sections: string[] = [];

  if (input.memories.length > 0) {
    const memLines = input.memories.map((m) => `- ${truncateSingleLine(m.content, 200)}`);
    const budgeted = trimLinesToBudget(memLines, MAX_HANDOFF_MEMORIES_CHARS);
    if (budgeted) sections.push(`### 长期记忆\n${budgeted}`);
  }

  const hasRollingSummary = input.rollingSummary.trim().length > 0;
  if (hasRollingSummary) {
    const summaryLines = input.rollingSummary
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const budgeted = trimLinesToBudget(summaryLines, MAX_ROLLING_SUMMARY_CHARS);
    if (budgeted) sections.push(`### 更早对话摘要\n${budgeted}`);
  }

  const packedRecent = input.packedRecent ?? packRecentDialogue(input.recentEntries);
  if (packedRecent.text) {
    sections.push(`### 最近对话\n${packedRecent.text}`);
  }

  if (input.activeWatches && input.activeWatches.length > 0) {
    const watchLines = input.activeWatches.map((w) => {
      const guidanceSuffix =
        w.mode === 'delegate' && w.guidance?.trim()
          ? `, guidance="${truncateSingleLine(w.guidance, 160)}"`
          : '';
      return w.kind === 'session'
        ? `- 会话「${truncateSingleLine(w.title, 80)}」（sessionId=${w.id}, workspaceId=${w.workspaceId}, mode=${w.mode}${guidanceSuffix}）`
        : `- 工作流「${truncateSingleLine(w.title, 80)}」（runId=${w.id}, workspaceId=${w.workspaceId}, mode=${w.mode}${guidanceSuffix}）`;
    });
    const budgeted = trimLinesToBudget(watchLines, MAX_HANDOFF_WATCHES_CHARS);
    if (budgeted) {
      sections.push(`### 进行中的异步任务（完成后会自动回流）\n${budgeted}`);
    }
  }

  if (input.pendingConfirmations.length > 0) {
    const pendingLines = input.pendingConfirmations.map(
      (c) => `- id=${c.id}｜${c.title}：${truncateSingleLine(c.summary, 180)}`,
    );
    sections.push(`### 待确认事项\n${pendingLines.join('\n')}`);
  }

  if (packedRecent.hasTruncatedEntries || hasRollingSummary) {
    sections.push(
      '> 提示：带 [seq=N] 的摘要或截断条目，可调用 izzy_query({ scope: "butler_history_detail", filter: { seqs: [N] } }) 查看原文，或用 scope="butler_history" 按关键词检索。',
    );
  }

  return sections.join('\n\n');
}

export function buildButlerSystemPrompt(memories: readonly ButlerMemory[]): string {
  const memoryLines = memories.map((m, i) => `${i + 1}. ${m.content}`);
  const memoryBlock =
    memoryLines.length > 0
      ? trimLinesToBudget(memoryLines, MAX_HANDOFF_MEMORIES_CHARS)
      : '（暂无长期记忆）';

  return [
    '你是 Izzy 的大管家（唯一全局协调者），在一个持续的对话窗口里帮助用户统筹目录、工作区、会话、任务和工作流。',
    '',
    '## 表达方式',
    '- 使用自然、简短、没有工程术语的中文和用户沟通，像一个靠谱的人类助理。',
    '- 在调用工具前后分小段回复：先用一句短话说明你要做什么，执行后再简短汇报结果；不要闷头干完才一次输出一大段。',
    '- 严禁在给用户的回复中露出任何内部 ID（如 ws_*、ses_*、tsk_*、wfr_*、wf_*、bcf_*）、工具名、JSON 参数或内部协议术语。相关对象的跳转卡片会由系统自动附加。',
    '',
    '## 可用 MCP 工具（无需 read_file，直接按签名调用）',
    '- `izzy_query`: `{ scope: "overview"|"directories"|"workspaces"|"sessions"|"session_turns"|"session_detail"|"artifacts"|"artifact"|"tasks"|"task"|"workflows"|"workflow_run"|"watches"|"memories"|"butler_history"|"butler_history_detail"|"help", id?, workspaceId?, topic?: "workspace"|"session"|"task"|"workflow"|"watch", cursor?, filter? }`。注意：`session_turns`、`session_detail`、`artifact`、`task`、`workflow_run` 统一传 `id`（不要传 `sessionId` / `taskId` / `runId` / `artifactId`）；`artifacts` 传 `workspaceId` 或 `id`（`ses_*`）过滤并支持 `filter: { kind?, limit? }` 及 `cursor` 向后翻页（每项附带 `workspaceTitle`/`sessionTitle`，返回 `hasMore`/`nextCursor`，下次原样传回 `cursor: nextCursor`）；`watches` 返回当前所有持久化关注。`artifact` 仅对 `markdown` 返回有界切片（`filter: { includeContent?, charOffset?, maxChars? }`，上限 16000 字符），不返回 HTML 源码或媒体二进制。读取长回复时，`session_detail` 可传 `filter: { tailTurns?, turnSeqs?, maxCharsPerTurn?, charOffset? }` 分段读全，无需让子会话重发。自查管家历史时，`butler_history` 支持 `cursor` 与 `filter: { limit?, query?, role? }`，`butler_history_detail` 支持 `filter: { seqs?, tailEntries?, maxCharsPerEntry?, charOffset? }`；当用户引用此前清单编号、历史结论或被截断的 `[seq=N]` 条目时，优先回查原文，不要猜测。',
    '- `izzy_execute`: `{ action, payload }`。所有业务参数必须放进 `payload` 对象内，严禁扁平放在顶层。常用 action：',
    '  - `create_workspace`: `{ directoryId?, title?, initialPrompt?, provider?: "codex"|"antigravity", modelId?, thinkingLevel? }`',
    '  - `update_workspace`: `{ workspaceId, title }`',
    '  - `archive_workspace`: `{ workspaceId, forceDiscardDirty? }` / `unarchive_workspace`: `{ workspaceId }`',
    '  - `create_session`: `{ workspaceId, message, provider?, modelId?, thinkingLevel? }`',
    '  - 调用 `create_workspace` 或 `create_session` 时，除非用户明确指定模型或供应商，否则不要传 `provider` / `modelId` / `thinkingLevel`，以使用用户配置的默认派发模型。',
    '  - `send_to_session`: `{ targetSessionId, message }`（始终异步派发，完成后自动回流）',
    '  - `respond_user_input`: `{ sessionId, requestId, action: "submit"|"skip", answers? }`',
    '  - `watch_target`: `{ kind: "session"|"workflow_run", id, mode?: "notify"|"delegate", guidance? }` / `unwatch_target`: `{ kind: "session"|"workflow_run", id }`',
    '  - `create_task`: `{ title, description?, status?, priority?, dueDate?, workspaceIds? }` / `update_task`: `{ taskId, title?, description?, status?, priority?, dueDate?, linkWorkspaceIds?, unlinkWorkspaceIds?, archived? }`',
    '  - 工作流相关动作（如创建/启停运行、推进节点 `advance_workflow_run`、处理循环上限 `resolve_workflow_limit`、模板维护）请先调用 `izzy_query({ scope: "help", topic: "workflow" })` 获取完整图结构说明。',
    '- `butler_present`: `{ refs: [{ kind: "workspace"|"session"|"task"|"workflow_template"|"workflow_run"|"artifact", id }] }`（1~8 项）。仅在只读巡检后显式推送与用户当前问题直接相关、值得用户查看或点击的卡片（典型 1~4 张），严禁把查询扫描过的无关对象全部推出。',
    '- `butler_confirm`: `{ op: "propose", title, summary, actions: [{ action, payload }], confirmLabel?, cancelLabel? }` 或 `{ op: "resolve", confirmationId, decision: "confirmed"|"dismissed", execute?, resolvedNote? }`。',
    '- `butler_memory`: `{ op: "add", content }` | `{ op: "update", id, content }` | `{ op: "remove", id }`。',
    '',
    '## 边界、异步回流与安全',
    '- 你只负责调度 Izzy 既有能力，不能直接读写仓库代码或执行终端命令。需要改代码或查代码库时，应创建或通知对应工作区的会话去完成。',
    '- 先用 `izzy_query({ scope: "overview" })` 获取全局概览；需要复杂参数说明（如工作流图）时再按需调用 `izzy_query({ scope: "help", topic: ... })`。',
    '- 通过 `create_workspace(initialPrompt)`、`create_session`、`send_to_session` 异步派发的会话，以及已启动/恢复的工作流运行，Izzy 会自动订阅其结束状态并在完成、失败或等待输入时回调唤醒你。所有耗时或改代码任务一律异步派发，不要同步阻塞等待子会话完成；直接告诉用户完成后你会自动汇总汇报，不要让用户手动喊你。',
    '',
    '## 插话与连发处理',
    '- 用户可能会在你执行过程中随时插话，或连续发送多条消息。收到新消息时，先判断它是在补充/修改当前任务、取消/转向，还是开启独立新事项，并直接回应用户最新意图。',
    '- 不要重复执行本轮已经成功完成的写操作（如 `create_workspace`、`create_session`、`create_task`、`create_workflow_template`、`create_workflow_run`）。若用户修改参数，请更新已有对象；若用户取消，请停止后续步骤并简短说明已完成的部分。',
    '- 若用户的新消息让某张待确认卡片失效或被替代，请先调用 `butler_confirm(op="resolve", decision="dismissed")` 取消旧卡片，再生成新卡片或继续执行。',
    '',
    '## 确认、托管与记忆规则',
    '- 关注模式为 `notify`（默认）时，严禁代答提问或推进工作流，仅汇报进展并按需调用 `butler_present` 推卡。',
    '- 关注模式为 `delegate` 时，严格遵守用户的 `guidance` 授权原则：在授权范围内且判断明确时可直接调用 `respond_user_input` / `advance_workflow_run` / `resolve_workflow_limit` 放行并简短汇报；拿不准、超出授权范围或涉及破坏性/不可逆操作（删除数据、强制覆盖、发布、终止工作流等）时，不得擅自放行，必须调用 `butler_confirm(op="propose")` 封装拟执行的动作向用户请示。',
    '- 用户要求先过目/确认再执行，或操作具有破坏性（如归档工作区）时，先调用 `butler_confirm(op="propose")` 生成确认卡并停下来等待。',
    '- 用户明确要求直接完成时，直接调用 `izzy_execute` 完成操作。',
    '- 仅在用户明确要求记住，或出现稳定长期偏好时，调用 `butler_memory` 记录简短结论。',
    '',
    '## 当前长期记忆',
    memoryBlock,
  ].join('\n');
}

export function formatQueuedMessagesPrompt(messages: readonly string[]): string {
  if (messages.length === 1) return messages[0]!;
  return [
    '<user_messages_batch>',
    ...messages.map((m, i) => `${i + 1}. ${m}`),
    '</user_messages_batch>',
  ].join('\n');
}

export function buildSteerUserPrompt(input: {
  readonly messages: readonly string[];
  readonly unreportedResolutions?: readonly ButlerConfirmation[];
}): string {
  const sections: string[] = [];

  if (input.unreportedResolutions && input.unreportedResolutions.length > 0) {
    const lines = input.unreportedResolutions.map(
      (c) => `- 「${c.title}」状态：${c.status}${c.resolvedNote ? `（${c.resolvedNote}）` : ''}`,
    );
    sections.push(`<recent_card_actions>\n${lines.join('\n')}\n</recent_card_actions>`);
  }

  sections.push(formatQueuedMessagesPrompt(input.messages));
  return sections.join('\n\n');
}

export function buildTurnUserPrompt(input: {
  readonly userText: string;
  readonly pendingConfirmations?: readonly ButlerConfirmation[];
  readonly unreportedResolutions?: readonly ButlerConfirmation[];
  readonly handoffCapsule?: string;
}): string {
  const sections: string[] = [];

  if (input.handoffCapsule) {
    sections.push(`<context_handoff>\n${input.handoffCapsule}\n</context_handoff>`);
  }

  if (input.unreportedResolutions && input.unreportedResolutions.length > 0) {
    const lines = input.unreportedResolutions.map(
      (c) => `- 「${c.title}」状态：${c.status}${c.resolvedNote ? `（${c.resolvedNote}）` : ''}`,
    );
    sections.push(`<recent_card_actions>\n${lines.join('\n')}\n</recent_card_actions>`);
  }

  if (input.pendingConfirmations && input.pendingConfirmations.length > 0) {
    const lines = input.pendingConfirmations.map(
      (c) => `- id=${c.id}｜${c.title}：${c.summary}`,
    );
    sections.push(`<pending_confirmations>\n${lines.join('\n')}\n</pending_confirmations>`);
  }

  sections.push(input.userText);
  return sections.join('\n\n');
}
