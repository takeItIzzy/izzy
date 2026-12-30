import {
  BROWSER_DEFAULT_SNAPSHOT_MAX_NODES,
  BrowserActionStepSchema,
  BrowserConsoleLevelSchema,
  BrowserInspectSectionSchema,
  type SessionKind,
} from '@izzy/shared';
import { z } from 'zod';
import type { BrowserControllerService } from '../browser/browserControllerService';
import type { McpToolDefinition, McpToolExecutionOutput } from './mcpTaskTools';

export interface BrowserMcpContext {
  readonly productSessionId: string;
  readonly workspaceId: string;
  readonly sessionKind: SessionKind;
}

export interface BrowserMcpDeps {
  readonly browserController: BrowserControllerService;
}

export const BROWSER_READ_TOOL_NAMES = ['browser_inspect', 'browser_screenshot'] as const;
export const BROWSER_WRITE_TOOL_NAMES = ['browser_act', 'browser_eval'] as const;
const ALL_BROWSER_TOOL_NAMES = new Set<string>([
  ...BROWSER_READ_TOOL_NAMES,
  ...BROWSER_WRITE_TOOL_NAMES,
]);

export function isBrowserMcpTool(toolName: string): boolean {
  return ALL_BROWSER_TOOL_NAMES.has(toolName);
}

const BrowserInspectArgsSchema = z.object({
  include: z.array(BrowserInspectSectionSchema).min(1).default(['state', 'snapshot']),
  interactiveOnly: z.boolean().default(false),
  maxNodes: z.number().int().min(20).max(1000).default(BROWSER_DEFAULT_SNAPSHOT_MAX_NODES),
  consoleLevels: z.array(BrowserConsoleLevelSchema).optional(),
  consoleLimit: z.number().int().min(1).max(200).default(50),
  consoleClear: z.boolean().default(false),
  networkFailedOnly: z.boolean().default(false),
  networkUrlContains: z.string().optional(),
  networkLimit: z.number().int().min(1).max(200).default(50),
  networkClear: z.boolean().default(false),
});

const BrowserScreenshotArgsSchema = z.object({
  format: z.enum(['png', 'jpeg']).default('png'),
  quality: z.number().int().min(40).max(95).default(85),
  maxWidth: z.number().int().min(320).max(2560).default(1440),
  ref: z.string().trim().min(1).optional(),
  selector: z.string().trim().min(1).optional(),
  savePath: z.string().trim().min(1).optional(),
});

const BrowserActArgsSchema = z.object({
  steps: z.array(BrowserActionStepSchema).min(1).max(20),
  returnSnapshot: z.boolean().default(false),
  interactiveOnly: z.boolean().default(false),
  maxNodes: z.number().int().min(20).max(1000).default(BROWSER_DEFAULT_SNAPSHOT_MAX_NODES),
});

const BrowserEvalArgsSchema = z.object({
  expression: z.string().min(1).max(20_000),
  awaitPromise: z.boolean().default(true),
});

export const BROWSER_READ_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'browser_inspect',
    description:
      'Silently inspect the current workspace built-in browser (state, ref-indexed accessibility snapshot, console logs, and network requests) in one call without opening the drawer.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        include: {
          type: 'array',
          items: { type: 'string', enum: ['state', 'snapshot', 'console', 'network'] },
          default: ['state', 'snapshot'],
          description: 'Sections to collect in this inspection call',
        },
        interactiveOnly: {
          type: 'boolean',
          default: false,
          description: 'When true, return only interactive controls in snapshot',
        },
        maxNodes: { type: 'integer', minimum: 20, maximum: 1000, default: 400 },
        consoleLevels: {
          type: 'array',
          items: {
            type: 'string',
            enum: ['log', 'info', 'warn', 'error', 'debug', 'exception'],
          },
        },
        consoleLimit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        consoleClear: {
          type: 'boolean',
          default: false,
          description: 'Primary sessions only: clear console buffer after reading',
        },
        networkFailedOnly: { type: 'boolean', default: false },
        networkUrlContains: { type: 'string' },
        networkLimit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        networkClear: {
          type: 'boolean',
          default: false,
          description: 'Primary sessions only: clear network buffer after reading',
        },
      },
    },
  },
  {
    name: 'browser_screenshot',
    description:
      'Capture a screenshot of the current workspace built-in browser silently and return it directly as an image content block. Optionally crop by ref/selector or save within the workspace root.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['png', 'jpeg'], default: 'png' },
        quality: { type: 'integer', minimum: 40, maximum: 95, default: 85 },
        maxWidth: { type: 'integer', minimum: 320, maximum: 2560, default: 1440 },
        ref: { type: 'string', description: 'Optional snapshot ref (e.g. "e12") to crop' },
        selector: { type: 'string', description: 'Optional CSS selector to crop' },
        savePath: {
          type: 'string',
          description: 'Optional relative or absolute path inside the workspace root to save the image',
        },
      },
    },
  },
];

export const BROWSER_WRITE_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'browser_act',
    description:
      'Execute 1–20 Playwright-style actions sequentially on the current workspace built-in browser silently (goto, reload, back, forward, click, fill/type/select, press, scroll, wait). Stops on first failure and returns completedSteps, failedStepIndex, error, and current state.',
    annotations: { readOnlyHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['goto', 'reload', 'back', 'forward', 'click', 'fill', 'press', 'scroll', 'wait'],
              },
              url: { type: 'string' },
              waitUntil: { type: 'string', enum: ['commit', 'domcontentloaded', 'load'] },
              timeoutMs: { type: 'integer' },
              ref: { type: 'string' },
              selector: { type: 'string' },
              x: { type: 'number' },
              y: { type: 'number' },
              button: { type: 'string', enum: ['left', 'right', 'middle'] },
              clickCount: { type: 'integer', minimum: 1, maximum: 3 },
              value: { type: 'string' },
              mode: { type: 'string', enum: ['fill', 'type', 'select'] },
              clearFirst: { type: 'boolean' },
              submit: { type: 'boolean' },
              key: { type: 'string' },
              deltaX: { type: 'number' },
              deltaY: { type: 'number' },
              text: { type: 'string' },
              textGone: { type: 'string' },
              ms: { type: 'integer' },
            },
            required: ['action'],
          },
        },
        returnSnapshot: {
          type: 'boolean',
          default: false,
          description: 'When true, include a fresh accessibility snapshot after all steps succeed',
        },
        interactiveOnly: { type: 'boolean', default: false },
        maxNodes: { type: 'integer', minimum: 20, maximum: 1000, default: 400 },
      },
      required: ['steps'],
    },
  },
  {
    name: 'browser_eval',
    description:
      'Evaluate a JavaScript expression inside the current workspace built-in browser page and return its JSON-serializable result.',
    annotations: { readOnlyHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        expression: { type: 'string', maxLength: 20_000 },
        awaitPromise: { type: 'boolean', default: true },
      },
      required: ['expression'],
    },
  },
];

export async function executeBrowserMcpTool(
  deps: BrowserMcpDeps,
  ctx: BrowserMcpContext,
  toolName: string,
  rawArgs: unknown,
): Promise<unknown> {
  if (toolName === 'browser_inspect') {
    const args = BrowserInspectArgsSchema.parse(rawArgs);
    const isSide = ctx.sessionKind === 'side';
    return deps.browserController.inspect(
      ctx.workspaceId,
      {
        ...args,
        consoleClear: isSide ? false : args.consoleClear,
        networkClear: isSide ? false : args.networkClear,
      },
      { sessionId: ctx.productSessionId },
    );
  }

  if (toolName === 'browser_screenshot') {
    const args = BrowserScreenshotArgsSchema.parse(rawArgs);
    const result = await deps.browserController.screenshot(
      ctx.workspaceId,
      {
        format: args.format,
        quality: args.quality,
        maxWidth: args.maxWidth,
        ...(args.ref ? { ref: args.ref } : {}),
        ...(args.selector ? { selector: args.selector } : {}),
        ...(args.savePath && ctx.sessionKind !== 'side' ? { savePath: args.savePath } : {}),
      },
      { sessionId: ctx.productSessionId },
    );

    const meta = {
      url: result.url,
      title: result.title,
      width: result.width,
      height: result.height,
      mimeType: result.mimeType,
      ...(result.savedPath ? { savedPath: result.savedPath } : {}),
    };

    const output: McpToolExecutionOutput = {
      __mcpOutput: true,
      content: [
        { type: 'image', data: result.dataBase64, mimeType: result.mimeType },
        { type: 'text', text: JSON.stringify(meta) },
      ],
      structuredContent: meta,
    };
    return output;
  }

  if (toolName === 'browser_act') {
    if (ctx.sessionKind === 'side') {
      throw new Error('browser_act is not permitted in read-only side sessions');
    }
    const args = BrowserActArgsSchema.parse(rawArgs);
    return deps.browserController.act(ctx.workspaceId, args, { sessionId: ctx.productSessionId });
  }

  if (toolName === 'browser_eval') {
    if (ctx.sessionKind === 'side') {
      throw new Error('browser_eval is not permitted in read-only side sessions');
    }
    const args = BrowserEvalArgsSchema.parse(rawArgs);
    return deps.browserController.evaluate(ctx.workspaceId, args, {
      sessionId: ctx.productSessionId,
    });
  }

  throw new Error(`Unknown browser MCP tool: ${toolName}`);
}
