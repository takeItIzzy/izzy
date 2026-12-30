import { z } from 'zod';

/** Minimal action trail entry schema embedded on external review annotations to keep shared domain deps acyclic. */
export const WebAnnotationActionStepSchema = z.object({
  kind: z.enum(['route', 'click', 'change', 'input', 'submit', 'keydown']),
  label: z.string().trim().min(1).max(160),
  targetTag: z.string().max(32).optional(),
  targetSelector: z.string().max(256).optional(),
  routePath: z.string().max(512).optional(),
  repeatCount: z.number().int().min(1).max(999).default(1),
  ts: z.number().int().nonnegative(),
});
export type WebAnnotationActionStep = z.infer<typeof WebAnnotationActionStepSchema>;

/** Identifies the annotated web surface (built-in browser, persisted HTML artifact, or local HTML preview). */
export const WebAnnotationSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('browser'),
    sourceKey: z.string().trim().min(1),
    url: z.string().trim().min(1).max(2048),
    title: z.string().max(256).default(''),
  }),
  z.object({
    kind: z.literal('artifact_html'),
    sourceKey: z.string().trim().min(1),
    artifactId: z.string().trim().min(1),
    versionId: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).max(256),
    sourcePath: z.string().max(1024).optional(),
  }),
  z.object({
    kind: z.literal('ephemeral_html'),
    sourceKey: z.string().trim().min(1),
    title: z.string().trim().min(1).max(256),
    filePath: z.string().trim().min(1).max(1024),
  }),
]);
export type WebAnnotationSource = z.infer<typeof WebAnnotationSourceSchema>;

export const WebElementRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
});
export type WebElementRect = z.infer<typeof WebElementRectSchema>;

/** Stable structural anchor describing an annotated DOM element for re-binding and model code lookup. */
export const WebElementAnchorSchema = z.object({
  elementKey: z.string().trim().min(1),
  selector: z.string().trim().min(1).max(1024),
  tagName: z.string().trim().min(1).max(64),
  role: z.string().max(64).optional(),
  textExcerpt: z.string().max(500).default(''),
  htmlSnippet: z.string().max(1000).default(''),
  rect: WebElementRectSchema,
  viewport: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  /** Normalized click position inside the element bounding box [0, 1] for resize-stable pin placement. */
  pinAnchorRatio: z.object({
    rx: z.number().min(0).max(1),
    ry: z.number().min(0).max(1),
  }),
});
export type WebElementAnchor = z.infer<typeof WebElementAnchorSchema>;

export const WebAnnotationCommentSchema = z.object({
  id: z.string().trim().min(1),
  text: z.string().trim().min(1).max(4000),
  createdAt: z.number().int().nonnegative(),
  authorName: z.string().trim().min(1).max(60).optional(),
  shareCommentId: z.string().trim().min(1).optional(),
});
export type WebAnnotationComment = z.infer<typeof WebAnnotationCommentSchema>;

export const WebAnnotationReviewContextSchema = z.object({
  shareId: z.string().trim().min(1),
  routePath: z.string().max(1024).optional(),
  actionTrail: z.array(WebAnnotationActionStepSchema).max(50).optional(),
});
export type WebAnnotationReviewContext = z.infer<typeof WebAnnotationReviewContextSchema>;

/** Self-contained snapshot of annotations grouped by a single DOM element, persisted on a Turn or Queue item. */
export const WebAnnotationGroupRefSchema = z.object({
  id: z.string().trim().min(1),
  source: WebAnnotationSourceSchema,
  anchor: WebElementAnchorSchema,
  comments: z.array(WebAnnotationCommentSchema).min(1).max(50),
  screenshotAttachmentId: z.string().trim().min(1).optional(),
  reviewContext: WebAnnotationReviewContextSchema.optional(),
});
export type WebAnnotationGroupRef = z.infer<typeof WebAnnotationGroupRefSchema>;
