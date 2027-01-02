import { renderToStaticMarkup } from 'react-dom/server';
import type { Session, Turn, Workspace } from '@izzy/shared';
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

import { ShikiCodeBlock } from '@/components/patterns/markdown/ShikiCodeBlock';
import { MobileChatStream } from '@/features/mobile/chat/MobileChatStream';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ChatView } from '../ChatView';

const initialState = useWorkbenchStore.getState();

function makeTurn(sessionId: string, seq: number): Turn {
  return {
    id: `trn_${seq}`,
    sessionId,
    seq,
    userText: `msg ${seq}`,
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'completed',
    items: [{ id: `a_${seq}`, seq: 1, type: 'assistant_text', text: `reply ${seq}` }],
    createdAt: seq * 100,
    completedAt: seq * 100 + 10,
  };
}

function assertTurnsNotDeferred(html: string): void {
  const turnTags = new Map<string, string>();
  for (const m of html.matchAll(/<div[^>]*data-turn-id="(trn_\d+)"[^>]*>/g)) {
    if (!m[0].includes('data-annotatable=')) {
      turnTags.set(m[1]!, m[0]);
    }
  }
  for (const turnId of ['trn_1', 'trn_2', 'trn_3', 'trn_4']) {
    const tag = turnTags.get(turnId);
    expect(tag).toBeDefined();
    expect(tag).not.toContain('[content-visibility:auto]');
    expect(tag).not.toContain('[contain-intrinsic-size:');
  }
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('Phase 3 render optimizations', () => {
  it('does not apply content-visibility:auto to chat turn wrappers on desktop or mobile', () => {
    const ws: Workspace = {
      id: 'ws_cv',
      directoryId: null,
      primarySessionId: 'ses_cv',
      activeSessionId: 'ses_cv',
      title: 'CV WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: '',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    };
    const ses: Session = {
      id: 'ses_cv',
      workspaceId: 'ws_cv',
      kind: 'primary',
      title: 'CV Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'idle',
      turnCount: 4,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    };
    const turns = [1, 2, 3, 4].map((seq) => makeTurn('ses_cv', seq));

    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { [ses.id]: ses },
      primarySessionIdsByWorkspace: { [ws.id]: [ses.id] },
      activeSessionIdByWorkspace: { [ws.id]: ses.id },
      turnsBySession: { [ses.id]: turns },
    });

    const desktopHtml = renderToStaticMarkup(<ChatView />);
    const desktopScrollerTag =
      desktopHtml.match(/<div[^>]*data-chat-scroll="true"[^>]*>/)?.[0] ?? '';
    expect(desktopScrollerTag).toContain('overflow-x-hidden');
    expect(desktopScrollerTag).toContain('overflow-y-auto');
    expect(desktopScrollerTag).toContain('py-5');
    assertTurnsNotDeferred(desktopHtml);

    const insetHtml = renderToStaticMarkup(<ChatView topOverlayInset />);
    const insetScrollerTag = insetHtml.match(/<div[^>]*data-chat-scroll="true"[^>]*>/)?.[0] ?? '';
    expect(insetScrollerTag).toContain('pt-14 pb-5');
    assertTurnsNotDeferred(
      renderToStaticMarkup(
        <MobileChatStream
          workspaceId={ws.id}
          sessionId={ses.id}
          turns={turns}
          onOpenSideChat={() => {}}
        />,
      ),
    );
  });

  it('renders plain pre/code fallback in ShikiCodeBlock before async highlighter resolves', () => {
    const html = renderToStaticMarkup(
      <ShikiCodeBlock code="const answer = 42;" lang="ts" theme="light" />,
    );
    expect(html).toContain('<pre');
    expect(html).toContain('<code>const answer = 42;</code>');
    expect(html).not.toContain('shiki');
  });
});
