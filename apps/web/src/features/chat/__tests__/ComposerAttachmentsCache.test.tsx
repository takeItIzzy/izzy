import { renderToStaticMarkup } from 'react-dom/server';
import type { FileAttachment, Session, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import type { PendingAttachment } from '@/lib/attachments';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { Composer } from '../Composer';

function makeWorkspace(): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'WS 1',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/ws_1',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(id: string): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function makePending(id: string, name: string): PendingAttachment {
  return {
    id,
    file: new File([new Uint8Array([1, 2, 3])], name, { type: 'text/plain' }),
    kind: 'file',
    name,
    mimeType: 'text/plain',
    sizeBytes: 3,
  };
}

function makeRestored(id: string, name: string): FileAttachment {
  return {
    id,
    workspaceId: 'ws_1',
    name,
    mimeType: 'text/plain',
    kind: 'file',
    sizeBytes: 12,
    localPath: `/tmp/attachments/${id}`,
    assetUrl: `/api/attachments/${id}/raw`,
  };
}

describe('Composer cached attachments rendering', () => {
  const initialState = useWorkbenchStore.getState();

  afterEach(() => {
    useWorkbenchStore.setState(initialState, true);
  });

  it('displays each session cached pending and restored attachments independently when switching activeSessionIdByWorkspace', () => {
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: makeWorkspace() },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: makeSession('ses_1'), ses_2: makeSession('ses_2') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1', 'ses_2'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
      composerPendingAttachmentsByKey: {
        ses_1: [makePending('p_1', 'alpha-pending.txt')],
        ses_2: [makePending('p_2', 'beta-pending.txt')],
      },
      composerRestoredAttachmentsByKey: {
        ses_1: [makeRestored('r_1', 'alpha-restored.txt')],
        ses_2: [makeRestored('r_2', 'beta-restored.txt')],
      },
    });

    const ses1Html = renderToStaticMarkup(<Composer />);
    expect(ses1Html).toContain('alpha-pending.txt');
    expect(ses1Html).toContain('alpha-restored.txt');
    expect(ses1Html).not.toContain('beta-pending.txt');
    expect(ses1Html).not.toContain('beta-restored.txt');

    useWorkbenchStore.setState({ activeSessionIdByWorkspace: { ws_1: 'ses_2' } });
    const ses2Html = renderToStaticMarkup(<Composer />);
    expect(ses2Html).toContain('beta-pending.txt');
    expect(ses2Html).toContain('beta-restored.txt');
    expect(ses2Html).not.toContain('alpha-pending.txt');
    expect(ses2Html).not.toContain('alpha-restored.txt');

    useWorkbenchStore.setState({ activeSessionIdByWorkspace: { ws_1: 'ses_1' } });
    const backToSes1Html = renderToStaticMarkup(<Composer />);
    expect(backToSes1Html).toContain('alpha-pending.txt');
    expect(backToSes1Html).toContain('alpha-restored.txt');
  });
});
