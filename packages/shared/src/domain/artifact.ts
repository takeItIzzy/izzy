import { z } from 'zod';

export const ArtifactKindSchema = z.enum(['markdown', 'html', 'image', 'video']);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const ArtifactVersionMetaSchema = z.object({
  id: z.string().trim().min(1),
  artifactId: z.string().trim().min(1),
  versionNum: z.number().int().positive(),
  mimeType: z.string().trim().min(1),
  sizeBytes: z.number().int().nonnegative(),
  rawUrl: z.string().trim().min(1),
  contentUrl: z.string().trim().min(1).optional(),
  previewUrl: z.string().trim().min(1).optional(),
  createdAt: z.number().int().nonnegative(),
});
export type ArtifactVersionMeta = z.infer<typeof ArtifactVersionMetaSchema>;

export const TurnArtifactBindingSchema = z.object({
  turnId: z.string().trim().min(1),
  artifactId: z.string().trim().min(1),
  version: ArtifactVersionMetaSchema,
});
export type TurnArtifactBinding = z.infer<typeof TurnArtifactBindingSchema>;

export const ArtifactCanvasLayoutSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(120).max(1600),
  height: z.number().finite().min(100).max(1600),
  zIndex: z.number().int().nonnegative(),
});
export type ArtifactCanvasLayout = z.infer<typeof ArtifactCanvasLayoutSchema>;

export const ArtifactMetaSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  turnId: z.string().trim().min(1).optional(),
  kind: ArtifactKindSchema,
  title: z.string().trim().min(1),
  sourcePath: z.string().optional(),
  mimeType: z.string().trim().min(1),
  sizeBytes: z.number().int().nonnegative(),
  rawUrl: z.string().trim().min(1),
  contentUrl: z.string().trim().min(1).optional(),
  previewUrl: z.string().trim().min(1).optional(),
  latestVersionId: z.string().trim().min(1).optional(),
  canvasLayout: ArtifactCanvasLayoutSchema.optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ArtifactMeta = z.infer<typeof ArtifactMetaSchema>;

export const ArtifactContentResponseSchema = z.object({
  id: z.string().trim().min(1),
  versionId: z.string().trim().min(1).optional(),
  kind: ArtifactKindSchema,
  content: z.string(),
  updatedAt: z.number().int().nonnegative(),
});
export type ArtifactContentResponse = z.infer<typeof ArtifactContentResponseSchema>;
