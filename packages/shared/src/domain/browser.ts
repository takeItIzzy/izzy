import { z } from 'zod';

export const SHARED_BROWSER_PARTITION = 'persist:izzy-browser';
export const BROWSER_PARTITION_PREFIX = 'persist:izzy-ws-';
export const DRAFT_BROWSER_PARTITION = 'persist:izzy-ws-__draft__';
export const BROWSER_MAX_CONSOLE_ENTRIES = 200;
export const BROWSER_MAX_NETWORK_ENTRIES = 200;
export const BROWSER_DEFAULT_SNAPSHOT_MAX_NODES = 400;

export function getWorkspaceBrowserPartition(workspaceKey: string): string {
  const safe = workspaceKey.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${BROWSER_PARTITION_PREFIX}${safe || '__draft__'}`;
}

export function isBrowserPartition(partition: string): boolean {
  return partition === SHARED_BROWSER_PARTITION || partition.startsWith(BROWSER_PARTITION_PREFIX);
}

export const BrowserViewportSizeSchema = z.object({
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});
export type BrowserViewportSize = z.infer<typeof BrowserViewportSizeSchema>;

export const BrowserPageStateSchema = z.object({
  workspaceId: z.string().min(1),
  mounted: z.boolean(),
  url: z.string(),
  title: z.string(),
  isLoading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  viewport: BrowserViewportSizeSchema,
});
export type BrowserPageState = z.infer<typeof BrowserPageStateSchema>;

export const BrowserSnapshotNodeSchema = z.object({
  ref: z.string().min(1),
  role: z.string().min(1),
  name: z.string(),
  value: z.string().optional(),
  description: z.string().optional(),
  focused: z.boolean().optional(),
  disabled: z.boolean().optional(),
  checked: z.union([z.boolean(), z.literal('mixed')]).optional(),
  selected: z.boolean().optional(),
  expanded: z.boolean().optional(),
  level: z.number().int().positive().optional(),
  depth: z.number().int().nonnegative(),
});
export type BrowserSnapshotNode = z.infer<typeof BrowserSnapshotNodeSchema>;

export const BrowserSnapshotResultSchema = z.object({
  url: z.string(),
  title: z.string(),
  snapshotId: z.string().min(1),
  nodeCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  treeText: z.string(),
  nodes: z.array(BrowserSnapshotNodeSchema),
});
export type BrowserSnapshotResult = z.infer<typeof BrowserSnapshotResultSchema>;

export const BrowserConsoleLevelSchema = z.enum([
  'log',
  'info',
  'warn',
  'error',
  'debug',
  'exception',
]);
export type BrowserConsoleLevel = z.infer<typeof BrowserConsoleLevelSchema>;

export const BrowserConsoleEntrySchema = z.object({
  id: z.number().int().positive(),
  ts: z.number().int().nonnegative(),
  level: BrowserConsoleLevelSchema,
  text: z.string(),
  sourceUrl: z.string().optional(),
  lineNumber: z.number().int().nonnegative().optional(),
});
export type BrowserConsoleEntry = z.infer<typeof BrowserConsoleEntrySchema>;

export const BrowserNetworkEntrySchema = z.object({
  id: z.number().int().positive(),
  requestId: z.string().min(1),
  ts: z.number().int().nonnegative(),
  method: z.string(),
  url: z.string(),
  resourceType: z.string(),
  status: z.number().int().nullable(),
  statusText: z.string().optional(),
  failed: z.boolean(),
  errorText: z.string().optional(),
  durationMs: z.number().int().nonnegative().nullable(),
  encodedBytes: z.number().int().nonnegative().nullable(),
});
export type BrowserNetworkEntry = z.infer<typeof BrowserNetworkEntrySchema>;

export const BrowserActivityStatusSchema = z.object({
  workspaceId: z.string().min(1),
  running: z.boolean(),
  activeOps: z.number().int().nonnegative(),
  lastAction: z.string().optional(),
  pulseSeq: z.number().int().nonnegative(),
});
export type BrowserActivityStatus = z.infer<typeof BrowserActivityStatusSchema>;

export const BrowserInspectSectionSchema = z.enum(['state', 'snapshot', 'console', 'network']);
export type BrowserInspectSection = z.infer<typeof BrowserInspectSectionSchema>;

export const BrowserWaitUntilSchema = z.enum(['commit', 'domcontentloaded', 'load']);
export type BrowserWaitUntil = z.infer<typeof BrowserWaitUntilSchema>;

export const BrowserMouseButtonSchema = z.enum(['left', 'right', 'middle']);
export type BrowserMouseButton = z.infer<typeof BrowserMouseButtonSchema>;

export const BrowserActionStepSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('goto'),
    url: z.string().trim().min(1),
    waitUntil: BrowserWaitUntilSchema.default('domcontentloaded'),
    timeoutMs: z.number().int().min(500).max(30_000).default(15_000),
  }),
  z.object({
    action: z.literal('reload'),
    waitUntil: BrowserWaitUntilSchema.default('domcontentloaded'),
    timeoutMs: z.number().int().min(500).max(30_000).default(15_000),
  }),
  z.object({
    action: z.literal('back'),
    waitUntil: BrowserWaitUntilSchema.default('domcontentloaded'),
    timeoutMs: z.number().int().min(500).max(30_000).default(15_000),
  }),
  z.object({
    action: z.literal('forward'),
    waitUntil: BrowserWaitUntilSchema.default('domcontentloaded'),
    timeoutMs: z.number().int().min(500).max(30_000).default(15_000),
  }),
  z.object({
    action: z.literal('click'),
    ref: z.string().trim().min(1).optional(),
    selector: z.string().trim().min(1).optional(),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    button: BrowserMouseButtonSchema.default('left'),
    clickCount: z.number().int().min(1).max(3).default(1),
  }),
  z.object({
    action: z.literal('fill'),
    ref: z.string().trim().min(1).optional(),
    selector: z.string().trim().min(1).optional(),
    value: z.string(),
    mode: z.enum(['fill', 'type', 'select']).default('fill'),
    clearFirst: z.boolean().default(true),
    submit: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('press'),
    key: z.string().trim().min(1),
    ref: z.string().trim().min(1).optional(),
    selector: z.string().trim().min(1).optional(),
  }),
  z.object({
    action: z.literal('scroll'),
    deltaX: z.number().finite().default(0),
    deltaY: z.number().finite().default(480),
    ref: z.string().trim().min(1).optional(),
    selector: z.string().trim().min(1).optional(),
  }),
  z.object({
    action: z.literal('wait'),
    text: z.string().min(1).optional(),
    textGone: z.string().min(1).optional(),
    selector: z.string().min(1).optional(),
    ms: z.number().int().min(50).max(15_000).optional(),
    timeoutMs: z.number().int().min(200).max(20_000).default(8_000),
  }),
]);
export type BrowserActionStep = z.infer<typeof BrowserActionStepSchema>;
