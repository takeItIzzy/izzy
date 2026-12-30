import { z } from 'zod';
import {
  AuthPrincipalKindSchema,
  DirectoryBreadcrumbSchema,
  DirectoryBrowseEntrySchema,
  PairedDeviceSchema,
  PairingSessionInfoSchema,
  TailscaleServeStatusSchema,
  WebPushSubscriptionInputSchema,
} from '../domain/mobile';

export const CreatePairingSessionRequestSchema = z.object({
  customOrigin: z.string().url().optional(),
});
export type CreatePairingSessionRequest = z.infer<typeof CreatePairingSessionRequestSchema>;

export const CreatePairingSessionResponseSchema = z.object({
  pairing: PairingSessionInfoSchema,
});
export type CreatePairingSessionResponse = z.infer<typeof CreatePairingSessionResponseSchema>;

export const ExchangePairingCodeRequestSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
  label: z.string().trim().min(1).max(80).optional(),
});
export type ExchangePairingCodeRequest = z.infer<typeof ExchangePairingCodeRequestSchema>;

export const ExchangePairingCodeResponseSchema = z.object({
  device: PairedDeviceSchema,
});
export type ExchangePairingCodeResponse = z.infer<typeof ExchangePairingCodeResponseSchema>;

export const AuthMeResponseSchema = z.object({
  principalKind: AuthPrincipalKindSchema,
  device: PairedDeviceSchema.nullable(),
  pushSupported: z.boolean(),
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const ListPairedDevicesResponseSchema = z.object({
  devices: z.array(PairedDeviceSchema),
});
export type ListPairedDevicesResponse = z.infer<typeof ListPairedDevicesResponseSchema>;

export const BrowseDirectoriesQuerySchema = z.object({
  path: z.string().optional(),
  q: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});
export type BrowseDirectoriesQuery = z.infer<typeof BrowseDirectoriesQuerySchema>;

export const BrowseDirectoriesResponseSchema = z.object({
  rootPath: z.string().min(1),
  currentPath: z.string().min(1),
  parentPath: z.string().nullable(),
  breadcrumbs: z.array(DirectoryBreadcrumbSchema),
  entries: z.array(DirectoryBrowseEntrySchema),
  truncated: z.boolean(),
});
export type BrowseDirectoriesResponse = z.infer<typeof BrowseDirectoriesResponseSchema>;

export const PushPublicKeyResponseSchema = z.object({
  publicKey: z.string().min(1),
});
export type PushPublicKeyResponse = z.infer<typeof PushPublicKeyResponseSchema>;

export const RegisterPushSubscriptionRequestSchema = WebPushSubscriptionInputSchema;
export type RegisterPushSubscriptionRequest = z.infer<typeof RegisterPushSubscriptionRequestSchema>;

export const DeletePushSubscriptionRequestSchema = z.object({
  endpoint: z.string().url().max(2048),
});
export type DeletePushSubscriptionRequest = z.infer<typeof DeletePushSubscriptionRequestSchema>;

export const SaveRemoteOriginRequestSchema = z.object({
  origin: z.string().url().nullable(),
});
export type SaveRemoteOriginRequest = z.infer<typeof SaveRemoteOriginRequestSchema>;

export const ConfigureTailscaleServeResponseSchema = z.object({
  origin: z.string().url(),
  tailscaleStatus: TailscaleServeStatusSchema,
});
export type ConfigureTailscaleServeResponse = z.infer<typeof ConfigureTailscaleServeResponseSchema>;

export const ResolveRemotePreviewRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});
export type ResolveRemotePreviewRequest = z.infer<typeof ResolveRemotePreviewRequestSchema>;

export const ResolveRemotePreviewResponseSchema = z.object({
  proxyUrl: z.string().url(),
  proxyOrigin: z.string().url(),
  canonicalUrl: z.string().url(),
  port: z.number().int().min(1024).max(65535),
  expiresAt: z.number().int().nonnegative(),
});
export type ResolveRemotePreviewResponse = z.infer<typeof ResolveRemotePreviewResponseSchema>;
