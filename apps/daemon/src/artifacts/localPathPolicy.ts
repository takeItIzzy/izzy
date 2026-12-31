import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type LocalPathScope =
  | 'workspace'
  | 'legacy_artifact_files'
  | 'provider'
  | 'temp'
  | 'user_space';

export interface LocalPathPolicyConfig {
  readonly liveWorkspaceRoot: string;
  readonly legacyArtifactFilesDir?: string;
  readonly izzyHomeReal?: string;
  readonly homeReal?: string;
  readonly tempRoots: readonly string[];
  readonly providerDataRoots: readonly string[];
  readonly knownProjectRoots: readonly string[];
}

export interface ResolvedLocalPath {
  readonly realPath: string;
  readonly scope: LocalPathScope;
  readonly canonicalSourcePath: string;
  readonly containmentRoot: string;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
}

export type LocalPathResolution =
  | { readonly ok: true; readonly resolved: ResolvedLocalPath }
  | { readonly ok: false; readonly reason: 'not_found' | 'blocked' };

export function isStrictlyInside(targetReal: string, rootReal: string): boolean {
  return targetReal !== rootReal && targetReal.startsWith(`${rootReal}${path.sep}`);
}

export function isInsideOrEqual(targetReal: string, rootReal: string): boolean {
  return targetReal === rootReal || targetReal.startsWith(`${rootReal}${path.sep}`);
}

export function toPosixPath(p: string): string {
  return p.split(path.sep).join('/');
}

async function resolveExistingRealPaths(candidates: readonly string[]): Promise<string[]> {
  const seen = new Set<string>();
  const resolved: string[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const real = await fs.realpath(candidate);
      if (!seen.has(real)) {
        seen.add(real);
        resolved.push(real);
      }
    } catch {
      // Ignore non-existent optional directories
    }
  }
  return resolved;
}

export async function buildLocalPathPolicyConfig(opts: {
  readonly workspaceRoot: string | null;
  readonly izzyHome: string;
  readonly artifactsDir: string;
  readonly workspaceId: string;
  readonly homeDir?: string;
  readonly tempRoots?: readonly string[];
  readonly providerDataRoots?: readonly string[];
  readonly extraTempRoots?: readonly string[];
  readonly knownProjectRoots?: readonly (string | undefined | null)[];
}): Promise<LocalPathPolicyConfig> {
  const liveWorkspaceRoot = opts.workspaceRoot ? await fs.realpath(opts.workspaceRoot) : '';
  const izzyHomeReal = await fs.realpath(opts.izzyHome).catch(() => undefined);
  const legacyCandidate = path.join(opts.artifactsDir, opts.workspaceId, 'files');
  const legacyArtifactFilesDir = await fs.realpath(legacyCandidate).catch(() => undefined);

  const homeDir = opts.homeDir ?? os.homedir();
  const homeReal = await fs.realpath(homeDir).catch(() => undefined);

  const tempCandidates = opts.tempRoots
    ? opts.tempRoots
    : [os.tmpdir(), '/tmp', ...(opts.extraTempRoots ?? [])];
  const tempRoots = await resolveExistingRealPaths(tempCandidates);

  const providerCandidates = opts.providerDataRoots
    ? opts.providerDataRoots
    : [
        path.join(homeDir, '.gemini', 'antigravity-cli', 'brain'),
        path.join(homeDir, '.gemini', 'antigravity', 'brain'),
        path.join(homeDir, '.codex'),
        path.join(homeDir, '.claude'),
      ];
  const providerDataRoots = await resolveExistingRealPaths(providerCandidates);

  const projectCandidates = (opts.knownProjectRoots ?? []).filter((p): p is string => Boolean(p));
  const knownProjectRoots = (await resolveExistingRealPaths(projectCandidates)).sort(
    (a, b) => b.length - a.length,
  );

  return {
    liveWorkspaceRoot,
    ...(legacyArtifactFilesDir ? { legacyArtifactFilesDir } : {}),
    ...(izzyHomeReal ? { izzyHomeReal } : {}),
    ...(homeReal ? { homeReal } : {}),
    tempRoots,
    providerDataRoots,
    knownProjectRoots,
  };
}

export function cleanLocalPathInput(rawPath: string, homeDir: string = os.homedir()): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;

  let cleaned: string;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      cleaned = fileURLToPath(new URL(trimmed));
    } catch {
      return null;
    }
  } else if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return null;
  } else {
    cleaned = trimmed.replace(/[?#].*$/, '');
    if (cleaned === '~') {
      cleaned = homeDir;
    } else if (cleaned.startsWith('~/')) {
      cleaned = path.join(homeDir, cleaned.slice(2));
    }
  }

  if (!cleaned || cleaned.includes('\0')) return null;
  return cleaned;
}

const SENSITIVE_PROVIDER_DIRS = new Set([
  'sessions',
  'archived_sessions',
  'log',
  'logs',
  'sqlite',
  'shell_snapshots',
  'projects',
  'todos',
  'statsig',
  'debug',
]);

const SENSITIVE_PROVIDER_BASENAMES = new Set([
  'auth.json',
  'credentials.json',
  'settings.json',
  'settings.local.json',
  'config.toml',
  'config.json',
  'history.jsonl',
  'version.json',
  'models_cache.json',
  'claude.json',
]);

const SENSITIVE_PROVIDER_NAME_RE = /^(auth|credentials?|tokens?|secrets?)([._-].*)?$/i;
const SENSITIVE_PROVIDER_EXT_RE = /\.(key|pem|p12|pfx|jks|sqlite|sqlite3|db|db-wal|db-shm|env)$/i;

export function isSensitiveProviderDataPath(realPath: string, providerRootReal: string): boolean {
  const rootName = path.basename(providerRootReal);
  if (rootName !== '.codex' && rootName !== '.claude') return false;
  const rel = path.relative(providerRootReal, realPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return true;
  const segments = rel.split(path.sep);
  if (segments.some((seg) => seg.startsWith('.'))) return true;
  const top = segments[0]?.toLowerCase() ?? '';
  if (SENSITIVE_PROVIDER_DIRS.has(top)) return true;
  const base = path.basename(realPath).toLowerCase();
  return (
    SENSITIVE_PROVIDER_BASENAMES.has(base) ||
    SENSITIVE_PROVIDER_NAME_RE.test(base) ||
    SENSITIVE_PROVIDER_EXT_RE.test(base)
  );
}

export function isSensitiveUserSpacePath(realPath: string, homeReal: string): boolean {
  if (!isStrictlyInside(realPath, homeReal)) return false;
  const rel = path.relative(homeReal, realPath);
  const top = rel.split(path.sep)[0];
  return top === 'Library' || Boolean(top && top.startsWith('.'));
}

export function isRealPathAllowedInContainment(
  realTarget: string,
  rootReal: string,
  config: LocalPathPolicyConfig,
): boolean {
  if (!isInsideOrEqual(realTarget, rootReal)) {
    return false;
  }
  if (config.liveWorkspaceRoot && isInsideOrEqual(realTarget, config.liveWorkspaceRoot)) {
    return true;
  }
  if (config.legacyArtifactFilesDir && isStrictlyInside(realTarget, config.legacyArtifactFilesDir)) {
    return true;
  }
  if (config.izzyHomeReal && isInsideOrEqual(realTarget, config.izzyHomeReal)) {
    return false;
  }
  const matchedProviderRoot = config.providerDataRoots.find((root) =>
    isStrictlyInside(realTarget, root),
  );
  if (matchedProviderRoot) {
    return !isSensitiveProviderDataPath(realTarget, matchedProviderRoot);
  }
  if (config.homeReal && isSensitiveUserSpacePath(realTarget, config.homeReal)) {
    return false;
  }
  return true;
}

function isPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EACCES' || code === 'EPERM';
}

async function realpathWithPercentFallback(
  candidate: string,
): Promise<{ readonly ok: true; readonly realPath: string } | { readonly ok: false; readonly reason: 'not_found' | 'blocked' }> {
  try {
    return { ok: true, realPath: await fs.realpath(candidate) };
  } catch (err) {
    if (isPermissionError(err)) {
      return { ok: false, reason: 'blocked' };
    }
    if (candidate.includes('%')) {
      try {
        const decoded = decodeURIComponent(candidate);
        if (decoded && !decoded.includes('\0') && decoded !== candidate) {
          return { ok: true, realPath: await fs.realpath(decoded) };
        }
      } catch (decodeErr) {
        if (isPermissionError(decodeErr)) {
          return { ok: false, reason: 'blocked' };
        }
      }
    }
    return { ok: false, reason: 'not_found' };
  }
}

export async function resolveLocalPath(
  rawPath: string,
  config: LocalPathPolicyConfig,
): Promise<LocalPathResolution> {
  const cleaned = cleanLocalPathInput(rawPath, config.homeReal ?? os.homedir());
  if (!cleaned) {
    return { ok: false, reason: 'blocked' };
  }

  const isAbs = path.isAbsolute(cleaned);
  if (!isAbs) {
    if (!config.liveWorkspaceRoot) {
      return { ok: false, reason: 'not_found' };
    }
    const candidate = path.resolve(config.liveWorkspaceRoot, cleaned);
    if (!isInsideOrEqual(candidate, config.liveWorkspaceRoot)) {
      return { ok: false, reason: 'blocked' };
    }
    const rp = await realpathWithPercentFallback(candidate);
    if (!rp.ok) return rp;
    if (!isInsideOrEqual(rp.realPath, config.liveWorkspaceRoot)) {
      return { ok: false, reason: 'blocked' };
    }
    const stat = await fs.stat(rp.realPath).catch(() => null);
    if (!stat) return { ok: false, reason: 'not_found' };
    return {
      ok: true,
      resolved: {
        realPath: rp.realPath,
        scope: 'workspace',
        canonicalSourcePath: toPosixPath(path.relative(config.liveWorkspaceRoot, rp.realPath)),
        containmentRoot: config.liveWorkspaceRoot,
        isFile: stat.isFile(),
        isDirectory: stat.isDirectory(),
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
      },
    };
  }

  const rp = await realpathWithPercentFallback(cleaned);
  if (!rp.ok) return rp;
  const realPath = rp.realPath;
  const stat = await fs.stat(realPath).catch(() => null);
  if (!stat) return { ok: false, reason: 'not_found' };

  const baseMeta = {
    realPath,
    isFile: stat.isFile(),
    isDirectory: stat.isDirectory(),
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
  };

  if (config.liveWorkspaceRoot && isInsideOrEqual(realPath, config.liveWorkspaceRoot)) {
    return {
      ok: true,
      resolved: {
        ...baseMeta,
        scope: 'workspace',
        canonicalSourcePath: toPosixPath(path.relative(config.liveWorkspaceRoot, realPath)),
        containmentRoot: config.liveWorkspaceRoot,
      },
    };
  }

  if (config.legacyArtifactFilesDir && isStrictlyInside(realPath, config.legacyArtifactFilesDir)) {
    return {
      ok: true,
      resolved: {
        ...baseMeta,
        scope: 'legacy_artifact_files',
        canonicalSourcePath: `.izzy-artifacts/${toPosixPath(path.relative(config.legacyArtifactFilesDir, realPath))}`,
        containmentRoot: config.legacyArtifactFilesDir,
      },
    };
  }

  if (config.izzyHomeReal && isInsideOrEqual(realPath, config.izzyHomeReal)) {
    return { ok: false, reason: 'blocked' };
  }

  const matchedProviderRoot = config.providerDataRoots.find((root) =>
    isStrictlyInside(realPath, root),
  );
  if (matchedProviderRoot) {
    if (isSensitiveProviderDataPath(realPath, matchedProviderRoot)) {
      return { ok: false, reason: 'blocked' };
    }
    return {
      ok: true,
      resolved: {
        ...baseMeta,
        scope: 'provider',
        canonicalSourcePath: toPosixPath(realPath),
        containmentRoot: matchedProviderRoot,
      },
    };
  }

  const matchedTempRoot = config.tempRoots.find((root) => isStrictlyInside(realPath, root));
  if (matchedTempRoot) {
    return {
      ok: true,
      resolved: {
        ...baseMeta,
        scope: 'temp',
        canonicalSourcePath: toPosixPath(realPath),
        containmentRoot: matchedTempRoot,
      },
    };
  }

  if (config.homeReal && isInsideOrEqual(realPath, config.homeReal)) {
    if (realPath !== config.homeReal && isSensitiveUserSpacePath(realPath, config.homeReal)) {
      return { ok: false, reason: 'blocked' };
    }
    const matchedProject = config.knownProjectRoots.find((root) => isInsideOrEqual(realPath, root));
    const containmentRoot =
      matchedProject ?? (stat.isDirectory() ? realPath : path.dirname(realPath));
    return {
      ok: true,
      resolved: {
        ...baseMeta,
        scope: 'user_space',
        canonicalSourcePath: toPosixPath(realPath),
        containmentRoot,
      },
    };
  }

  return { ok: false, reason: 'blocked' };
}
