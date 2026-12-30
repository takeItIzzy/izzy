import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ArtifactCanvasLayoutUpdateItem,
  ArtifactContentResponse,
  ArtifactKind,
  ArtifactMeta,
  TurnArtifactBinding,
  Workspace,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import {
  buildVersionContentUrl,
  buildVersionRawUrl,
  toArtifactMeta,
  toArtifactVersionMeta,
  type StoredArtifact,
  type StoredArtifactVersion,
} from '../db/repos/artifactRepo';
import { newShortId } from '../db/repos/id';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import {
  buildDefaultArtifactRoots,
  inspectAllowedArtifactSource,
  type ArtifactResolveOptions,
  type ArtifactRootConfig,
  type ResolvedArtifactSource,
} from './artifactSourcePolicy';
import { readArtifactTextSnapshot, verifyArtifactsSnapshotsOnDisk } from './artifactSnapshotOps';
import { areBundleDepsUnchanged, buildHtmlSnapshot } from './htmlBundleBuilder';
import { copyFileCow, filesHaveSameContent } from './snapshotStore';

export interface RegisterArtifactInput {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly turnId?: string;
  readonly filePath: string;
  readonly title?: string;
  readonly kind?: ArtifactKind;
}

export interface IngestLocalRefsInput {
  readonly workspaceId: string;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly refs: readonly {
    readonly rawTarget: string;
    readonly label?: string;
  }[];
  readonly readOnly?: boolean;
  readonly skipRepoMetaMarkdown?: boolean;
  readonly allowedKinds?: readonly ArtifactKind[];
  readonly allowUserSpace?: boolean;
  readonly minFreshnessMs?: number;
  readonly minWorkspaceDocMtimeMs?: number;
}

export interface IngestLocalRefsResult {
  readonly resolved: Record<string, ArtifactMeta>;
  readonly unresolved: string[];
  readonly turnBindings: TurnArtifactBinding[];
}

export interface ArtifactServiceOptions {
  readonly providerDataRoots?: readonly string[];
  readonly extraTempRoots?: readonly string[];
  readonly directoryRepo?: DirectoryRepo;
  readonly homeDir?: string;
}

function isMeaningfulTitle(label: string | undefined, rawPath: string): string | undefined {
  const trimmed = label?.trim();
  if (!trimmed) return undefined;
  if (trimmed === rawPath || trimmed === `file://${rawPath}`) return undefined;
  return trimmed.slice(0, 240);
}

export class ArtifactService {
  private readonly sourceLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly config: DaemonConfig,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly artifactRepo: ArtifactRepo,
    private readonly eventBus: EventBus,
    private readonly options: ArtifactServiceOptions = {},
  ) {}

  listByWorkspace(workspaceId: string): ArtifactMeta[] {
    const ws = this.workspaceRepo.findById(workspaceId);
    if (!ws) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }
    return this.artifactRepo.listByWorkspace(workspaceId).map(toArtifactMeta);
  }

  listWorkspaceArtifactsWithBindings(workspaceId: string): {
    artifacts: ArtifactMeta[];
    turnBindings: TurnArtifactBinding[];
  } {
    const artifacts = this.listByWorkspace(workspaceId);
    const turnBindings = this.artifactRepo.listTurnBindingsByWorkspace(workspaceId);
    return { artifacts, turnBindings };
  }

  updateCanvasLayouts(
    workspaceId: string,
    updates: readonly ArtifactCanvasLayoutUpdateItem[],
  ): ArtifactMeta[] {
    const ws = this.workspaceRepo.findById(workspaceId);
    if (!ws) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }
    if (ws.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Archived workspace artifacts are read-only');
    }
    const artifacts = this.artifactRepo
      .updateCanvasLayouts(workspaceId, updates)
      .map(toArtifactMeta);
    if (artifacts.length > 0) {
      this.eventBus.publish({
        type: 'artifacts_layout_updated',
        workspaceId,
        artifacts,
      });
    }
    return artifacts;
  }

  getStoredArtifact(artifactId: string): StoredArtifact {
    const found = this.artifactRepo.findById(artifactId);
    if (!found) {
      throw new AppError(404, 'NOT_FOUND', `Artifact not found: ${artifactId}`);
    }
    return found;
  }

  getStoredArtifactVersion(artifactId: string, versionId: string): StoredArtifactVersion {
    const found = this.artifactRepo.findVersionById(artifactId, versionId);
    if (!found) {
      throw new AppError(
        404,
        'NOT_FOUND',
        `Artifact version not found: ${artifactId}/${versionId}`,
      );
    }
    return found;
  }

  async registerFromFile(input: RegisterArtifactInput): Promise<ArtifactMeta> {
    const workspace = this.workspaceRepo.findById(input.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${input.workspaceId}`);
    }

    const roots = await this.resolveRootsForWorkspace(workspace);
    const inspection = await inspectAllowedArtifactSource(input.filePath, roots, {
      kindOverride: input.kind,
    });
    if (!inspection.ok) {
      if (inspection.reason === 'not_found') {
        throw new AppError(404, 'NOT_FOUND', `Artifact source file not found: ${input.filePath}`);
      }
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Artifact path is invalid or outside allowed roots: ${input.filePath}`,
      );
    }

    const result = await this.upsertResolvedSource({
      workspaceId: workspace.id,
      sessionId: input.sessionId,
      turnId: input.turnId,
      source: inspection.source,
      preferredTitle: input.title?.trim(),
    });
    return result.meta;
  }

  async ingestLocalRefs(input: IngestLocalRefsInput): Promise<IngestLocalRefsResult> {
    const workspace = this.workspaceRepo.findById(input.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${input.workspaceId}`);
    }

    const effectiveReadOnly = Boolean(input.readOnly) || workspace.status === 'archived';
    const seenTargets = new Set<string>();
    const deduplicatedRefs: Array<{ readonly rawTarget: string; readonly label?: string }> = [];
    for (const ref of input.refs) {
      if (!ref.rawTarget || seenTargets.has(ref.rawTarget)) continue;
      seenTargets.add(ref.rawTarget);
      deduplicatedRefs.push(ref);
    }

    let roots: ArtifactRootConfig;
    try {
      roots = await this.resolveRootsForWorkspace(workspace);
    } catch (err) {
      if (effectiveReadOnly) {
        return {
          resolved: {},
          unresolved: deduplicatedRefs.map((ref) => ref.rawTarget),
          turnBindings: [],
        };
      }
      throw err;
    }

    const resolved: Record<string, ArtifactMeta> = {};
    const unresolved: string[] = [];
    const turnBindingsByArtifact = new Map<string, TurnArtifactBinding>();
    const batchCanonicalCache = new Map<
      string,
      { readonly meta: ArtifactMeta; readonly turnBinding?: TurnArtifactBinding }
    >();
    const resolveOpts: ArtifactResolveOptions = {
      skipRepoMetaMarkdown: input.skipRepoMetaMarkdown ?? true,
      ...(input.allowedKinds ? { allowedKinds: input.allowedKinds } : {}),
      ...(input.allowUserSpace !== undefined ? { allowUserSpace: input.allowUserSpace } : {}),
      ...(input.minFreshnessMs !== undefined ? { minFreshnessMs: input.minFreshnessMs } : {}),
      ...(input.minWorkspaceDocMtimeMs !== undefined
        ? { minWorkspaceDocMtimeMs: input.minWorkspaceDocMtimeMs }
        : {}),
    };
    const resolvedSessionId =
      input.sessionId ?? workspace.activeSessionId ?? workspace.primarySessionId;

    for (const ref of deduplicatedRefs) {
      const rawTarget = ref.rawTarget;
      const inspection = await inspectAllowedArtifactSource(rawTarget, roots, resolveOpts);
      if (!inspection.ok) {
        unresolved.push(rawTarget);
        continue;
      }

      const { source } = inspection;
      const cached = batchCanonicalCache.get(source.canonicalSourcePath);
      if (cached) {
        resolved[rawTarget] = cached.meta;
        if (cached.turnBinding) {
          turnBindingsByArtifact.set(cached.meta.id, cached.turnBinding);
        }
        continue;
      }

      if (effectiveReadOnly) {
        const existing = this.artifactRepo.findByWorkspaceAndSource(
          workspace.id,
          source.canonicalSourcePath,
        );
        if (!existing) {
          unresolved.push(rawTarget);
          continue;
        }
        const meta = toArtifactMeta(existing);
        const turnBinding = input.turnId
          ? (this.artifactRepo.findTurnBinding(input.turnId, existing.id) ?? undefined)
          : undefined;
        batchCanonicalCache.set(source.canonicalSourcePath, { meta, turnBinding });
        resolved[rawTarget] = meta;
        if (turnBinding) {
          turnBindingsByArtifact.set(meta.id, turnBinding);
        }
        continue;
      }

      const upserted = await this.upsertResolvedSource({
        workspaceId: workspace.id,
        sessionId: resolvedSessionId,
        turnId: input.turnId,
        source,
        preferredTitle: isMeaningfulTitle(ref.label, source.realPath),
      });
      batchCanonicalCache.set(source.canonicalSourcePath, upserted);
      resolved[rawTarget] = upserted.meta;
      if (upserted.turnBinding) {
        turnBindingsByArtifact.set(upserted.meta.id, upserted.turnBinding);
      }
    }

    return { resolved, unresolved, turnBindings: [...turnBindingsByArtifact.values()] };
  }

  async verifyWorkspaceSnapshots(workspaceId: string): Promise<void> {
    const workspace = this.workspaceRepo.findById(workspaceId);
    if (!workspace) return;
    await verifyArtifactsSnapshotsOnDisk({
      artifacts: this.artifactRepo.listByWorkspace(workspaceId),
      execRoot: workspace.worktreePath ?? workspace.sourcePath,
      legacyFilesDir: path.join(this.config.artifactsDir, workspaceId, 'files'),
    });
  }

  async readTextContent(
    artifactId: string,
    versionId?: string,
  ): Promise<{ etag: string; payload: ArtifactContentResponse }> {
    const artifact = this.getStoredArtifact(artifactId);
    const version = versionId ? this.getStoredArtifactVersion(artifactId, versionId) : null;
    return readArtifactTextSnapshot(artifact, version);
  }

  private async resolveRootsForWorkspace(workspace: Workspace): Promise<ArtifactRootConfig> {
    const execRoot = workspace.worktreePath ?? workspace.sourcePath;
    const knownProjectRoots = [
      workspace.sourcePath,
      workspace.repoRoot,
      ...(this.options.directoryRepo?.listAll().map((d) => d.path) ?? []),
    ];
    try {
      return await buildDefaultArtifactRoots({
        workspaceRoot: execRoot,
        izzyHome: this.config.izzyHome,
        artifactsDir: this.config.artifactsDir,
        workspaceId: workspace.id,
        homeDir: this.options.homeDir,
        providerDataRoots: this.options.providerDataRoots,
        extraTempRoots: this.options.extraTempRoots,
        knownProjectRoots,
      });
    } catch {
      throw new AppError(404, 'NOT_FOUND', `Workspace directory not found: ${execRoot}`);
    }
  }

  private async withSourceLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.sourceLocks.get(key) ?? Promise.resolve();
    const { promise, resolve } = Promise.withResolvers<void>();
    const tail = prev.then(() => promise);
    this.sourceLocks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      resolve();
      if (this.sourceLocks.get(key) === tail) {
        this.sourceLocks.delete(key);
      }
    }
  }

  private async upsertResolvedSource(opts: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly turnId?: string;
    readonly source: ResolvedArtifactSource;
    readonly preferredTitle?: string;
  }): Promise<{ readonly meta: ArtifactMeta; readonly turnBinding?: TurnArtifactBinding }> {
    const { workspaceId, sessionId, turnId, source, preferredTitle } = opts;
    const lockKey = `${workspaceId}:${source.canonicalSourcePath}`;

    return this.withSourceLock(lockKey, async () => {
      const existing = this.artifactRepo.findByWorkspaceAndSource(
        workspaceId,
        source.canonicalSourcePath,
      );
      const latestVersion = existing ? this.artifactRepo.findLatestVersion(existing.id) : null;
      const validTurnId =
        turnId && this.artifactRepo.turnBelongsToWorkspace(turnId, workspaceId) ? turnId : undefined;

      if (existing && latestVersion) {
        const snapExists = await fs
          .stat(latestVersion.snapshotPath)
          .then((s) => s.isFile())
          .catch(() => false);
        if (snapExists && source.sizeBytes === latestVersion.sizeBytes) {
          const knownMtime = latestVersion.sourceMtimeMs ?? existing.updatedAt;
          const entryUnchanged =
            source.mtimeMs <= knownMtime ||
            (await filesHaveSameContent(source.realPath, latestVersion.snapshotPath));
          const isUnchanged =
            entryUnchanged &&
            (source.kind !== 'html' || (await areBundleDepsUnchanged(latestVersion.bundleDeps)));
          if (isUnchanged) {
            if (source.mtimeMs > knownMtime) {
              this.artifactRepo.updateVersionSourceMtime(latestVersion.id, source.mtimeMs);
            }
            const meta = toArtifactMeta(existing);
            if (validTurnId) {
              const { changed } = this.artifactRepo.upsertTurnBinding({
                turnId: validTurnId,
                artifactId: existing.id,
                versionId: latestVersion.id,
                workspaceId,
                createdAt: Date.now(),
              });
              const turnBinding: TurnArtifactBinding = {
                turnId: validTurnId,
                artifactId: existing.id,
                version: toArtifactVersionMeta(latestVersion),
              };
              if (changed) {
                this.eventBus.publish({
                  type: 'artifact_turn_bound',
                  workspaceId,
                  binding: turnBinding,
                });
              }
              return { meta, turnBinding };
            }
            return { meta };
          }
        }
      }

      const id = existing?.id ?? newShortId('art');
      const versionId = newShortId('av');
      const versionNum = existing ? this.artifactRepo.nextVersionNum(existing.id) : 1;
      const now = Date.now();
      let snapshotPath: string;
      let sizeBytes: number;
      let bundleFields: Pick<StoredArtifactVersion, 'bundleRoot' | 'bundleEntryRel' | 'bundleDeps'> = {};

      if (source.kind === 'html') {
        const built = await buildHtmlSnapshot({
          entryRealPath: source.realPath,
          entryRootReal: source.rootReal,
          entryExt: source.ext,
          artifactsDir: this.config.artifactsDir,
          workspaceId,
          artifactId: id,
          versionId,
        });
        snapshotPath = built.snapshotPath;
        sizeBytes = built.entrySizeBytes;
        if (built.mode === 'bundle') {
          bundleFields = {
            bundleRoot: built.bundleRoot,
            bundleEntryRel: built.bundleEntryRel,
            bundleDeps: built.dependencies,
          };
        }
      } else {
        snapshotPath = path.join(this.config.artifactsDir, workspaceId, `${id}_${versionId}${source.ext}`);
        await copyFileCow(source.realPath, snapshotPath);
        sizeBytes = (await fs.stat(snapshotPath)).size;
      }

      const isText = source.kind === 'markdown' || source.kind === 'html';
      const storedVersion: StoredArtifactVersion = {
        id: versionId,
        artifactId: id,
        workspaceId,
        versionNum,
        snapshotPath,
        mimeType: source.mimeType,
        sizeBytes,
        rawUrl: buildVersionRawUrl(id, versionId),
        contentUrl: isText ? buildVersionContentUrl(id, versionId) : undefined,
        sourceMtimeMs: source.mtimeMs,
        ...bundleFields,
        createdAt: now,
      };
      const storedArtifact: StoredArtifact = {
        id,
        workspaceId,
        sessionId: existing?.sessionId ?? sessionId,
        turnId: validTurnId ?? existing?.turnId,
        kind: source.kind,
        title: existing?.title || preferredTitle || path.basename(source.realPath),
        sourcePath: source.canonicalSourcePath,
        snapshotPath,
        mimeType: source.mimeType,
        sizeBytes,
        rawUrl: storedVersion.rawUrl,
        contentUrl: storedVersion.contentUrl,
        latestVersionId: versionId,
        ...(existing?.canvasLayout ? { canvasLayout: existing.canvasLayout } : {}),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      const { artifact: saved, turnBinding } = this.artifactRepo.commitNewVersion({
        artifact: storedArtifact,
        version: storedVersion,
        turnId: validTurnId,
      });
      const meta = toArtifactMeta(saved);
      this.eventBus.publish({
        type: 'artifact_upserted',
        artifact: meta,
        ...(turnBinding ? { turnBinding } : {}),
      });
      return { meta, ...(turnBinding ? { turnBinding } : {}) };
    });
  }
}
