import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ResolveLocalPathRequest,
  ResolveLocalPathResponse,
  Workspace,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import { ARTIFACT_DIR_SOURCE_PREFIX } from './artifactSourcePolicy';
import {
  buildLocalPathPolicyConfig,
  cleanLocalPathInput,
  isStrictlyInside,
  resolveLocalPath,
  type LocalPathPolicyConfig,
} from './localPathPolicy';
import type { LocalPreviewRegistry } from './localPreviewRegistry';

export interface LocalFileRevealServiceOptions {
  readonly providerDataRoots?: readonly string[];
  readonly extraTempRoots?: readonly string[];
  readonly tempRoots?: readonly string[];
  readonly homeDir?: string;
  readonly directoryRepo?: DirectoryRepo;
  readonly localPreviewRegistry?: LocalPreviewRegistry;
}

/**
 * Returns the live execution root for relative workspace paths.
 * For git workspaces, never falls back to the main repository path once the worktree is inactive.
 */
export function resolveLiveWorkspaceExecRoot(workspace: Workspace): string | null {
  if (workspace.kind === 'git') {
    return workspace.worktreeState === 'active' && workspace.worktreePath
      ? workspace.worktreePath
      : null;
  }
  return workspace.sourcePath || null;
}

async function isRegularFile(filePath: string): Promise<boolean> {
  return fs
    .stat(filePath)
    .then((s) => s.isFile())
    .catch(() => false);
}

export class LocalFileRevealService {
  constructor(
    private readonly config: DaemonConfig,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly artifactRepo: ArtifactRepo,
    private readonly options: LocalFileRevealServiceOptions = {},
  ) {}

  async resolve(
    workspaceId: string,
    request: ResolveLocalPathRequest,
  ): Promise<ResolveLocalPathResponse> {
    const workspace = this.workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }

    if (request.kind === 'artifact') {
      return this.resolveArtifact(workspace, request.artifactId, request.versionId);
    }
    return this.resolveTarget(workspace, request.rawTarget);
  }

  private async resolveArtifact(
    workspace: Workspace,
    artifactId: string,
    versionId?: string,
  ): Promise<ResolveLocalPathResponse> {
    const artifact = this.artifactRepo.findById(artifactId);
    if (!artifact || artifact.workspaceId !== workspace.id) {
      throw new AppError(404, 'NOT_FOUND', `Artifact not found: ${artifactId}`);
    }

    const version = versionId
      ? this.artifactRepo.findVersionById(artifact.id, versionId)
      : this.artifactRepo.findLatestVersion(artifact.id);
    if (versionId && !version) {
      throw new AppError(
        404,
        'NOT_FOUND',
        `Artifact version not found: ${artifact.id}/${versionId}`,
      );
    }

    const targetSnapshotPath = version?.snapshotPath ?? artifact.snapshotPath;
    const execRoot = resolveLiveWorkspaceExecRoot(workspace);
    const { originalPath, candidatePath, containmentRoot } = this.computeArtifactCandidate(
      workspace.id,
      artifact.sourcePath,
      execRoot,
    );

    if (candidatePath) {
      const resolvedReal = await fs.realpath(candidatePath).catch(() => null);
      if (resolvedReal && (await isRegularFile(resolvedReal))) {
        if (!containmentRoot) {
          return { status: 'source', filePath: resolvedReal, entryType: 'file' };
        }
        const rootReal = await fs.realpath(containmentRoot).catch(() => null);
        if (rootReal && isStrictlyInside(resolvedReal, rootReal)) {
          return { status: 'source', filePath: resolvedReal, entryType: 'file' };
        }
      }
    }

    if (await isRegularFile(targetSnapshotPath)) {
      return {
        status: 'snapshot_fallback',
        filePath: targetSnapshotPath,
        ...(originalPath ? { originalPath } : {}),
      };
    }

    return {
      status: 'missing',
      ...(originalPath ? { originalPath } : {}),
    };
  }

  private computeArtifactCandidate(
    workspaceId: string,
    sourcePath: string | undefined,
    execRoot: string | null,
  ): {
    readonly originalPath?: string;
    readonly candidatePath?: string;
    readonly containmentRoot?: string;
  } {
    if (!sourcePath) {
      return {};
    }
    if (sourcePath.startsWith(ARTIFACT_DIR_SOURCE_PREFIX)) {
      const legacyDir = path.join(this.config.artifactsDir, workspaceId, 'files');
      const rel = sourcePath.slice(ARTIFACT_DIR_SOURCE_PREFIX.length);
      return {
        originalPath: sourcePath,
        candidatePath: path.resolve(legacyDir, rel),
        containmentRoot: legacyDir,
      };
    }
    if (path.isAbsolute(sourcePath)) {
      return {
        originalPath: sourcePath,
        candidatePath: sourcePath,
      };
    }
    if (!execRoot) {
      return { originalPath: sourcePath };
    }
    const candidatePath = path.resolve(execRoot, sourcePath);
    return {
      originalPath: candidatePath,
      candidatePath,
      containmentRoot: execRoot,
    };
  }

  private async resolveTarget(
    workspace: Workspace,
    rawTarget: string,
  ): Promise<ResolveLocalPathResponse> {
    const cleaned = cleanLocalPathInput(rawTarget, this.options.homeDir);
    if (!cleaned) {
      return { status: 'blocked' };
    }

    const isAbs = path.isAbsolute(cleaned);
    const execRoot = resolveLiveWorkspaceExecRoot(workspace);
    const attemptedPath = isAbs ? cleaned : execRoot ? path.resolve(execRoot, cleaned) : cleaned;

    if (!isAbs && !execRoot) {
      return { status: 'missing', originalPath: cleaned };
    }

    const policyConfig = await this.buildPolicyConfig(workspace, execRoot);
    const pathResult = await resolveLocalPath(rawTarget, policyConfig);
    if (!pathResult.ok) {
      return {
        status: pathResult.reason === 'blocked' ? 'blocked' : 'missing',
        originalPath: attemptedPath,
      };
    }

    const resolved = pathResult.resolved;
    const entryType = resolved.isDirectory ? 'directory' : 'file';
    const preview =
      entryType === 'file' && this.options.localPreviewRegistry
        ? this.options.localPreviewRegistry.issue(resolved, workspace.id, policyConfig)
        : undefined;

    return {
      status: 'source',
      filePath: resolved.realPath,
      entryType,
      ...(preview ? { preview } : {}),
    };
  }

  private async buildPolicyConfig(
    workspace: Workspace,
    execRoot: string | null,
  ): Promise<LocalPathPolicyConfig> {
    let validExecRoot: string | null = execRoot;
    if (validExecRoot) {
      const exists = await fs
        .stat(validExecRoot)
        .then((s) => s.isDirectory())
        .catch(() => false);
      if (!exists) {
        validExecRoot = null;
      }
    }
    const knownProjectRoots = [
      workspace.sourcePath,
      workspace.repoRoot,
      ...(this.options.directoryRepo?.listAll().map((d) => d.path) ?? []),
    ];
    return buildLocalPathPolicyConfig({
      workspaceRoot: validExecRoot,
      izzyHome: this.config.izzyHome,
      artifactsDir: this.config.artifactsDir,
      workspaceId: workspace.id,
      homeDir: this.options.homeDir,
      tempRoots: this.options.tempRoots,
      providerDataRoots: this.options.providerDataRoots,
      extraTempRoots: this.options.extraTempRoots,
      knownProjectRoots,
    });
  }
}
