import crypto from 'node:crypto';
import path from 'node:path';
import type { ArtifactKind, LocalFilePreviewDescriptor } from '@izzy/shared';
import type { ArtifactPreviewSigner } from './artifactPreviewSigner';
import { EXT_METADATA } from './artifactSourcePolicy';
import {
  toPosixPath,
  type LocalPathPolicyConfig,
  type ResolvedLocalPath,
} from './localPathPolicy';

const MAX_GRANTS = 64;

export interface LocalPreviewGrant {
  readonly id: string;
  readonly workspaceId: string;
  readonly kind: ArtifactKind;
  readonly mimeType: string;
  readonly filePath: string;
  readonly rootReal: string;
  readonly policyConfig: LocalPathPolicyConfig;
  readonly createdAt: number;
}

/**
 * Bounded in-memory LRU grant table for ephemeral read-only local file previews.
 * Grants are never persisted to SQLite and never copy files into artifact snapshots.
 */
export class LocalPreviewRegistry {
  private readonly grantsById = new Map<string, LocalPreviewGrant>();
  private readonly grantIdByKey = new Map<string, string>();

  constructor(private readonly previewSigner: ArtifactPreviewSigner) {}

  issue(
    resolved: ResolvedLocalPath,
    workspaceId: string,
    policyConfig: LocalPathPolicyConfig,
  ): LocalFilePreviewDescriptor | undefined {
    if (!resolved.isFile) return undefined;
    const ext = path.extname(resolved.realPath).toLowerCase();
    const detected = EXT_METADATA[ext];
    if (!detected) return undefined;

    const dedupeKey = `${resolved.realPath}\0${resolved.containmentRoot}`;
    const existingId = this.grantIdByKey.get(dedupeKey);
    let grant: LocalPreviewGrant;

    if (existingId && this.grantsById.has(existingId)) {
      const prev = this.grantsById.get(existingId)!;
      this.grantsById.delete(existingId);
      grant = { ...prev, workspaceId, policyConfig };
      this.grantsById.set(existingId, grant);
    } else {
      const id = `lp_${crypto.randomBytes(6).toString('hex')}`;
      grant = {
        id,
        workspaceId,
        kind: detected.kind,
        mimeType: detected.mimeType,
        filePath: resolved.realPath,
        rootReal: resolved.containmentRoot,
        policyConfig,
        createdAt: Date.now(),
      };
      this.evictIfFull();
      this.grantsById.set(id, grant);
      this.grantIdByKey.set(dedupeKey, id);
    }

    const entryRel =
      toPosixPath(path.relative(resolved.containmentRoot, resolved.realPath)) ||
      path.basename(resolved.realPath);
    const isText = grant.kind === 'markdown' || grant.kind === 'html';

    return {
      kind: grant.kind,
      title: path.basename(resolved.realPath),
      filePath: resolved.realPath,
      mimeType: grant.mimeType,
      sizeBytes: resolved.sizeBytes,
      rawUrl: `/api/local-preview/${grant.id}/raw`,
      ...(isText ? { contentUrl: `/api/local-preview/${grant.id}/content` } : {}),
      ...(grant.kind === 'html'
        ? { previewUrl: this.previewSigner.buildLocalPreviewUrl(grant.id, entryRel) }
        : {}),
    };
  }

  get(grantId: string): LocalPreviewGrant | undefined {
    const grant = this.grantsById.get(grantId);
    if (!grant) return undefined;
    this.grantsById.delete(grantId);
    this.grantsById.set(grantId, grant);
    return grant;
  }

  private evictIfFull(): void {
    while (this.grantsById.size >= MAX_GRANTS) {
      const oldest = this.grantsById.entries().next().value;
      if (!oldest) break;
      const [oldestId, oldestGrant] = oldest;
      this.grantsById.delete(oldestId);
      const dedupeKey = `${oldestGrant.filePath}\0${oldestGrant.rootReal}`;
      if (this.grantIdByKey.get(dedupeKey) === oldestId) {
        this.grantIdByKey.delete(dedupeKey);
      }
    }
  }
}
