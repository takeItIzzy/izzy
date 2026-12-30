import { z } from 'zod';

export const ProviderIdSchema = z.enum(['codex', 'antigravity']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/**
 * Open non-empty thinking/reasoning effort identifier so newly released CLI tiers
 * (such as Codex `xhigh`/`ultra` or Antigravity `xhigh`) work without schema breaks.
 */
export const ThinkingLevelSchema = z.string().trim().min(1);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const ThinkingOptionSchema = z.object({
  id: ThinkingLevelSchema,
  label: z.string().trim().min(1),
});
export type ThinkingOption = z.infer<typeof ThinkingOptionSchema>;

export const ProviderCapabilitiesSchema = z.object({
  nativeFork: z.boolean(),
  nativeSteer: z.boolean().optional(),
  nativeSystemPromptAppend: z.boolean(),
  mcpInjection: z.boolean(),
  nativeImageInput: z.boolean(),
});
export type ProviderCapabilities = z.infer<typeof ProviderCapabilitiesSchema>;

export const ModelDescriptorSchema = z.object({
  id: z.string().trim().min(1),
  provider: ProviderIdSchema,
  label: z.string().trim().min(1),
  familyLabel: z.string().trim().min(1),
  thinkingOptions: z.array(ThinkingOptionSchema),
  defaultThinking: ThinkingLevelSchema,
  supportsVision: z.boolean(),
  note: z.string().optional(),
});
export type ModelDescriptor = z.infer<typeof ModelDescriptorSchema>;

export const ProviderHealthSchema = z.object({
  provider: ProviderIdSchema,
  available: z.boolean(),
  cliVersion: z.string().optional(),
  authenticated: z.boolean(),
  errorMessage: z.string().optional(),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;
