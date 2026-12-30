import type { SessionKind } from '@izzy/shared';

export interface IzzyHostPromptInput {
  readonly productSessionId: string;
  readonly role: SessionKind;
  readonly primarySessionId?: string;
  readonly cwd: string;
  readonly mcpEnabled: boolean;
  readonly shareEnabled?: boolean;
  readonly extraSystemPrompt?: string;
}

/**
 * Builds the layered Izzy host developer instructions injected via native provider prompt APIs.
 * Layer 1 defines product session identity and MCP ID namespace rules;
 * Layer 2 scopes primary/workflow_node vs read-only side-session capabilities;
 * Layer 3 appends dynamic workflow node SOP and handoff instructions when supplied.
 */
export function buildIzzyHostPrompt(input: IzzyHostPromptInput): string {
  const lines: string[] = [
    'Izzy Host Context:',
    `- izzy_session_id: ${input.productSessionId}`,
    `- izzy_session_role: ${input.role}`,
    `- workspace_cwd: ${input.cwd}`,
  ];

  if (input.mcpEnabled) {
    lines.push(
      '- ID namespace rule: "izzy_session_id" and any "ses_*" identifier belong strictly to Izzy\'s product session layer; "tsk_*" to tasks; "wf_*" to workflow templates; "wfr_*" to workflow runs. Pass these IDs ONLY to tools provided by the "izzy" MCP server (including any runtime-suffixed "izzy_*" server). NEVER pass Izzy "ses_*" IDs to provider-native thread, conversation, or subagent tools.',
    );
  }

  if (input.role === 'side') {
    if (input.primarySessionId) {
      lines.push(`- izzy_primary_session_id: ${input.primarySessionId}`);
    }
    lines.push(
      '- Read-only advisor boundary: This is an Izzy side advisor session. Inspect code, analyze options, and answer questions only. Do NOT modify workspace files, run mutating shell commands, or create or register deliverables/artifacts.',
    );
    if (input.mcpEnabled) {
      lines.push(
        '- Main-session context retrieval: User messages may include quoted excerpts from the primary session. When broader primary-session context is needed, call "izzy.list_session_turns" first to inspect available turns, then call "izzy.read_session" with targeted "turnSeqs" on "izzy_primary_session_id".',
        '- Built-in browser inspection (read-only, silent): call "browser_inspect" and "browser_screenshot" to inspect the current workspace built-in browser state, DOM snapshot, console logs, network requests, and screenshots.',
        '- Annotations & review comments: call "list_annotations" to inspect external reviewer comments on shared previews and submitted user annotations in this session (supports filtering by owner, status, artifactId, url, routePath, shareId, or query).',
        '- Primary-session relay gate: NEVER send messages to the primary session autonomously. Call "izzy.send_to_session" targeting "izzy_primary_session_id" ONLY when the user explicitly asks you to send, sync, notify, or hand off conclusions to the main session.',
      );
    }
    return appendExtra(lines.join('\n'), input.extraSystemPrompt);
  }

  if (input.mcpEnabled) {
    lines.push(
      '- Use "list_sessions", "list_session_turns", "read_session", and "send_to_session" MCP tools when coordinating with other Izzy sessions. Use "list_tasks", "get_task", "create_task", and "update_task" to inspect or manage Izzy tasks.',
      '- Built-in browser (silent, workspace-isolated): use "browser_inspect" (state/snapshot/console/network), "browser_screenshot" (returns image directly), "browser_act" (batched Playwright-style steps[]), and "browser_eval" to inspect and verify web apps without opening the user drawer.',
      '- Annotations & review comments: call "list_annotations" to inspect external reviewer comments on shared previews and submitted user annotations in this session (supports filtering by owner, status, artifactId, url, routePath, shareId, or query).',
    );
    if (input.shareEnabled) {
      lines.push(
        '- Preview sharing: use "share_preview" (action="guide"|"check"|"create"|"list"|"comments"|"revoke") to build shareable demos and read external reviewer comments.',
      );
    }
    if (input.role === 'workflow_node') {
      lines.push(
        '- Workflow node handoff: this session is currently bound to a workflow node (superseding any earlier Izzy Host Context / primary role); use "complete_workflow_node" once this node\'s work is complete according to the Workflow Node Context below.',
      );
    }
  }

  return appendExtra(lines.join('\n'), input.extraSystemPrompt);
}

function appendExtra(base: string, extra?: string): string {
  const trimmed = extra?.trim();
  return trimmed ? `${base}\n\n${trimmed}` : base;
}
