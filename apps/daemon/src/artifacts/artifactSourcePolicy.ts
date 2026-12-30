import path from 'node:path';
import type { ArtifactKind } from '@izzy/shared';
import {
  buildLocalPathPolicyConfig,
  cleanLocalPathInput,
  isStrictlyInside,
  resolveLocalPath,
  type LocalPathPolicyConfig,
  type LocalPathScope,
} from './localPathPolicy';

export { isStrictlyInside };

export const EXT_METADATA: Readonly<Record<string, { kind: ArtifactKind; mimeType: string }>> = {
  '.md': { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8' },
  '.markdown': { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8' },
  '.html': { kind: 'html', mimeType: 'text/html; charset=utf-8' },
  '.htm': { kind: 'html', mimeType: 'text/html; charset=utf-8' },
  '.png': { kind: 'image', mimeType: 'image/png' },
  '.jpg': { kind: 'image', mimeType: 'image/jpeg' },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg' },
  '.webp': { kind: 'image', mimeType: 'image/webp' },
  '.gif': { kind: 'image', mimeType: 'image/gif' },
  '.svg': { kind: 'image', mimeType: 'image/svg+xml' },
  '.mp4': { kind: 'video', mimeType: 'video/mp4' },
  '.webm': { kind: 'video', mimeType: 'video/webm' },
};

export const DEFAULT_MIME_BY_KIND: Readonly<Record<ArtifactKind, string>> = {
  markdown: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
  image: 'image/png',
  video: 'video/mp4',
};

export const REPO_META_MARKDOWN_RE =
  /^(?:readme|agents|claude|gemini|changelog|history|contributing|code_of_conduct|license|security|skill|todo|notes)\.(?:md|markdown)$/i;

export const ARTIFACT_DIR_SOURCE_PREFIX = '.izzy-artifacts/';

const TEMP_TIER_ALLOWED_KINDS = new Set<ArtifactKind>(['image', 'video', 'html', 'markdown']);

export type ArtifactSourceTier = LocalPathScope;
export type ArtifactRootConfig = LocalPathPolicyConfig;

export interface ResolvedAllowedPath {
  readonly realPath: string;
  readonly canonicalSourcePath: string;
  readonly tier: ArtifactSourceTier;
  readonly rootReal: string;
}

export interface ResolvedArtifactSource {
  readonly realPath: string;
  readonly canonicalSourcePath: string;
  readonly tier: ArtifactSourceTier;
  readonly rootReal: string;
  readonly ext: string;
  readonly kind: ArtifactKind;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

export interface ArtifactResolveOptions {
  readonly allowedKinds?: readonly ArtifactKind[];
  readonly kindOverride?: ArtifactKind;
  readonly skipRepoMetaMarkdown?: boolean;
  readonly allowUserSpace?: boolean;
  readonly minFreshnessMs?: number;
  readonly minWorkspaceDocMtimeMs?: number;
}

export type ArtifactSourceRejectionReason =
  | 'not_found'
  | 'not_a_file'
  | 'unsupported_ext'
  | 'disallowed_path'
  | 'repo_meta_markdown'
  | 'stale_workspace_doc';

export type ArtifactSourceInspection =
  | { readonly ok: true; readonly source: ResolvedArtifactSource }
  | { readonly ok: false; readonly reason: ArtifactSourceRejectionReason };

export const buildDefaultArtifactRoots = buildLocalPathPolicyConfig;
export const cleanLocalSourceInput = cleanLocalPathInput;

export async function resolvePathInAllowedRoots(
  rawPath: string,
  roots: ArtifactRootConfig,
): Promise<
  | { readonly ok: true; readonly resolved: ResolvedAllowedPath }
  | { readonly ok: false; readonly reason: 'not_found' | 'disallowed_path' }
> {
  const res = await resolveLocalPath(rawPath, roots);
  if (!res.ok) {
    return { ok: false, reason: res.reason === 'blocked' ? 'disallowed_path' : 'not_found' };
  }
  return {
    ok: true,
    resolved: {
      realPath: res.resolved.realPath,
      canonicalSourcePath: res.resolved.canonicalSourcePath,
      tier: res.resolved.scope,
      rootReal: res.resolved.containmentRoot,
    },
  };
}

export async function inspectAllowedArtifactSource(
  rawPath: string,
  roots: ArtifactRootConfig,
  options?: ArtifactResolveOptions,
): Promise<ArtifactSourceInspection> {
  const pathResult = await resolveLocalPath(rawPath, roots);
  if (!pathResult.ok) {
    return {
      ok: false,
      reason: pathResult.reason === 'blocked' ? 'disallowed_path' : 'not_found',
    };
  }

  const resolved = pathResult.resolved;
  if (!resolved.isFile) {
    return { ok: false, reason: 'not_a_file' };
  }

  const ext = path.extname(resolved.realPath).toLowerCase();
  const detected = EXT_METADATA[ext];
  const kind = options?.kindOverride ?? detected?.kind;
  if (!kind) {
    return { ok: false, reason: 'unsupported_ext' };
  }

  if (resolved.scope === 'temp' && !TEMP_TIER_ALLOWED_KINDS.has(kind)) {
    return { ok: false, reason: 'disallowed_path' };
  }

  if (resolved.scope === 'user_space' && options?.allowUserSpace === false) {
    return { ok: false, reason: 'disallowed_path' };
  }

  if (options?.allowedKinds && !options.allowedKinds.includes(kind)) {
    return { ok: false, reason: 'unsupported_ext' };
  }

  if (
    options?.skipRepoMetaMarkdown &&
    kind === 'markdown' &&
    (resolved.scope === 'workspace' || resolved.scope === 'user_space')
  ) {
    const basename = path.basename(resolved.realPath);
    if (REPO_META_MARKDOWN_RE.test(basename)) {
      return { ok: false, reason: 'repo_meta_markdown' };
    }
  }

  const minFreshnessMs = options?.minFreshnessMs ?? options?.minWorkspaceDocMtimeMs;
  if (minFreshnessMs !== undefined) {
    const effectiveFreshnessMs = Math.max(resolved.mtimeMs, resolved.ctimeMs);
    const isStaleWorkspaceDoc =
      resolved.scope === 'workspace' &&
      (kind === 'markdown' || kind === 'html') &&
      effectiveFreshnessMs < minFreshnessMs;
    const isStaleUserSpaceFile =
      resolved.scope === 'user_space' && effectiveFreshnessMs < minFreshnessMs;
    if (isStaleWorkspaceDoc || isStaleUserSpaceFile) {
      return { ok: false, reason: 'stale_workspace_doc' };
    }
  }

  const mimeType =
    detected && (!options?.kindOverride || detected.kind === options.kindOverride)
      ? detected.mimeType
      : DEFAULT_MIME_BY_KIND[kind];

  return {
    ok: true,
    source: {
      realPath: resolved.realPath,
      canonicalSourcePath: resolved.canonicalSourcePath,
      tier: resolved.scope,
      rootReal: resolved.containmentRoot,
      ext,
      kind,
      mimeType,
      sizeBytes: resolved.sizeBytes,
      mtimeMs: resolved.mtimeMs,
    },
  };
}

export async function resolveAllowedArtifactSource(
  rawPath: string,
  roots: ArtifactRootConfig,
  options?: ArtifactResolveOptions,
): Promise<ResolvedArtifactSource | null> {
  const res = await inspectAllowedArtifactSource(rawPath, roots, options);
  return res.ok ? res.source : null;
}
