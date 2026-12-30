import { describe, expect, it } from 'vitest';
import {
  ApiErrorCodeSchema,
  CancelWorkspaceSetupRequestSchema,
  CancelWorkspaceSetupResponseSchema,
  ServerWsEventSchema,
  WorkspaceSetupStageSchema,
  WorkspaceSetupStageStatusSchema,
} from '../index';

describe('@izzy/shared workspace setup contracts', () => {
  it('validates WorkspaceSetupStage & status literals and rejects unknown values', () => {
    for (const stage of ['lru_evict', 'worktree_create', 'scratch_dir', 'session_connect']) {
      expect(WorkspaceSetupStageSchema.parse(stage)).toBe(stage);
    }
    expect(() => WorkspaceSetupStageSchema.parse('directory')).toThrow();

    for (const status of ['running', 'done', 'error']) {
      expect(WorkspaceSetupStageStatusSchema.parse(status)).toBe(status);
    }
    expect(() => WorkspaceSetupStageStatusSchema.parse('canceling')).toThrow();
  });

  it('validates CancelWorkspaceSetup HTTP contracts & ApiErrorCodeSchema', () => {
    expect(ApiErrorCodeSchema.parse('WORKSPACE_SETUP_CANCELLED')).toBe(
      'WORKSPACE_SETUP_CANCELLED',
    );
    expect(ApiErrorCodeSchema.parse('WORKSPACE_SETUP_COMMITTED')).toBe(
      'WORKSPACE_SETUP_COMMITTED',
    );

    expect(CancelWorkspaceSetupRequestSchema.parse({})).toEqual({});
    expect(CancelWorkspaceSetupRequestSchema.parse({ removeDirectoryId: 'dir_123' })).toEqual({
      removeDirectoryId: 'dir_123',
    });
    expect(() => CancelWorkspaceSetupRequestSchema.parse({ removeDirectoryId: '   ' })).toThrow();

    const res = CancelWorkspaceSetupResponseSchema.parse({
      cancelled: true,
      workspaceId: 'ws_1',
      removedDirectoryId: 'dir_1',
    });
    expect(res.cancelled).toBe(true);
    expect(() =>
      CancelWorkspaceSetupResponseSchema.parse({ cancelled: false, workspaceId: 'ws_1' }),
    ).toThrow();
  });

  it('validates workspace_setup_progress and workspace_deleted WS events', () => {
    const progress = ServerWsEventSchema.parse({
      eventSeq: 12,
      type: 'workspace_setup_progress',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      stage: 'worktree_create',
      status: 'running',
      detail: 'origin/main',
      ts: 1730000000000,
    });
    expect(progress.type).toBe('workspace_setup_progress');

    expect(() =>
      ServerWsEventSchema.parse({
        eventSeq: 12,
        type: 'workspace_setup_progress',
        workspaceId: '',
        sessionId: 'ses_1',
        stage: 'worktree_create',
        status: 'running',
        ts: 1730000000000,
      }),
    ).toThrow();

    const deleted = ServerWsEventSchema.parse({
      eventSeq: 13,
      type: 'workspace_deleted',
      workspaceId: 'ws_1',
      removedDirectoryId: 'dir_1',
    });
    expect(deleted.type).toBe('workspace_deleted');
  });

  it('validates directory_upserted and directory_deleted WS events', () => {
    const upserted = ServerWsEventSchema.parse({
      eventSeq: 14,
      type: 'directory_upserted',
      directory: {
        id: 'dir_1',
        name: 'izzy',
        path: '/Users/dev/izzy',
        kind: 'git',
        repoRoot: '/Users/dev/izzy',
        defaultRef: 'main',
        collapsed: false,
        createdAt: 1730000000000,
      },
    });
    expect(upserted.type).toBe('directory_upserted');
    if (upserted.type === 'directory_upserted') {
      expect(upserted.directory.id).toBe('dir_1');
    }

    const deleted = ServerWsEventSchema.parse({
      eventSeq: 15,
      type: 'directory_deleted',
      directoryId: 'dir_1',
    });
    expect(deleted.type).toBe('directory_deleted');

    expect(() =>
      ServerWsEventSchema.parse({
        eventSeq: 16,
        type: 'directory_deleted',
        directoryId: '   ',
      }),
    ).toThrow();
  });
});
