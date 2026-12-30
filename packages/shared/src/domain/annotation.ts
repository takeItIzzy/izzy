import { z } from 'zod';

export const AnnotationStatusSchema = z.enum(['pending', 'queued', 'submitted']);
export type AnnotationStatus = z.infer<typeof AnnotationStatusSchema>;

export const TextQuoteAnchorSchema = z
  .object({
    turnId: z.string().trim().min(1),
    itemId: z.string().trim().min(1),
    quote: z.string().min(1).max(4000),
    prefix: z.string().max(64).default(''),
    suffix: z.string().max(64).default(''),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
  })
  .refine((v) => v.quote.trim().length > 0, {
    message: 'quote cannot be blank',
  })
  .refine((v) => v.endOffset > v.startOffset, {
    message: 'endOffset must be greater than startOffset',
  });
export type TextQuoteAnchor = z.infer<typeof TextQuoteAnchorSchema>;

export const AnnotationSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  anchor: TextQuoteAnchorSchema,
  comment: z.string().max(4000),
  status: AnnotationStatusSchema,
  queuedMessageId: z.string().optional(),
  submittedTurnId: z.string().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type Annotation = z.infer<typeof AnnotationSchema>;

/** Self-contained annotation snapshot persisted alongside a Turn or Queue item. */
export const TurnAnnotationRefSchema = z.object({
  annotationId: z.string().trim().min(1),
  turnId: z.string().trim().min(1),
  itemId: z.string().trim().min(1),
  quote: z.string().min(1).max(4000),
  comment: z.string().max(4000),
});
export type TurnAnnotationRef = z.infer<typeof TurnAnnotationRefSchema>;

/** Structured excerpt quoted into a side-chat turn. */
export const QuoteReferenceSchema = z.object({
  id: z.string().trim().min(1),
  sourceSessionId: z.string().trim().min(1),
  turnId: z.string().trim().min(1),
  turnSeq: z.number().int().positive(),
  itemId: z.string().trim().min(1),
  quote: z.string().min(1).max(4000),
  annotationId: z.string().trim().min(1).optional(),
  annotationComment: z.string().max(4000).optional(),
});
export type QuoteReference = z.infer<typeof QuoteReferenceSchema>;
