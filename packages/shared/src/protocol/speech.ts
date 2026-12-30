import { z } from 'zod';

export const SpeechCapabilitiesSchema = z.object({
  available: z.boolean(),
  model: z.string().optional(),
});
export type SpeechCapabilities = z.infer<typeof SpeechCapabilitiesSchema>;

export const SpeechClientControlMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    language: z.string().trim().min(1).optional(),
    hotwords: z.array(z.string().trim().min(1)).max(64).optional(),
  }),
  z.object({
    type: z.literal('finish'),
  }),
  z.object({
    type: z.literal('cancel'),
  }),
]);
export type SpeechClientControlMessage = z.infer<typeof SpeechClientControlMessageSchema>;

export const SpeechServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    model: z.string().optional(),
    sampleRate: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('status'),
    state: z.enum(['loading_model', 'listening', 'finalizing']),
  }),
  z.object({
    type: z.literal('partial'),
    committed: z.string(),
    partial: z.string(),
    text: z.string(),
  }),
  z.object({
    type: z.literal('final'),
    committed: z.string(),
    partial: z.string(),
    text: z.string(),
    durationSec: z.number().nonnegative(),
  }),
  z.object({
    type: z.literal('canceled'),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
]);
export type SpeechServerEvent = z.infer<typeof SpeechServerEventSchema>;
