import type {
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  ResolveLocalPathRequest,
  Workspace,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import {
  canOpenLocalPath,
  canRevealInFinder,
  openLocalPath,
  revealInFinder,
} from '@/api/desktopBridge';
import { normalizeLocalTargetPath } from '@/components/patterns/markdown/markdownMediaTypes';
import { notifyToast } from '@/components/patterns/notifyToast';

export const ARCHIVED_SOURCE_HINT = '原文件已归档，仅保留产物快照';

export interface LocalDisplayPathInfo {
  readonly displayPath?: string;
  readonly archivedHint?: string;
}

/**
 * Resolves the live execution root for relative workspace paths.
 * For git workspaces, returns null whenever the worktree is inactive so paths are never
 * mistakenly joined onto the main repository directory.
 */
export function resolveActiveWorkspaceExecRoot(workspace: Workspace | undefined): string | null {
  if (!workspace) return null;
  if (workspace.kind === 'git') {
    return workspace.worktreeState === 'active' && workspace.worktreePath
      ? workspace.worktreePath.replace(/\/+$/, '')
      : null;
  }
  return workspace.sourcePath ? workspace.sourcePath.replace(/\/+$/, '') : null;
}

export function resolveArtifactDisplayPath(
  artifact: ArtifactMeta,
  workspace: Workspace | undefined,
): LocalDisplayPathInfo {
  const sourcePath = artifact.sourcePath;
  if (!sourcePath) return {};
  if (sourcePath.startsWith('/') || sourcePath.startsWith('.izzy-artifacts/')) {
    return { displayPath: sourcePath };
  }
  const execRoot = resolveActiveWorkspaceExecRoot(workspace);
  if (execRoot) {
    return { displayPath: `${execRoot}/${sourcePath}` };
  }
  return {
    displayPath: sourcePath,
    archivedHint: ARCHIVED_SOURCE_HINT,
  };
}

export function resolveTargetDisplayPath(
  rawTarget: string,
  workspace: Workspace | undefined,
): LocalDisplayPathInfo {
  const normalized = normalizeLocalTargetPath(rawTarget);
  if (!normalized) return {};
  if (normalized.startsWith('/') || normalized === '~' || normalized.startsWith('~/')) {
    return { displayPath: normalized };
  }
  const execRoot = resolveActiveWorkspaceExecRoot(workspace);
  if (execRoot) {
    return { displayPath: `${execRoot}/${normalized}` };
  }
  return {
    displayPath: normalized,
    archivedHint: ARCHIVED_SOURCE_HINT,
  };
}

async function executeReveal(workspaceId: string, request: ResolveLocalPathRequest): Promise<void> {
  if (!canRevealInFinder()) return;
  try {
    const res = await daemonClient.resolveLocalPath(workspaceId, request);
    if (res.status === 'missing') {
      notifyToast('warning', '文件已不存在');
      return;
    }
    if (res.status === 'blocked') {
      notifyToast('warning', '该路径受安全限制，无法访问');
      return;
    }
    const ok = await revealInFinder(res.filePath);
    if (!ok) {
      notifyToast('error', '无法在 Finder 中打开该文件');
      return;
    }
    if (res.status === 'snapshot_fallback') {
      notifyToast('info', '原文件已不存在，已在 Finder 中定位到产物快照');
    }
  } catch {
    notifyToast('error', '无法在 Finder 中打开该文件');
  }
}

export function revealArtifactInFinder(
  workspaceId: string,
  artifactId: string,
  versionId?: string,
): Promise<void> {
  return executeReveal(workspaceId, {
    kind: 'artifact',
    artifactId,
    ...(versionId ? { versionId } : {}),
  });
}

export function revealLocalTargetInFinder(workspaceId: string, rawTarget: string): Promise<void> {
  return executeReveal(workspaceId, {
    kind: 'target',
    rawTarget,
  });
}

export async function openLocalTarget(
  workspaceId: string,
  rawTarget: string,
  onOpenPreview: (workspaceId: string, preview: LocalFilePreviewDescriptor) => void,
): Promise<void> {
  try {
    const res = await daemonClient.resolveLocalPath(workspaceId, {
      kind: 'target',
      rawTarget,
    });
    if (res.status === 'missing') {
      notifyToast('warning', '文件已不存在');
      return;
    }
    if (res.status === 'blocked') {
      notifyToast('warning', '该路径受安全限制，无法访问');
      return;
    }
    if (res.status !== 'source') return;
    if (res.preview) {
      onOpenPreview(workspaceId, res.preview);
      return;
    }
    if (!canOpenLocalPath()) {
      notifyToast('info', '仅支持在桌面端打开此文件');
      return;
    }
    const ok = await openLocalPath(res.filePath);
    if (!ok) {
      notifyToast('error', '无法打开该文件');
    }
  } catch {
    notifyToast('error', '无法打开该文件');
  }
}
