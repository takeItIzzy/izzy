import { z } from 'zod';
import type { SessionKind } from '@izzy/shared';
import {
  BROWSER_READ_MCP_TOOLS,
  BROWSER_READ_TOOL_NAMES,
  BROWSER_WRITE_MCP_TOOLS,
  BROWSER_WRITE_TOOL_NAMES,
} from './mcpBrowserTools';
import { ANNOTATION_MCP_TOOLS, ANNOTATION_READ_TOOL_NAMES } from './mcpAnnotationTools';
import { SHARE_MCP_TOOLS, SHARE_READ_TOOL_NAMES } from './mcpShareTools';
import {
  TASK_READ_MCP_TOOLS,
  TASK_READ_TOOL_NAMES,
  TASK_WRITE_MCP_TOOLS,
  TASK_WRITE_TOOL_NAMES,
  type McpToolDefinition,
} from './mcpTaskTools';
import {
  WORKFLOW_NODE_MCP_TOOLS,
  WORKFLOW_NODE_ONLY_TOOL_NAMES,
  WORKFLOW_READ_MCP_TOOLS,
  WORKFLOW_READ_TOOL_NAMES,
  WORKFLOW_WRITE_MCP_TOOLS,
  WORKFLOW_WRITE_TOOL_NAMES,
} from './mcpWorkflowTools';

export const MCP_SERVER_INSTRUCTIONS = [
  'Izzy MCP Bridge operates exclusively on Izzy product sessions (IDs formatted as "ses_*"), tasks (IDs formatted as "tsk_*"), and the current workspace built-in browser.',
  'NEVER pass provider-internal thread, conversation, or ACP session IDs to these tools.',
  'Use list_sessions to find valid "ses_*" IDs, list_session_turns to browse turn outlines with pagination, read_session to inspect bounded turn text or specific turnSeqs, and send_to_session to message another Izzy session.',
  'Use list_tasks and get_task to inspect Izzy tasks and their projected workspaces/sessions/artifacts; primary sessions may also call create_task and update_task to manage tasks.',
  'Use browser_inspect and browser_screenshot to silently inspect the current workspace built-in browser; primary sessions may also call browser_act (batched steps[]) and browser_eval to drive the page without opening the drawer.',
  'Use workflow_inspect to inspect workflow templates (wf_*) or runs (wfr_*), and call workflow_inspect(target="schema") before authoring or updating graphs with workflow_manage.',
  'Use list_annotations to inspect persisted annotations and review comments (separating owner="self" user annotations from owner="external_reviewer" preview comments), with optional filtering by artifactId, shareId, url, routePath, status, or query. Use share_preview to create/inspect shared preview links and external reviewer comments.',
  'When sending to a session that is currently running, send_to_session automatically enqueues the message instead of interrupting the active turn.',
].join(' ');

const COMMON_SESSION_TOOLS = [
  'list_sessions',
  'list_session_turns',
  'read_session',
  'send_to_session',
] as const;

export const SIDE_SESSION_ALLOWED_TOOLS = [
  ...COMMON_SESSION_TOOLS,
  ...TASK_READ_TOOL_NAMES,
  ...BROWSER_READ_TOOL_NAMES,
  ...WORKFLOW_READ_TOOL_NAMES,
  ...SHARE_READ_TOOL_NAMES,
  ...ANNOTATION_READ_TOOL_NAMES,
] as const;

export const PRIMARY_SESSION_ALLOWED_TOOLS = [
  ...COMMON_SESSION_TOOLS,
  ...TASK_READ_TOOL_NAMES,
  ...TASK_WRITE_TOOL_NAMES,
  ...BROWSER_READ_TOOL_NAMES,
  ...BROWSER_WRITE_TOOL_NAMES,
  ...WORKFLOW_READ_TOOL_NAMES,
  ...WORKFLOW_WRITE_TOOL_NAMES,
  ...SHARE_READ_TOOL_NAMES,
  ...ANNOTATION_READ_TOOL_NAMES,
] as const;

export const WORKFLOW_NODE_ALLOWED_TOOLS = [
  ...PRIMARY_SESSION_ALLOWED_TOOLS,
  ...WORKFLOW_NODE_ONLY_TOOL_NAMES,
] as const;

export function getAllowedToolsForSessionKind(kind: SessionKind): readonly string[] {
  if (kind === 'side') return SIDE_SESSION_ALLOWED_TOOLS;
  if (kind === 'workflow_node') return WORKFLOW_NODE_ALLOWED_TOOLS;
  return PRIMARY_SESSION_ALLOWED_TOOLS;
}

export const ListSessionsArgsSchema = z.object({
  workspaceId: z.string().trim().min(1).optional(),
  includeArchived: z.boolean().optional(),
});

export const ListSessionTurnsArgsSchema = z.object({
  sessionId: z.string().trim().min(1),
  beforeSeq: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(50).default(30),
});

export const ReadSessionArgsSchema = z.object({
  sessionId: z.string().trim().min(1),
  tailTurns: z.number().int().min(1).max(20).optional(),
  turnSeqs: z.array(z.number().int().positive()).min(1).max(10).optional(),
  maxCharsPerTurn: z.number().int().min(500).max(32000).default(16000),
  charOffset: z.number().int().min(0).default(0),
});

export const SendToSessionArgsSchema = z.object({
  targetSessionId: z.string().trim().min(1),
  message: z.string().trim().min(1),
  mode: z.enum(['wait', 'async']).default('wait'),
});

const COMMON_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_sessions',
    description:
      'List Izzy product sessions (format: ses_...) without exposing internal provider thread IDs.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string', description: 'Optional Izzy workspace ID filter' },
        includeArchived: { type: 'boolean' },
      },
    },
  },
  {
    name: 'list_session_turns',
    description:
      'List paginated turn outlines (seq, status, truncated user/assistant previews) for an Izzy product session ID (format: ses_...).',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: 'Izzy product session ID (format: ses_...)',
        },
        beforeSeq: {
          type: 'integer',
          minimum: 1,
          description: 'Optional pagination cursor returning turns with seq < beforeSeq',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 30,
        },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'read_session',
    description:
      'Read bounded turn details (tailTurns or specific turnSeqs) for an Izzy product session ID (format: ses_...), truncating assistantText at maxCharsPerTurn; when truncated is true, continue with charOffset set to nextCharOffset.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: 'Izzy product session ID (format: ses_...)',
        },
        tailTurns: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          default: 5,
          description: 'Number of most recent turns to read when turnSeqs is omitted',
        },
        turnSeqs: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          minItems: 1,
          maxItems: 10,
          description: 'Specific 1-based turn sequence numbers to read',
        },
        maxCharsPerTurn: {
          type: 'integer',
          minimum: 500,
          maximum: 32000,
          default: 16000,
          description: 'Maximum assistantText characters returned per turn',
        },
        charOffset: {
          type: 'integer',
          minimum: 0,
          default: 0,
          description: '0-based character offset into assistantText for reading subsequent chunks',
        },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'send_to_session',
    description:
      'Send a prompt message to another Izzy product session ID (format: ses_...). Automatically enqueues without interrupting if the target session is currently running.',
    inputSchema: {
      type: 'object',
      properties: {
        targetSessionId: {
          type: 'string',
          description: 'Target Izzy product session ID (format: ses_...)',
        },
        message: { type: 'string' },
        mode: {
          type: 'string',
          enum: ['wait', 'async'],
          default: 'wait',
          description: 'Delivery wait mode when target session is idle; busy sessions always enqueue immediately',
        },
      },
      required: ['targetSessionId', 'message'],
    },
  },
];

export function getMcpToolsForSessionKind(kind: SessionKind): readonly McpToolDefinition[] {
  if (kind === 'side') {
    return [
      ...COMMON_MCP_TOOLS,
      ...TASK_READ_MCP_TOOLS,
      ...BROWSER_READ_MCP_TOOLS,
      ...WORKFLOW_READ_MCP_TOOLS,
      ...SHARE_MCP_TOOLS,
      ...ANNOTATION_MCP_TOOLS,
    ];
  }
  const primary = [
    ...COMMON_MCP_TOOLS,
    ...TASK_READ_MCP_TOOLS,
    ...TASK_WRITE_MCP_TOOLS,
    ...BROWSER_READ_MCP_TOOLS,
    ...BROWSER_WRITE_MCP_TOOLS,
    ...WORKFLOW_READ_MCP_TOOLS,
    ...WORKFLOW_WRITE_MCP_TOOLS,
    ...SHARE_MCP_TOOLS,
    ...ANNOTATION_MCP_TOOLS,
  ];
  return kind === 'workflow_node' ? [...primary, ...WORKFLOW_NODE_MCP_TOOLS] : primary;
}
