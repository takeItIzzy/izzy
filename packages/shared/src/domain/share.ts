import { z } from 'zod';
import { WebElementAnchorSchema } from './webAnnotation';

export const ShareTargetKindSchema = z.enum(['artifact_html', 'local_server']);
export type ShareTargetKind = z.infer<typeof ShareTargetKindSchema>;

export const ShareStatusSchema = z.enum(['active', 'paused', 'revoked', 'expired']);
export type ShareStatus = z.infer<typeof ShareStatusSchema>;

export const ArtifactShareVersionModeSchema = z.enum(['follow_latest', 'pinned']);
export type ArtifactShareVersionMode = z.infer<typeof ArtifactShareVersionModeSchema>;

export const ShareCommentStatusSchema = z.enum(['open', 'discussed', 'resolved']);
export type ShareCommentStatus = z.infer<typeof ShareCommentStatusSchema>;

const SHARE_BASE_DOMAIN_RE =
  /^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,}|localhost))$/;

export function isLoopbackShareBaseDomain(baseDomain: string): boolean {
  const normalized = baseDomain.trim().toLowerCase();
  return normalized === 'localhost' || normalized.endsWith('.localhost');
}

export function resolveRemoteDevHostPrefix(shareHostPrefix: string): string {
  return shareHostPrefix.trim().toLowerCase() === 'd-' ? 'r-' : 'd-';
}

export const ShareDomainConfigSchema = z.object({
  baseDomain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(SHARE_BASE_DOMAIN_RE, 'baseDomain must be a valid hostname without protocol or path'),
  hostPrefix: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{0,16}$/, 'hostPrefix must contain only lowercase letters, digits, or "-"')
    .default('s-'),
});
export type ShareDomainConfig = z.infer<typeof ShareDomainConfigSchema>;

export const ShareTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('artifact_html'),
    artifactId: z.string().trim().min(1),
    versionMode: ArtifactShareVersionModeSchema.default('follow_latest'),
    pinnedVersionId: z.string().trim().min(1).optional(),
  }),
  z.object({
    kind: z.literal('local_server'),
    port: z.number().int().min(1024).max(65535),
    initialPath: z.string().trim().startsWith('/').max(1024).default('/'),
    forwardHmrWs: z.boolean().default(false),
  }),
]);
export type ShareTarget = z.infer<typeof ShareTargetSchema>;

export const ShareMetaSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(160),
  token: z.string().trim().min(8).max(32),
  shareUrl: z.string().url(),
  target: ShareTargetSchema,
  status: ShareStatusSchema,
  allowComments: z.boolean(),
  hasPasscode: z.boolean(),
  passcode: z.string().min(1).max(64).nullable().optional(),
  expiresAt: z.number().int().nonnegative().nullable(),
  openCommentCount: z.number().int().nonnegative(),
  unreadCommentCount: z.number().int().nonnegative(),
  totalCommentCount: z.number().int().nonnegative(),
  lastCommentAt: z.number().int().nonnegative().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ShareMeta = z.infer<typeof ShareMetaSchema>;

export const ShareActionStepKindSchema = z.enum([
  'route',
  'click',
  'change',
  'input',
  'submit',
  'keydown',
]);
export type ShareActionStepKind = z.infer<typeof ShareActionStepKindSchema>;

export const ShareActionStepSchema = z.object({
  kind: ShareActionStepKindSchema,
  label: z.string().trim().min(1).max(160),
  targetTag: z.string().max(32).optional(),
  targetSelector: z.string().max(256).optional(),
  routePath: z.string().max(512).optional(),
  repeatCount: z.number().int().min(1).max(999).default(1),
  ts: z.number().int().nonnegative(),
});
export type ShareActionStep = z.infer<typeof ShareActionStepSchema>;

export const ShareCommentSchema = z.object({
  id: z.string().trim().min(1),
  shareId: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  authorName: z.string().trim().min(1).max(60),
  authorColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  text: z.string().trim().min(1).max(4000),
  status: ShareCommentStatusSchema,
  unread: z.boolean(),
  routePath: z.string().max(1024).default('/'),
  pageTitle: z.string().max(256).default(''),
  artifactVersionId: z.string().trim().min(1).optional(),
  anchor: WebElementAnchorSchema,
  actionTrail: z.array(ShareActionStepSchema).max(50).default([]),
  snapshotUrl: z.string().trim().min(1).optional(),
  snapshotWidth: z.number().int().positive().optional(),
  snapshotHeight: z.number().int().positive().optional(),
  discussedTurnId: z.string().trim().min(1).optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ShareComment = z.infer<typeof ShareCommentSchema>;

export const PublicShareMetaSchema = z.object({
  title: z.string().trim().min(1).max(160),
  targetKind: ShareTargetKindSchema,
  allowComments: z.boolean(),
  artifactVersionId: z.string().trim().min(1).optional(),
});
export type PublicShareMeta = z.infer<typeof PublicShareMetaSchema>;

export const PublicShareCommentSchema = z.object({
  id: z.string().trim().min(1),
  authorName: z.string().trim().min(1).max(60),
  authorColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  text: z.string().trim().min(1).max(4000),
  status: ShareCommentStatusSchema,
  routePath: z.string().max(1024).default('/'),
  pageTitle: z.string().max(256).default(''),
  artifactVersionId: z.string().trim().min(1).optional(),
  anchor: WebElementAnchorSchema,
  snapshotUrl: z.string().trim().min(1).optional(),
  snapshotWidth: z.number().int().positive().optional(),
  snapshotHeight: z.number().int().positive().optional(),
  canDelete: z.boolean().default(false),
  createdAt: z.number().int().nonnegative(),
});
export type PublicShareComment = z.infer<typeof PublicShareCommentSchema>;

export const ShareLintSeveritySchema = z.enum(['error', 'warning']);
export type ShareLintSeverity = z.infer<typeof ShareLintSeveritySchema>;

export const ShareLintCodeSchema = z.enum([
  'SHARE_DOMAIN_UNCONFIGURED',
  'SHARE_HTML_LOCAL_ABS_PATH',
  'SHARE_HTML_HARDCODED_LOCALHOST',
  'SHARE_HTML_MISSING_ASSET',
  'SHARE_HTML_UNCOMPILED_SOURCE',
  'SHARE_HTML_CANVAS_ONLY',
  'SHARE_DEV_UNREACHABLE',
  'SHARE_DEV_DAEMON_PORT_FORBIDDEN',
  'SHARE_DEV_NON_HTML_ROOT',
  'SHARE_DEV_LOCALHOST_REDIRECT',
  'SHARE_DEV_CROSS_PORT_CALL',
  'SHARE_DEV_HMR_HARDCODED_HOST',
]);
export type ShareLintCode = z.infer<typeof ShareLintCodeSchema>;

export const ShareLintDiagnosticSchema = z.object({
  code: ShareLintCodeSchema,
  severity: ShareLintSeveritySchema,
  message: z.string().min(1).max(400),
  file: z.string().max(512).optional(),
  line: z.number().int().positive().optional(),
  evidence: z.string().max(300).optional(),
  fixHint: z.string().min(1).max(500),
});
export type ShareLintDiagnostic = z.infer<typeof ShareLintDiagnosticSchema>;

export const SharePreflightReportSchema = z.object({
  ok: z.boolean(),
  targetKind: ShareTargetKindSchema,
  errors: z.array(ShareLintDiagnosticSchema),
  warnings: z.array(ShareLintDiagnosticSchema),
  checkedAt: z.number().int().nonnegative(),
});
export type SharePreflightReport = z.infer<typeof SharePreflightReportSchema>;
