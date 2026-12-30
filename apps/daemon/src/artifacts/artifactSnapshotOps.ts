import fs from 'node:fs/promises';
import path from 'node:path';
import type { ArtifactContentResponse } from '@izzy/shared';
import type { StoredArtifact, StoredArtifactVersion } from '../db/repos/artifactRepo';
import { AppError } from '../http/errors';
import { ARTIFACT_DIR_SOURCE_PREFIX } from './artifactSourcePolicy';
import { copyFileCow } from './snapshotStore';

export async function verifyArtifactsSnapshotsOnDisk(opts: {
  readonly artifacts: readonly StoredArtifact[];
  readonly execRoot: string;
  readonly legacyFilesDir: string;
}): Promise<void> {
  for (const art of opts.artifacts) {
    const snapExists = await fs
      .stat(art.snapshotPath)
      .then((s) => s.isFile())
      .catch(() => false);
    if (snapExists || !art.sourcePath) continue;

    let candidate: string;
    if (art.sourcePath.startsWith(ARTIFACT_DIR_SOURCE_PREFIX)) {
      candidate = path.resolve(
        opts.legacyFilesDir,
        art.sourcePath.slice(ARTIFACT_DIR_SOURCE_PREFIX.length),
      );
    } else if (path.isAbsolute(art.sourcePath)) {
      candidate = art.sourcePath;
    } else {
      candidate = path.resolve(opts.execRoot, art.sourcePath);
    }

    const sourceExists = await fs
      .stat(candidate)
      .then((s) => s.isFile())
      .catch(() => false);
    if (sourceExists) {
      await copyFileCow(candidate, art.snapshotPath).catch(() => {});
    }
  }
}

export async function readArtifactTextSnapshot(
  artifact: StoredArtifact,
  version: StoredArtifactVersion | null,
): Promise<{ etag: string; payload: ArtifactContentResponse }> {
  if (artifact.kind !== 'markdown' && artifact.kind !== 'html') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Artifact "${artifact.id}" of kind "${artifact.kind}" does not expose text content`,
    );
  }

  const targetPath = version ? version.snapshotPath : artifact.snapshotPath;
  let stat;
  try {
    stat = await fs.stat(targetPath);
  } catch {
    throw new AppError(404, 'NOT_FOUND', `Snapshot missing for artifact: ${artifact.id}`);
  }

  const etagTag = version ? version.id : (artifact.latestVersionId ?? artifact.updatedAt);
  const etag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}-${etagTag}"`;
  const content = await fs.readFile(targetPath, 'utf8');
  const resolvedVersionId = version?.id ?? artifact.latestVersionId;
  return {
    etag,
    payload: {
      id: artifact.id,
      ...(resolvedVersionId ? { versionId: resolvedVersionId } : {}),
      kind: artifact.kind,
      content,
      updatedAt: version ? version.createdAt : artifact.updatedAt,
    },
  };
}
