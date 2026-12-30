import { z } from 'zod';

export const PairedDeviceSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1).max(80),
  userAgent: z.string().max(300),
  createdAt: z.number().int().nonnegative(),
  lastSeenAt: z.number().int().nonnegative(),
  pushEnabled: z.boolean(),
});
export type PairedDevice = z.infer<typeof PairedDeviceSchema>;

export const PairingOriginSourceSchema = z.enum(['tailscale', 'lan', 'manual', 'none']);
export type PairingOriginSource = z.infer<typeof PairingOriginSourceSchema>;

export const TailscaleServeStatusSchema = z.enum(['serving', 'installed', 'unavailable']);
export type TailscaleServeStatus = z.infer<typeof TailscaleServeStatusSchema>;

export const PairingSessionInfoSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  expiresAt: z.number().int().nonnegative(),
  ttlMs: z.number().int().positive(),
  detectedOrigin: z.string().url().nullable(),
  originSource: PairingOriginSourceSchema,
  lanOrigin: z.string().url().nullable().optional(),
  tailscaleOrigin: z.string().url().nullable().optional(),
  savedRemoteOrigin: z.string().url().nullable().optional(),
  tailscaleStatus: TailscaleServeStatusSchema.optional(),
});
export type PairingSessionInfo = z.infer<typeof PairingSessionInfoSchema>;

export const DirectoryBrowseEntrySchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  isGitRepo: z.boolean(),
  hasChildren: z.boolean(),
  alreadyAdded: z.boolean(),
});
export type DirectoryBrowseEntry = z.infer<typeof DirectoryBrowseEntrySchema>;

export const DirectoryBreadcrumbSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
});
export type DirectoryBreadcrumb = z.infer<typeof DirectoryBreadcrumbSchema>;

export const WebPushSubscriptionKeysSchema = z.object({
  p256dh: z.string().min(16).max(512),
  auth: z.string().min(8).max(256),
});

export const WebPushSubscriptionInputSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: WebPushSubscriptionKeysSchema,
});
export type WebPushSubscriptionInput = z.infer<typeof WebPushSubscriptionInputSchema>;

export const AuthPrincipalKindSchema = z.enum(['daemon_bearer', 'paired_device']);
export type AuthPrincipalKind = z.infer<typeof AuthPrincipalKindSchema>;
