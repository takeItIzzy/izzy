import { z } from 'zod';
import {
  ArtifactShareVersionModeSchema,
  ShareActionStepSchema,
  ShareCommentSchema,
  ShareCommentStatusSchema,
  ShareDomainConfigSchema,
  ShareMetaSchema,
  SharePreflightReportSchema,
  ShareTargetSchema,
} from '../domain/share';
import { WebElementAnchorSchema } from '../domain/webAnnotation';

export const ShareDomainConfigResponseSchema = z.object({
  config: ShareDomainConfigSchema.nullable(),
});
export type ShareDomainConfigResponse = z.infer<typeof ShareDomainConfigResponseSchema>;

export const PutShareDomainConfigRequestSchema = z.object({
  config: ShareDomainConfigSchema.nullable(),
});
export type PutShareDomainConfigRequest = z.infer<typeof PutShareDomainConfigRequestSchema>;

export const VerifyShareDomainRequestSchema = z.object({
  config: ShareDomainConfigSchema,
});
export type VerifyShareDomainRequest = z.infer<typeof VerifyShareDomainRequestSchema>;

export const ShareDomainProbeReasonSchema = z.enum([
  'dns_not_found',
  'tls_error',
  'wrong_target',
  'timeout',
  'network_error',
]);
export type ShareDomainProbeReason = z.infer<typeof ShareDomainProbeReasonSchema>;

export const VerifyShareDomainResponseSchema = z.object({
  ok: z.boolean(),
  probeHost: z.string().min(1),
  latencyMs: z.number().int().nonnegative(),
  reason: ShareDomainProbeReasonSchema.optional(),
  httpStatus: z.number().int().positive().optional(),
  detail: z.string().max(300).optional(),
});
export type VerifyShareDomainResponse = z.infer<typeof VerifyShareDomainResponseSchema>;

export const PreflightShareRequestSchema = z.object({
  target: ShareTargetSchema,
  runRuntimeProbe: z.boolean().optional(),
});
export type PreflightShareRequest = z.infer<typeof PreflightShareRequestSchema>;

export const PreflightShareResponseSchema = z.object({
  report: SharePreflightReportSchema,
});
export type PreflightShareResponse = z.infer<typeof PreflightShareResponseSchema>;

export const ListSharesResponseSchema = z.object({
  shares: z.array(ShareMetaSchema),
});
export type ListSharesResponse = z.infer<typeof ListSharesResponseSchema>;

export const CreateShareRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  target: ShareTargetSchema,
  allowComments: z.boolean().default(true),
  passcode: z.string().trim().min(1).max(64).optional(),
  expiresInMs: z.number().int().positive().max(365 * 24 * 60 * 60 * 1000).nullable().optional(),
  ignoreWarnings: z.boolean().optional(),
});
export type CreateShareRequest = z.infer<typeof CreateShareRequestSchema>;

export const CreateShareResponseSchema = z.object({
  share: ShareMetaSchema,
  preflight: SharePreflightReportSchema,
});
export type CreateShareResponse = z.infer<typeof CreateShareResponseSchema>;

export const PatchShareRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  status: z.enum(['active', 'paused', 'revoked']).optional(),
  allowComments: z.boolean().optional(),
  passcode: z.string().trim().min(1).max(64).nullable().optional(),
  expiresAt: z.number().int().nonnegative().nullable().optional(),
  versionMode: ArtifactShareVersionModeSchema.optional(),
  pinnedVersionId: z.string().trim().min(1).optional(),
  forwardHmrWs: z.boolean().optional(),
});
export type PatchShareRequest = z.infer<typeof PatchShareRequestSchema>;

export const PatchShareResponseSchema = z.object({
  share: ShareMetaSchema,
});
export type PatchShareResponse = z.infer<typeof PatchShareResponseSchema>;

export const ListShareCommentsQuerySchema = z.object({
  status: z.enum(['all', 'open', 'discussed', 'resolved']).default('all'),
});
export type ListShareCommentsQuery = z.infer<typeof ListShareCommentsQuerySchema>;

export const ListShareCommentsResponseSchema = z.object({
  comments: z.array(ShareCommentSchema),
});
export type ListShareCommentsResponse = z.infer<typeof ListShareCommentsResponseSchema>;

export const MarkShareCommentsReadRequestSchema = z.object({
  commentIds: z.array(z.string().trim().min(1)).max(500).optional(),
});
export type MarkShareCommentsReadRequest = z.infer<typeof MarkShareCommentsReadRequestSchema>;

export const MarkShareCommentsReadResponseSchema = z.object({
  updatedCount: z.number().int().nonnegative(),
  share: ShareMetaSchema,
});
export type MarkShareCommentsReadResponse = z.infer<typeof MarkShareCommentsReadResponseSchema>;

export const PatchShareCommentRequestSchema = z.object({
  status: ShareCommentStatusSchema,
});
export type PatchShareCommentRequest = z.infer<typeof PatchShareCommentRequestSchema>;

export const PatchShareCommentResponseSchema = z.object({
  comment: ShareCommentSchema,
  share: ShareMetaSchema,
});
export type PatchShareCommentResponse = z.infer<typeof PatchShareCommentResponseSchema>;

export const UnlockShareRequestSchema = z.object({
  passcode: z.string().min(1).max(64),
  next: z.string().max(1024).optional(),
});
export type UnlockShareRequest = z.infer<typeof UnlockShareRequestSchema>;

export const CreatePublicShareCommentPayloadSchema = z.object({
  authorName: z.string().trim().min(1).max(60),
  authorColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  text: z.string().trim().min(1).max(4000),
  routePath: z.string().max(1024).default('/'),
  pageTitle: z.string().max(256).default(''),
  artifactVersionId: z.string().trim().min(1).optional(),
  anchor: WebElementAnchorSchema,
  actionTrail: z.array(ShareActionStepSchema).max(50).default([]),
  snapshotWidth: z.number().int().positive().max(4096).optional(),
  snapshotHeight: z.number().int().positive().max(4096).optional(),
});
export type CreatePublicShareCommentPayload = z.infer<typeof CreatePublicShareCommentPayloadSchema>;
