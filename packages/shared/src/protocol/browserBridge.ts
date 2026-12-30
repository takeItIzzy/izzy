import { z } from 'zod';
import {
  BROWSER_DEFAULT_SNAPSHOT_MAX_NODES,
  BrowserActionStepSchema,
  BrowserConsoleEntrySchema,
  BrowserConsoleLevelSchema,
  BrowserInspectSectionSchema,
  BrowserNetworkEntrySchema,
  BrowserPageStateSchema,
  BrowserSnapshotResultSchema,
} from '../domain/browser';

export const DesktopBrowserErrorCodeSchema = z.enum([
  'NOT_MOUNTED',
  'INVALID_TARGET',
  'TIMEOUT',
  'CDP_ERROR',
  'VALIDATION_ERROR',
  'UNAVAILABLE',
]);
export type DesktopBrowserErrorCode = z.infer<typeof DesktopBrowserErrorCodeSchema>;

export const DesktopBrowserRpcRequestSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('check_mounted'),
    workspaceId: z.string().min(1),
    waitMs: z.number().int().min(0).max(15_000).optional(),
  }),
  z.object({
    op: z.literal('inspect'),
    workspaceId: z.string().min(1),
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
  }),
  z.object({
    op: z.literal('screenshot'),
    workspaceId: z.string().min(1),
    format: z.enum(['png', 'jpeg']).default('png'),
    quality: z.number().int().min(40).max(95).default(85),
    maxWidth: z.number().int().min(320).max(2560).default(1440),
    ref: z.string().trim().min(1).optional(),
    selector: z.string().trim().min(1).optional(),
  }),
  z.object({
    op: z.literal('act'),
    workspaceId: z.string().min(1),
    steps: z.array(BrowserActionStepSchema).min(1).max(20),
    returnSnapshot: z.boolean().default(false),
    interactiveOnly: z.boolean().default(false),
    maxNodes: z.number().int().min(20).max(1000).default(BROWSER_DEFAULT_SNAPSHOT_MAX_NODES),
  }),
  z.object({
    op: z.literal('evaluate'),
    workspaceId: z.string().min(1),
    expression: z.string().min(1).max(20_000),
    awaitPromise: z.boolean().default(true),
  }),
  z.object({
    op: z.literal('clear_partition'),
    workspaceId: z.string().min(1),
  }),
]);
export type DesktopBrowserRpcRequest = z.infer<typeof DesktopBrowserRpcRequestSchema>;

export const DesktopBrowserCheckMountedDataSchema = z.object({
  mounted: z.boolean(),
  webContentsId: z.number().int().positive().optional(),
  url: z.string().optional(),
});
export type DesktopBrowserCheckMountedData = z.infer<typeof DesktopBrowserCheckMountedDataSchema>;

export const DesktopBrowserInspectDataSchema = z.object({
  state: BrowserPageStateSchema.optional(),
  snapshot: BrowserSnapshotResultSchema.optional(),
  console: z
    .object({
      entries: z.array(BrowserConsoleEntrySchema),
      totalBuffered: z.number().int().nonnegative(),
    })
    .optional(),
  network: z
    .object({
      entries: z.array(BrowserNetworkEntrySchema),
      totalBuffered: z.number().int().nonnegative(),
    })
    .optional(),
});
export type DesktopBrowserInspectData = z.infer<typeof DesktopBrowserInspectDataSchema>;

export const DesktopBrowserScreenshotDataSchema = z.object({
  mimeType: z.enum(['image/png', 'image/jpeg']),
  dataBase64: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  url: z.string(),
  title: z.string(),
});
export type DesktopBrowserScreenshotData = z.infer<typeof DesktopBrowserScreenshotDataSchema>;

export const DesktopBrowserActDataSchema = z.object({
  ok: z.boolean(),
  completedSteps: z.number().int().nonnegative(),
  failedStepIndex: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
  state: BrowserPageStateSchema,
  snapshot: BrowserSnapshotResultSchema.optional(),
});
export type DesktopBrowserActData = z.infer<typeof DesktopBrowserActDataSchema>;

export const DesktopBrowserEvalDataSchema = z.object({
  ok: z.boolean(),
  value: z.unknown().optional(),
  truncated: z.boolean().default(false),
  error: z.string().optional(),
});
export type DesktopBrowserEvalData = z.infer<typeof DesktopBrowserEvalDataSchema>;

export const DesktopBrowserClearPartitionDataSchema = z.object({
  cleared: z.boolean(),
});
export type DesktopBrowserClearPartitionData = z.infer<typeof DesktopBrowserClearPartitionDataSchema>;

export const DesktopBrowserRpcResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({
    ok: z.literal(false),
    code: DesktopBrowserErrorCodeSchema,
    message: z.string(),
  }),
]);
export type DesktopBrowserRpcResponse = z.infer<typeof DesktopBrowserRpcResponseSchema>;

export const DesktopPresenceSnapshotSchema = z.object({
  windowFocused: z.boolean(),
  screenLocked: z.boolean(),
  systemIdleSec: z.number().nonnegative(),
});
export type DesktopPresenceSnapshot = z.infer<typeof DesktopPresenceSnapshotSchema>;

export const DesktopNotifyRequestSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().max(1000),
  url: z.string().startsWith('/').max(500),
  tag: z.string().min(1).max(128).optional(),
});
export type DesktopNotifyRequest = z.infer<typeof DesktopNotifyRequestSchema>;

export const DesktopNotifyDataSchema = z.object({
  shown: z.boolean(),
});
export type DesktopNotifyData = z.infer<typeof DesktopNotifyDataSchema>;

export const HtmlThumbnailThemeSchema = z.enum(['light', 'dark']);
export type HtmlThumbnailTheme = z.infer<typeof HtmlThumbnailThemeSchema>;

export const DesktopHtmlThumbnailRequestSchema = z.object({
  filePath: z.string().min(1),
  bundleRoot: z.string().min(1).optional(),
  bundleEntryRel: z.string().min(1).optional(),
  theme: HtmlThumbnailThemeSchema.default('light'),
  width: z.number().int().min(320).max(2560).default(1280),
  height: z.number().int().min(240).max(3200).default(1600),
  quality: z.number().int().min(40).max(95).default(86),
});
export type DesktopHtmlThumbnailRequest = z.infer<typeof DesktopHtmlThumbnailRequestSchema>;

export const DesktopHtmlThumbnailDataSchema = z.object({
  mimeType: z.literal('image/jpeg'),
  dataBase64: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type DesktopHtmlThumbnailData = z.infer<typeof DesktopHtmlThumbnailDataSchema>;
