import { z } from 'zod';
import {
  ButlerConfirmationSchema,
  ButlerEntrySchema,
  ButlerMemorySchema,
  ButlerModelConfigSchema,
  ButlerStateSnapshotSchema,
} from '../domain/butler';

export const GetButlerStateQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export type GetButlerStateQuery = z.infer<typeof GetButlerStateQuerySchema>;

export const ButlerStateResponseSchema = z.object({
  state: ButlerStateSnapshotSchema,
  entries: z.array(ButlerEntrySchema),
  hasMore: z.boolean(),
  memories: z.array(ButlerMemorySchema),
});
export type ButlerStateResponse = z.infer<typeof ButlerStateResponseSchema>;

export const ListButlerEntriesQuerySchema = z.object({
  beforeSeq: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
});
export type ListButlerEntriesQuery = z.infer<typeof ListButlerEntriesQuerySchema>;

export const ListButlerEntriesResponseSchema = z.object({
  entries: z.array(ButlerEntrySchema),
  hasMore: z.boolean(),
});
export type ListButlerEntriesResponse = z.infer<typeof ListButlerEntriesResponseSchema>;

export const ButlerMessageDeliverySchema = z.enum(['started', 'steered', 'queued']);
export type ButlerMessageDelivery = z.infer<typeof ButlerMessageDeliverySchema>;

export const SendButlerMessageRequestSchema = z.object({
  text: z.string().trim().min(1).max(8000),
});
export type SendButlerMessageRequest = z.infer<typeof SendButlerMessageRequestSchema>;

export const SendButlerMessageResponseSchema = z.object({
  userEntry: ButlerEntrySchema,
  assistantEntry: ButlerEntrySchema.optional(),
  delivery: ButlerMessageDeliverySchema.optional(),
});
export type SendButlerMessageResponse = z.infer<typeof SendButlerMessageResponseSchema>;

export const InterruptButlerResponseSchema = z.object({
  ok: z.literal(true),
});
export type InterruptButlerResponse = z.infer<typeof InterruptButlerResponseSchema>;

export const PatchButlerModelRequestSchema = ButlerModelConfigSchema;
export type PatchButlerModelRequest = z.infer<typeof PatchButlerModelRequestSchema>;

export const PatchButlerModelResponseSchema = z.object({
  config: ButlerModelConfigSchema,
});
export type PatchButlerModelResponse = z.infer<typeof PatchButlerModelResponseSchema>;

export const PatchButlerDispatchModelRequestSchema = z.object({
  dispatchModel: ButlerModelConfigSchema.nullable(),
});
export type PatchButlerDispatchModelRequest = z.infer<
  typeof PatchButlerDispatchModelRequestSchema
>;

export const PatchButlerDispatchModelResponseSchema = z.object({
  dispatchModel: ButlerModelConfigSchema.nullable(),
});
export type PatchButlerDispatchModelResponse = z.infer<
  typeof PatchButlerDispatchModelResponseSchema
>;

export const ResolveButlerConfirmationRequestSchema = z.object({
  decision: z.enum(['confirmed', 'dismissed']),
});
export type ResolveButlerConfirmationRequest = z.infer<
  typeof ResolveButlerConfirmationRequestSchema
>;

export const ResolveButlerConfirmationResponseSchema = z.object({
  confirmation: ButlerConfirmationSchema,
  followUpEntry: ButlerEntrySchema.optional(),
});
export type ResolveButlerConfirmationResponse = z.infer<
  typeof ResolveButlerConfirmationResponseSchema
>;

export const ListButlerMemoriesResponseSchema = z.object({
  memories: z.array(ButlerMemorySchema),
});
export type ListButlerMemoriesResponse = z.infer<typeof ListButlerMemoriesResponseSchema>;

export const CreateButlerMemoryRequestSchema = z.object({
  content: z.string().trim().min(1).max(500),
});
export type CreateButlerMemoryRequest = z.infer<typeof CreateButlerMemoryRequestSchema>;

export const PatchButlerMemoryRequestSchema = z.object({
  content: z.string().trim().min(1).max(500),
});
export type PatchButlerMemoryRequest = z.infer<typeof PatchButlerMemoryRequestSchema>;

export const ButlerMemoryResponseSchema = z.object({
  memory: ButlerMemorySchema,
});
export type ButlerMemoryResponse = z.infer<typeof ButlerMemoryResponseSchema>;
