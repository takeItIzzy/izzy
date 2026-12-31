import type { ButlerEntityRef } from '@izzy/shared';
import { formatButlerActionStep } from './butlerActionRegistry';

const QUERY_SCOPE_LABELS: Record<string, string> = {
  overview: '查看全局状态',
  directories: '查看项目目录',
  workspaces: '查看工作区列表',
  sessions: '查看会话列表',
  session_turns: '浏览会话轮次',
  session_detail: '查看会话详情',
  artifacts: '查看产物列表',
  artifact: '查看产物详情',
  tasks: '查看任务列表',
  task: '查看任务详情',
  workflows: '查看工作流列表',
  workflow_run: '查看工作流运行详情',
  watches: '查看关注列表',
  memories: '读取长期记忆',
  butler_history: '检索管家历史对话',
  butler_history_detail: '回看历史消息全文',
  help: '查阅操作参数说明',
};

export function formatButlerToolStep(toolName: string, rawArgs: unknown): string {
  const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;

  if (toolName === 'izzy_query') {
    const scope = typeof args.scope === 'string' ? args.scope : 'overview';
    return QUERY_SCOPE_LABELS[scope] ?? '查询工作台状态';
  }
  if (toolName === 'izzy_execute') {
    const action = typeof args.action === 'string' ? args.action : '';
    return formatButlerActionStep(action, args.payload);
  }
  if (toolName === 'butler_present') {
    return '推送相关卡片';
  }
  if (toolName === 'butler_confirm') {
    const op = typeof args.op === 'string' ? args.op : 'propose';
    return op === 'resolve' ? '更新待确认事项状态' : '整理待确认方案';
  }
  if (toolName === 'butler_memory') {
    const op = typeof args.op === 'string' ? args.op : 'add';
    if (op === 'remove') return '移除一条长期记忆';
    if (op === 'update') return '更新一条长期记忆';
    return '记住新的偏好';
  }
  return '处理调度请求';
}

export function mergeEntityRefs(
  existing: readonly ButlerEntityRef[],
  incoming: readonly ButlerEntityRef[],
): ButlerEntityRef[] {
  if (incoming.length === 0) return [...existing];
  const seen = new Set(existing.map((ref) => `${ref.kind}:${ref.id}`));
  const merged = [...existing];
  for (const ref of incoming) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(ref);
  }
  return merged;
}
