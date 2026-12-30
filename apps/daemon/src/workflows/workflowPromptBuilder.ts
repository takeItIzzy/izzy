import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  isAgentWorkflowNode,
  WorkflowEdgeDef,
  WorkflowNodeDef,
  WorkflowRun,
} from '@izzy/shared';
import {
  buildRunContextBlock,
  formatArtifactLine,
  type WorkflowPromptArtifact,
} from './workflowContextAssembler';

export type { WorkflowPromptArtifact };

export function buildWorkflowNodeSystemPrompt(run: WorkflowRun, node: WorkflowNodeDef): string {
  const nodeState = run.nodeStates[node.id];
  const nodeTitleById = new Map(run.graph.nodes.map((n) => [n.id, n.title]));
  const outgoing = run.graph.edges.filter((e) => e.from === node.id);

  const mode = isAgentWorkflowNode(node) ? node.mode : 'auto';
  const sop = isAgentWorkflowNode(node) ? node.sop : '';
  const exitLabelById = new Map((run.graph.exits ?? []).map((ex) => [ex.id, ex.label]));
  const lines: string[] = [
    'Workflow Node Context:',
    `- workflow_run_id: ${run.id}`,
    `- workflow_name: ${run.name}`,
    `- node_id: ${node.id}`,
    `- node_title: ${node.title}`,
    `- node_mode: ${mode}`,
    `- reentry: ${node.reentry}`,
    `- round: ${nodeState?.round || 1}`,
  ];

  if (run.goal.trim()) {
    lines.push(`- workflow_goal: ${run.goal.trim()}`);
  }

  if (sop.trim()) {
    lines.push('', 'Node SOP:', sop.trim());
  }

  if (outgoing.length > 0) {
    lines.push('', 'Outgoing edges (pass exact edgeId to complete_workflow_node):');
    for (const edge of outgoing) {
      const targetDesc =
        edge.targetExitId !== undefined
          ? `[exit: ${exitLabelById.get(edge.targetExitId) ?? edge.targetExitId}] (${edge.targetExitId})`
          : `"${(edge.to ? nodeTitleById.get(edge.to) : undefined) ?? edge.to}" (${edge.to})`;
      const used = run.edgeTraversals[edge.id] ?? 0;
      const quota = edge.maxTraversals !== null ? ` [quota ${used}/${edge.maxTraversals}]` : '';
      lines.push(
        `- edgeId="${edge.id}" -> ${targetDesc}: ${edge.label || '继续'}${quota}`,
      );
    }
  } else {
    lines.push('', 'Outgoing edges: none (calling complete_workflow_node completes the workflow).');
  }

  lines.push(
    '',
    'Handoff Rule:',
    mode === 'auto'
      ? `- Execute the SOP independently. When finished, call "complete_workflow_node" with a concise summary (2-5 bullets, <= ${MAX_WORKFLOW_NODE_SUMMARY_CHARS} chars; put lengthy details in artifactPaths markdown files), artifactPaths for any local deliverable files you produced (reports/screenshots/recordings; you may write non-repo reports under /tmp to avoid dirtying git), optional artifactIds for existing upstream artifacts, and edgeId (required when multiple outgoing edges exist; omit if terminal).`
      : `- Collaborate with the user first. Do NOT call "complete_workflow_node" until the user confirms readiness to advance; when calling it, pass a concise summary (<= ${MAX_WORKFLOW_NODE_SUMMARY_CHARS} chars; put lengthy details in artifactPaths markdown files) and artifactPaths for any local deliverable files produced.`,
    '- If "complete_workflow_node" returns outcome="paused_limit", ask the user to add a round, branch, or terminate via Izzy\'s workflow UI controls (chat replies cannot override paused_limit; do NOT bypass the workflow with send_to_session).',
  );

  return lines.join('\n');
}

export function buildWorkflowNodeKickoffMessage(opts: {
  readonly run: WorkflowRun;
  readonly node: WorkflowNodeDef;
  readonly fromNode?: WorkflowNodeDef;
  readonly fromSessionId?: string;
  readonly edge?: WorkflowEdgeDef;
  readonly handoffSummary?: string;
  readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
  readonly workspaceArtifacts?: readonly WorkflowPromptArtifact[];
}): string {
  const { run, node, fromNode, fromSessionId, edge, handoffSummary, handoffArtifacts } = opts;

  if (!fromNode && !edge) {
    const goal = run.goal.trim();
    if (goal) return goal;
    return `请按当前节点「${node.title}」的 SOP 开始处理。`;
  }

  const lines: string[] = ['[Workflow Handoff]'];
  if (fromNode) {
    const resolvedFromSid = fromSessionId ?? run.nodeStates[fromNode.id]?.sessionIds.at(-1);
    lines.push(
      `- 上游节点: ${fromNode.title} (${fromNode.id})${resolvedFromSid ? ` · session: ${resolvedFromSid}` : ''}`,
    );
  }
  if (edge) {
    lines.push(`- 流转条件: ${edge.label || edge.id}`);
  }
  if (run.goal.trim()) {
    lines.push(`- 总目标: ${run.goal.trim()}`);
  }
  if (handoffSummary?.trim()) {
    lines.push('', '交接摘要:', handoffSummary.trim());
  }
  if (handoffArtifacts && handoffArtifacts.length > 0) {
    lines.push('', '交付产物:');
    for (const art of handoffArtifacts) {
      lines.push(formatArtifactLine(art));
    }
  }
  lines.push(...buildRunContextBlock(opts));
  lines.push('', `请基于以上交接内容开始「${node.title}」阶段的工作。`);
  return lines.join('\n');
}

/**
 * Context firewall kickoff for Form B subworkflow entry nodes: carries only
 * parent handoff summary, verified artifacts, and resolved child goal.
 */
export function buildParentToChildKickoffMessage(opts: {
  readonly childRun: WorkflowRun;
  readonly entryNode: WorkflowNodeDef;
  readonly parentRun: WorkflowRun;
  readonly fromNode?: WorkflowNodeDef;
  readonly fromSessionId?: string;
  readonly edge?: WorkflowEdgeDef;
  readonly handoffSummary?: string;
  readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
}): string {
  const { childRun, entryNode, parentRun, fromNode, fromSessionId, edge, handoffSummary, handoffArtifacts } = opts;
  const hasHandoff = Boolean(
    handoffSummary?.trim() || (handoffArtifacts && handoffArtifacts.length > 0) || fromNode,
  );
  if (!hasHandoff) {
    return childRun.goal.trim() || `请按子工作流节点「${entryNode.title}」的 SOP 开始处理。`;
  }

  const lines: string[] = ['[Subworkflow Handoff]'];
  lines.push(`- 父流程: ${parentRun.name} (${parentRun.id})`);
  if (fromNode) {
    lines.push(
      `- 上游节点: ${fromNode.title} (${fromNode.id})${fromSessionId ? ` · session: ${fromSessionId}` : ''}`,
    );
  }
  if (edge) {
    lines.push(`- 流转条件: ${edge.label || edge.id}`);
  }
  if (childRun.goal.trim()) {
    lines.push(`- 子流程目标: ${childRun.goal.trim()}`);
  }
  if (handoffSummary?.trim()) {
    lines.push('', '交接摘要:', handoffSummary.trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS));
  }
  if (handoffArtifacts && handoffArtifacts.length > 0) {
    lines.push('', '交付产物:');
    for (const art of handoffArtifacts) {
      lines.push(formatArtifactLine(art));
    }
  }
  lines.push('', `请基于以上交接内容开始「${entryNode.title}」阶段的工作。`);
  return lines.join('\n');
}

export function buildSubworkflowWakeupMessage(opts: {
  readonly childRun: WorkflowRun;
  readonly outcome: 'completed' | 'error' | 'terminated';
  readonly completedExitLabel?: string | null;
  readonly summary: string;
  readonly artifacts?: readonly WorkflowPromptArtifact[];
}): string {
  const outcomeLabel =
    opts.outcome === 'completed'
      ? opts.completedExitLabel
        ? `已完成（出口：${opts.completedExitLabel}）`
        : '已完成'
      : opts.outcome === 'error'
        ? '执行报错'
        : '已终止';
  const lines: string[] = [
    '[Subworkflow Wakeup]',
    `- 子工作流: ${opts.childRun.name} (${opts.childRun.id})`,
    `- 结果状态: ${outcomeLabel}`,
  ];
  const trimmedSummary = opts.summary.trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);
  if (trimmedSummary) {
    lines.push('', '收敛摘要:', trimmedSummary);
  }
  if (opts.artifacts && opts.artifacts.length > 0) {
    lines.push('', '相关产物:', ...opts.artifacts.map((art) => formatArtifactLine(art)));
  }
  lines.push('', '请核验以上子工作流结果，并继续完成当前任务或调用 complete_workflow_node 收尾。');
  return lines.join('\n');
}
