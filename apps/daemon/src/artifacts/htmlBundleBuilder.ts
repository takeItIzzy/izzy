import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BundleDependencyRecord } from '../db/repos/artifactRepoMapper';
import { isStrictlyInside } from './artifactSourcePolicy';
import {
  scanCssDependencies,
  scanHtmlDependencies,
  scanJsDependencies,
  type ScannedRelativeRef,
} from './htmlDependencyScanner';
import { copyFileCow } from './snapshotStore';

export const MAX_CRAWL_DEPTH = 6;
export const MAX_BUNDLE_FILES = 256;
export const MAX_BUNDLE_BYTES = 256 * 1024 * 1024;

export interface BuildHtmlSnapshotInput {
  readonly entryRealPath: string;
  readonly entryRootReal: string;
  readonly entryExt: string;
  readonly artifactsDir: string;
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly versionId: string;
}

export interface HtmlBundleBuildResult {
  readonly mode: 'single_file' | 'bundle';
  readonly snapshotPath: string;
  readonly bundleRoot?: string;
  readonly bundleEntryRel?: string;
  readonly dependencies: readonly BundleDependencyRecord[];
  readonly entrySizeBytes: number;
}

interface CrawledFile {
  readonly realPath: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

function computeCommonAncestor(paths: readonly string[]): string {
  const dirPartsList = paths.map((p) => path.dirname(p).split(path.sep));
  const first = dirPartsList[0] ?? [''];
  let sharedLen = first.length;
  for (let idx = 1; idx < dirPartsList.length; idx += 1) {
    const parts = dirPartsList[idx]!;
    sharedLen = Math.min(sharedLen, parts.length);
    for (let j = 0; j < sharedLen; j += 1) {
      if (parts[j] !== first[j]) {
        sharedLen = j;
        break;
      }
    }
  }
  const joined = first.slice(0, sharedLen).join(path.sep);
  return joined || path.sep;
}

function scanTextByExt(filePath: string, content: string): ScannedRelativeRef[] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.css') return scanCssDependencies(content);
  if (ext === '.js' || ext === '.mjs') return scanJsDependencies(content);
  if (ext === '.html' || ext === '.htm') return scanHtmlDependencies(content);
  return [];
}

async function crawlRelativeDeps(
  entryRealPath: string,
  entryRootReal: string,
): Promise<CrawledFile[]> {
  const entryStat = await fs.stat(entryRealPath);
  const visited = new Set<string>([entryRealPath]);
  const collected: CrawledFile[] = [];
  let totalBytes = entryStat.size;

  const queue: Array<{ readonly filePath: string; readonly depth: number }> = [
    { filePath: entryRealPath, depth: 0 },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const ext = path.extname(current.filePath).toLowerCase();
    if (ext !== '.html' && ext !== '.htm' && ext !== '.css' && ext !== '.js' && ext !== '.mjs') {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(current.filePath, 'utf8');
    } catch {
      continue;
    }

    const refs = scanTextByExt(current.filePath, text);
    const baseDir = path.dirname(current.filePath);

    for (const ref of refs) {
      if (collected.length + 1 >= MAX_BUNDLE_FILES) {
        console.warn('[htmlBundleBuilder] reached MAX_BUNDLE_FILES limit', { entryRealPath });
        return collected;
      }

      const candidate = path.resolve(baseDir, ref.normalizedRelPath);
      let depReal: string;
      let depStat;
      try {
        depReal = await fs.realpath(candidate);
        if (visited.has(depReal) || !isStrictlyInside(depReal, entryRootReal)) {
          continue;
        }
        depStat = await fs.stat(depReal);
        if (!depStat.isFile()) continue;
      } catch {
        continue;
      }

      if (totalBytes + depStat.size > MAX_BUNDLE_BYTES) {
        console.warn('[htmlBundleBuilder] reached MAX_BUNDLE_BYTES limit', { entryRealPath });
        return collected;
      }

      visited.add(depReal);
      totalBytes += depStat.size;
      collected.push({
        realPath: depReal,
        sizeBytes: depStat.size,
        mtimeMs: depStat.mtimeMs,
      });

      if (
        current.depth + 1 < MAX_CRAWL_DEPTH &&
        (ref.kindHint === 'css' || ref.kindHint === 'js' || ref.kindHint === 'html')
      ) {
        queue.push({ filePath: depReal, depth: current.depth + 1 });
      }
    }
  }

  return collected;
}

export async function buildHtmlSnapshot(
  input: BuildHtmlSnapshotInput,
): Promise<HtmlBundleBuildResult> {
  const { entryRealPath, entryRootReal, entryExt, artifactsDir, workspaceId, artifactId, versionId } =
    input;
  const wsDir = path.join(artifactsDir, workspaceId);
  const deps = await crawlRelativeDeps(entryRealPath, entryRootReal);

  if (deps.length === 0) {
    const snapshotPath = path.join(wsDir, `${artifactId}_${versionId}${entryExt}`);
    await copyFileCow(entryRealPath, snapshotPath);
    const snapStat = await fs.stat(snapshotPath);
    return {
      mode: 'single_file',
      snapshotPath,
      dependencies: [],
      entrySizeBytes: snapStat.size,
    };
  }

  const commonAncestor = computeCommonAncestor([entryRealPath, ...deps.map((d) => d.realPath)]);
  const effectiveRoot =
    commonAncestor === entryRootReal || isStrictlyInside(commonAncestor, entryRootReal)
      ? commonAncestor
      : entryRootReal;

  const bundleRoot = path.join(wsDir, `${artifactId}_${versionId}.bundle`);
  const tmpDir = path.join(
    wsDir,
    `.tmp_${artifactId}_${versionId}_${crypto.randomBytes(4).toString('hex')}`,
  );
  const bundleEntryRel = toPosixPath(path.relative(effectiveRoot, entryRealPath));
  const dependencies: BundleDependencyRecord[] = [];

  try {
    await fs.mkdir(tmpDir, { recursive: true });
    const entryDst = path.join(tmpDir, path.relative(effectiveRoot, entryRealPath));
    await copyFileCow(entryRealPath, entryDst);
    const entrySnapStat = await fs.stat(entryDst);

    for (const dep of deps) {
      const relNative = path.relative(effectiveRoot, dep.realPath);
      const depDst = path.join(tmpDir, relNative);
      await copyFileCow(dep.realPath, depDst);
      dependencies.push({
        realPath: dep.realPath,
        bundleRel: toPosixPath(relNative),
        sizeBytes: dep.sizeBytes,
        mtimeMs: dep.mtimeMs,
      });
    }

    await fs.rm(bundleRoot, { recursive: true, force: true });
    await fs.rename(tmpDir, bundleRoot);

    return {
      mode: 'bundle',
      snapshotPath: path.join(bundleRoot, ...bundleEntryRel.split('/')),
      bundleRoot,
      bundleEntryRel,
      dependencies,
      entrySizeBytes: entrySnapStat.size,
    };
  } catch (err) {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

export async function areBundleDepsUnchanged(
  deps: readonly BundleDependencyRecord[] | undefined,
): Promise<boolean> {
  if (!deps || deps.length === 0) return true;
  const results = await Promise.all(
    deps.map(async (dep) => {
      try {
        const stat = await fs.stat(dep.realPath);
        return stat.isFile() && stat.size === dep.sizeBytes && stat.mtimeMs === dep.mtimeMs;
      } catch {
        return false;
      }
    }),
  );
  return results.every(Boolean);
}
