import { ButlerEntityKindSchema } from '@izzy/shared';
import { z } from 'zod';
import type { McpToolDefinition } from '../mcp/mcpTaskTools';

export const BUTLER_MCP_INSTRUCTIONS = [
  'You are the Izzy Butler coordinator operating exclusively via 5 minimal MCP tools.',
  'Use izzy_query(scope="overview") first for compact global context, and izzy_query(scope="help", topic=...) to fetch detailed action schemas on demand.',
  'Use izzy_execute for direct write actions, butler_present to surface 1-4 directly relevant entity/artifact cards, butler_confirm for confirmation proposals or resolving pending cards, and butler_memory for durable user preferences.',
].join(' ');

export const BUTLER_MCP_TOOL_NAMES = [
  'izzy_query',
  'izzy_execute',
  'butler_present',
  'butler_confirm',
  'butler_memory',
] as const;

const POSITIVE_INT_STRING_RE = /^\d+$/;

export interface ArtifactListCursor {
  readonly updatedAt: number;
  readonly id: string;
}

export function formatArtifactListCursor(cursor: ArtifactListCursor): string {
  return `${cursor.updatedAt}:${cursor.id}`;
}

export function parseArtifactListCursor(raw: unknown): ArtifactListCursor | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const sepIdx = trimmed.indexOf(':');
  if (sepIdx <= 0) return null;
  const tsPart = trimmed.slice(0, sepIdx);
  const idPart = trimmed.slice(sepIdx + 1).trim();
  if (!POSITIVE_INT_STRING_RE.test(tsPart) || !idPart) return null;
  const updatedAt = Number(tsPart);
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) return null;
  return { updatedAt, id: idPart };
}

export const PositiveIntCursorSchema = z.preprocess((value) => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (POSITIVE_INT_STRING_RE.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed)) return parsed;
    }
  }
  return value;
}, z.number().int().positive().safe());

export const IzzyQueryArgsSchema = z
  .object({
    scope: z
      .enum([
        'overview',
        'directories',
        'workspaces',
        'sessions',
        'session_turns',
        'session_detail',
        'artifacts',
        'artifact',
        'tasks',
        'task',
        'workflows',
        'workflow_run',
        'watches',
        'memories',
        'butler_history',
        'butler_history_detail',
        'help',
      ])
      .default('overview'),
    id: z.string().trim().min(1).optional(),
    workspaceId: z.string().trim().min(1).optional(),
    filter: z.record(z.string(), z.unknown()).optional(),
    cursor: z.union([z.number(), z.string()]).optional(),
    topic: z.enum(['workspace', 'session', 'task', 'workflow', 'watch']).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.cursor === undefined) return;
    if (data.scope === 'artifacts') {
      if (!parseArtifactListCursor(data.cursor)) {
        ctx.addIssue({
          code: 'custom',
          path: ['cursor'],
          message:
            'Artifacts cursor must be a "<updatedAt>:<artifactId>" string returned as nextCursor',
        });
      }
      return;
    }
    if (!PositiveIntCursorSchema.safeParse(data.cursor).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['cursor'],
        message: 'Cursor must be a positive safe integer (or numeric string)',
      });
    }
  });

export const IzzyExecuteArgsSchema = z
  .object({
    action: z.string().trim().min(1),
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export const ButlerPresentArgsSchema = z
  .object({
    refs: z
      .array(
        z.object({
          kind: ButlerEntityKindSchema,
          id: z.string().trim().min(1),
        }),
      )
      .min(1)
      .max(8),
  })
  .strict();

export const ButlerConfirmArgsSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('propose'),
    title: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(1000),
    confirmLabel: z.string().trim().min(1).max(32).optional(),
    cancelLabel: z.string().trim().min(1).max(32).optional(),
    actions: z
      .array(
        z.object({
          action: z.string().trim().min(1),
          payload: z.record(z.string(), z.unknown()).default({}),
        }),
      )
      .min(1)
      .max(10),
  }),
  z.object({
    op: z.literal('resolve'),
    confirmationId: z.string().trim().min(1),
    decision: z.enum(['confirmed', 'dismissed']),
    execute: z.boolean().optional(),
    resolvedNote: z.string().trim().max(240).optional(),
  }),
]);

export const ButlerMemoryArgsSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), content: z.string().trim().min(1).max(500) }),
  z.object({
    op: z.literal('update'),
    id: z.string().trim().min(1),
    content: z.string().trim().min(1).max(500),
  }),
  z.object({ op: z.literal('remove'), id: z.string().trim().min(1) }),
]);

export const BUTLER_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'izzy_query',
    description:
      'Read Izzy state, inspect Butler self history (butler_history / butler_history_detail), or fetch action schemas on demand. Start with scope="overview" for compact global context; use scope="help" with topic="workspace"|"session"|"task"|"workflow" before complex writes.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: [
            'overview',
            'directories',
            'workspaces',
            'sessions',
            'session_turns',
            'session_detail',
            'artifacts',
            'artifact',
            'tasks',
            'task',
            'workflows',
            'workflow_run',
            'watches',
            'memories',
            'butler_history',
            'butler_history_detail',
            'help',
          ],
        },
        id: { type: 'string' },
        workspaceId: { type: 'string' },
        filter: { type: 'object' },
        cursor: {
          type: ['integer', 'string'],
          description:
            'Pagination cursor: positive integer seq for session_turns/butler_history, or nextCursor string ("<updatedAt>:<artifactId>") for artifacts.',
        },
        topic: { type: 'string', enum: ['workspace', 'session', 'task', 'workflow', 'watch'] },
      },
      required: ['scope'],
    },
  },
  {
    name: 'izzy_execute',
    description:
      'Execute an Izzy orchestration action. Quick specs: create_task{title,status?,priority?,dueDate?,workspaceIds?}; update_task{taskId,title?,status?,priority?,archived?,linkWorkspaceIds?}; create_workspace{directoryId?,title?,initialPrompt?}; create_session{workspaceId,message}; send_to_session{targetSessionId,message}. For workflow actions, call izzy_query(scope="help", topic="workflow") first. Invalid payloads return the expected schema hint.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        payload: { type: 'object' },
      },
      required: ['action', 'payload'],
    },
  },
  {
    name: 'butler_present',
    description:
      'Explicitly attach 1-8 validated entity or artifact cards (typically 1-4 most relevant) to the current Butler reply. Only pass real IDs obtained from izzy_query/izzy_execute.',
    inputSchema: {
      type: 'object',
      properties: {
        refs: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: ['workspace', 'session', 'task', 'workflow_template', 'workflow_run', 'artifact'],
              },
              id: { type: 'string' },
            },
            required: ['kind', 'id'],
          },
        },
      },
      required: ['refs'],
    },
  },
  {
    name: 'butler_confirm',
    description:
      'Manage confirmation cards. op="propose" creates a pending card with actions[] using the same action names as izzy_execute (or "continue_turn"{instruction}); op="resolve" transitions a pending card when the user responds in chat.',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['propose', 'resolve'] },
        title: { type: 'string' },
        summary: { type: 'string' },
        confirmLabel: { type: 'string' },
        cancelLabel: { type: 'string' },
        actions: { type: 'array', items: { type: 'object' } },
        confirmationId: { type: 'string' },
        decision: { type: 'string', enum: ['confirmed', 'dismissed'] },
        execute: { type: 'boolean' },
        resolvedNote: { type: 'string' },
      },
      required: ['op'],
    },
  },
  {
    name: 'butler_memory',
    description: 'Add, update, or remove a durable Butler long-term memory entry.',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['add', 'update', 'remove'] },
        id: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['op'],
    },
  },
];
