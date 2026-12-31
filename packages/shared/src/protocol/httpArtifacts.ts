import { z } from 'zod';
import { ArtifactKindSchema } from '../domain/artifact';

export const ResolveLocalPathRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('artifact'),
    artifactId: z.string().trim().min(1),
    versionId: z.string().trim().min(1).optional(),
  }),
  z.object({
    kind: z.literal('target'),
    rawTarget: z.string().trim().min(1).max(2048),
  }),
]);
export type ResolveLocalPathRequest = z.infer<typeof ResolveLocalPathRequestSchema>;

export const LocalFilePreviewDescriptorSchema = z.object({
  kind: ArtifactKindSchema,
  title: z.string().min(1),
  filePath: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  rawUrl: z.string().min(1),
  contentUrl: z.string().min(1).optional(),
  previewUrl: z.string().min(1).optional(),
});
export type LocalFilePreviewDescriptor = z.infer<typeof LocalFilePreviewDescriptorSchema>;

export const LocalPreviewContentResponseSchema = z.object({
  content: z.string(),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type LocalPreviewContentResponse = z.infer<typeof LocalPreviewContentResponseSchema>;

export const ResolveLocalPathResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('source'),
    filePath: z.string().min(1),
    entryType: z.enum(['file', 'directory']),
    preview: LocalFilePreviewDescriptorSchema.optional(),
  }),
  z.object({
    status: z.literal('snapshot_fallback'),
    filePath: z.string().min(1),
    originalPath: z.string().optional(),
  }),
  z.object({
    status: z.literal('missing'),
    originalPath: z.string().optional(),
  }),
  z.object({
    status: z.literal('blocked'),
    originalPath: z.string().optional(),
  }),
]);
export type ResolveLocalPathResponse = z.infer<typeof ResolveLocalPathResponseSchema>;

export const MediaCapabilitiesSchema = z.object({
  imageWebp: z.boolean(),
  videoPoster: z.boolean(),
  videoPreview: z.boolean(),
});
export type MediaCapabilities = z.infer<typeof MediaCapabilitiesSchema>;

export const ArtifactMediaPreviewStatusSchema = z.enum([
  'ready',
  'available',
  'processing',
  'passthrough',
  'unavailable',
]);
export type ArtifactMediaPreviewStatus = z.infer<typeof ArtifactMediaPreviewStatusSchema>;

export const ArtifactMediaMetaResponseSchema = z.object({
  durationSec: z.number().finite().nonnegative().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  sizeBytes: z.number().int().nonnegative(),
  previewStatus: ArtifactMediaPreviewStatusSchema,
  previewSizeBytes: z.number().int().nonnegative().nullable(),
});
export type ArtifactMediaMetaResponse = z.infer<typeof ArtifactMediaMetaResponseSchema>;
