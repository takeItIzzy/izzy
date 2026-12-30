import type { ArtifactMeta, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveLocalPath: vi.fn(),
  canRevealInFinder: vi.fn(() => true),
  revealInFinder: vi.fn(() => Promise.resolve(true)),
  canOpenLocalPath: vi.fn(() => true),
  openLocalPath: vi.fn(() => Promise.resolve(true)),
  notifyToast: vi.fn(),
}));

vi.mock('@/api/daemonClient', () => ({
  daemonClient: {
    resolveLocalPath: mocks.resolveLocalPath,
  },
}));
vi.mock('@/api/desktopBridge', () => ({
  canRevealInFinder: mocks.canRevealInFinder,
  revealInFinder: mocks.revealInFinder,
  canOpenLocalPath: mocks.canOpenLocalPath,
  openLocalPath: mocks.openLocalPath,
}));
vi.mock('@/components/patterns/notifyToast', () => ({
  notifyToast: mocks.notifyToast,
}));

import {
  ARCHIVED_SOURCE_HINT,
  openLocalTarget,
  resolveActiveWorkspaceExecRoot,
  resolveArtifactDisplayPath,
  resolveTargetDisplayPath,
  revealArtifactInFinder,
  revealLocalTargetInFinder,
} from '../localFileActions';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    directoryId: 'dir_1',
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Demo WS',
    kind: 'git',
    status: 'active',
    sourcePath: '/repo/main',
    worktreePath: '/izzy/worktrees/ws_1',
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
    ...overrides,
  };
}

function makeArtifact(sourcePath?: string): ArtifactMeta {
  return {
    id: 'art_1',
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    kind: 'html',
    title: 'report.html',
    sourcePath,
    mimeType: 'text/html; charset=utf-8',
    sizeBytes: 100,
    rawUrl: '/api/artifacts/art_1/raw',
    createdAt: 1,
    updatedAt: 2,
  };
}

afterEach(() => {
  vi.clearAllMocks();
  mocks.canRevealInFinder.mockReturnValue(true);
  mocks.revealInFinder.mockResolvedValue(true);
  mocks.canOpenLocalPath.mockReturnValue(true);
  mocks.openLocalPath.mockResolvedValue(true);
});

describe('localFileActions display path resolution', () => {
  it('joins relative artifact and target paths onto the active git worktree only', () => {
    const activeGit = makeWorkspace();
    expect(resolveActiveWorkspaceExecRoot(activeGit)).toBe('/izzy/worktrees/ws_1');
    expect(resolveArtifactDisplayPath(makeArtifact('docs/report.html'), activeGit)).toEqual({
      displayPath: '/izzy/worktrees/ws_1/docs/report.html',
    });
    expect(resolveTargetDisplayPath('scripts/run.py#L12-L20', activeGit)).toEqual({
      displayPath: '/izzy/worktrees/ws_1/scripts/run.py',
    });
  });

  it('never joins inactive git worktree paths onto the main repo sourcePath and attaches archived hint', () => {
    for (const state of ['cleaned', 'evicted', 'none'] as const) {
      const inactiveGit = makeWorkspace({
        status: state === 'cleaned' ? 'archived' : 'active',
        worktreePath: undefined,
        worktreeState: state,
      });
      expect(resolveActiveWorkspaceExecRoot(inactiveGit)).toBeNull();
      expect(resolveArtifactDisplayPath(makeArtifact('docs/report.html'), inactiveGit)).toEqual({
        displayPath: 'docs/report.html',
        archivedHint: ARCHIVED_SOURCE_HINT,
      });
      expect(resolveTargetDisplayPath('docs/report.html', inactiveGit)).toEqual({
        displayPath: 'docs/report.html',
        archivedHint: ARCHIVED_SOURCE_HINT,
      });
    }
  });

  it('resolves dir/scratch workspaces and absolute/file:// paths directly', () => {
    const dirWs = makeWorkspace({
      kind: 'dir',
      sourcePath: '/Users/dev/project/',
      worktreePath: undefined,
      worktreeState: 'none',
    });
    expect(resolveArtifactDisplayPath(makeArtifact('notes/a.md'), dirWs)).toEqual({
      displayPath: '/Users/dev/project/notes/a.md',
    });
    expect(resolveArtifactDisplayPath(makeArtifact('/tmp/shot.png'), dirWs)).toEqual({
      displayPath: '/tmp/shot.png',
    });
    expect(resolveArtifactDisplayPath(makeArtifact('.izzy-artifacts/legacy.png'), dirWs)).toEqual({
      displayPath: '.izzy-artifacts/legacy.png',
    });
    expect(resolveTargetDisplayPath('file:///tmp/my%20file.py?foo=1#L5', dirWs)).toEqual({
      displayPath: '/tmp/my file.py',
    });
    expect(resolveTargetDisplayPath('~/Desktop/demo.html', makeWorkspace())).toEqual({
      displayPath: '~/Desktop/demo.html',
    });
    expect(resolveTargetDisplayPath('~', makeWorkspace())).toEqual({
      displayPath: '~',
    });
  });
});

describe('localFileActions Finder reveal flows', () => {
  it('opens source file silently, notifies on snapshot_fallback, and warns on missing or IPC failure', async () => {
    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: '/izzy/worktrees/ws_1/docs/report.html',
    });
    await revealArtifactInFinder('ws_1', 'art_1', 'ver_2');
    expect(mocks.resolveLocalPath).toHaveBeenCalledWith('ws_1', {
      kind: 'artifact',
      artifactId: 'art_1',
      versionId: 'ver_2',
    });
    expect(mocks.revealInFinder).toHaveBeenCalledWith('/izzy/worktrees/ws_1/docs/report.html');
    expect(mocks.notifyToast).not.toHaveBeenCalled();

    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'snapshot_fallback',
      filePath: '/izzy/artifacts/ws_1/art_1_ver_2.html',
      originalPath: 'docs/report.html',
    });
    await revealArtifactInFinder('ws_1', 'art_1');
    expect(mocks.notifyToast).toHaveBeenCalledWith(
      'info',
      '原文件已不存在，已在 Finder 中定位到产物快照',
    );

    mocks.resolveLocalPath.mockResolvedValueOnce({ status: 'missing' });
    await revealLocalTargetInFinder('ws_1', 'missing.py');
    expect(mocks.notifyToast).toHaveBeenCalledWith('warning', '文件已不存在');

    mocks.resolveLocalPath.mockResolvedValueOnce({ status: 'blocked' });
    await revealLocalTargetInFinder('ws_1', '/etc/hosts');
    expect(mocks.notifyToast).toHaveBeenCalledWith('warning', '该路径受安全限制，无法访问');

    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: '/tmp/a.py',
      entryType: 'file',
    });
    mocks.revealInFinder.mockResolvedValueOnce(false);
    await revealLocalTargetInFinder('ws_1', '/tmp/a.py');
    expect(mocks.notifyToast).toHaveBeenCalledWith('error', '无法在 Finder 中打开该文件');
  });

  it('no-ops when Finder capability is unavailable', async () => {
    mocks.canRevealInFinder.mockReturnValue(false);
    await revealArtifactInFinder('ws_1', 'art_1');
    expect(mocks.resolveLocalPath).not.toHaveBeenCalled();
  });

  it('routes previewable targets to ephemeral preview and non-previewable targets to system default app', async () => {
    const onOpenPreview = vi.fn();
    const preview = {
      kind: 'html' as const,
      title: 'ADE.html',
      filePath: '/repo/main/ADE.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 120,
      rawUrl: '/api/local-preview/lp_1/raw',
      contentUrl: '/api/local-preview/lp_1/content',
      previewUrl: '/preview/local/sig/lp_1/ADE.html',
    };

    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: preview.filePath,
      entryType: 'file',
      preview,
    });
    await openLocalTarget('ws_1', preview.filePath, onOpenPreview);
    expect(onOpenPreview).toHaveBeenCalledWith('ws_1', preview);
    expect(mocks.openLocalPath).not.toHaveBeenCalled();

    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: '/repo/main/deliveries/',
      entryType: 'directory',
    });
    await openLocalTarget('ws_1', '/repo/main/deliveries/', onOpenPreview);
    expect(mocks.openLocalPath).toHaveBeenCalledWith('/repo/main/deliveries/');

    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: '/repo/main/receipt.json',
      entryType: 'file',
    });
    mocks.openLocalPath.mockResolvedValueOnce(false);
    await openLocalTarget('ws_1', '/repo/main/receipt.json', onOpenPreview);
    expect(mocks.notifyToast).toHaveBeenCalledWith('error', '无法打开该文件');

    mocks.canOpenLocalPath.mockReturnValueOnce(false);
    mocks.resolveLocalPath.mockResolvedValueOnce({
      status: 'source',
      filePath: '/repo/main/receipt.json',
      entryType: 'file',
    });
    await openLocalTarget('ws_1', '/repo/main/receipt.json', onOpenPreview);
    expect(mocks.notifyToast).toHaveBeenCalledWith('info', '仅支持在桌面端打开此文件');

    mocks.resolveLocalPath.mockResolvedValueOnce({ status: 'blocked' });
    await openLocalTarget('ws_1', '/etc/hosts', onOpenPreview);
    expect(mocks.notifyToast).toHaveBeenCalledWith('warning', '该路径受安全限制，无法访问');

    mocks.resolveLocalPath.mockResolvedValueOnce({ status: 'missing' });
    await openLocalTarget('ws_1', 'missing.json', onOpenPreview);
    expect(mocks.notifyToast).toHaveBeenCalledWith('warning', '文件已不存在');
  });
});
