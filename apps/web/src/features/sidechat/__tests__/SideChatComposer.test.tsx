import { renderToStaticMarkup } from 'react-dom/server';
import type { Session } from '@izzy/shared';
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

import { draftSideComposerKey } from '@/store/sideChatStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { SideChatComposer } from '../SideChatComposer';

function makeSideSession(id: string): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'side',
    parentSessionId: 'ses_p1',
    title: 'Side',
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

describe('SideChatComposer store draft binding', () => {
  const initialTexts = useWorkbenchStore.getState().composerTextBySessionKey;

  afterEach(() => {
    useWorkbenchStore.setState({ composerTextBySessionKey: initialTexts });
  });

  it('reads draft key text for new side chat and isolates text per side session', () => {
    const draftKey = draftSideComposerKey('ses_p1');
    const sideSession = makeSideSession('ses_s1');

    useWorkbenchStore.setState({
      composerTextBySessionKey: {
        [draftKey]: 'draft side prompt',
      },
    });

    const draftHtml = renderToStaticMarkup(
      <SideChatComposer
        workspaceId="ws_1"
        parentSessionId="ses_p1"
        session={undefined}
        sideChatOpen
        focusNonce={0}
        onJumpQuote={() => {}}
      />,
    );
    expect(draftHtml).toContain('draft side prompt');

    const emptySideHtml = renderToStaticMarkup(
      <SideChatComposer
        workspaceId="ws_1"
        parentSessionId="ses_p1"
        session={sideSession}
        sideChatOpen
        focusNonce={0}
        onJumpQuote={() => {}}
      />,
    );
    expect(emptySideHtml).not.toContain('draft side prompt');

    useWorkbenchStore.setState({
      composerTextBySessionKey: {
        [draftKey]: 'draft side prompt',
        ses_s1: 'existing side prompt',
      },
    });
    const populatedSideHtml = renderToStaticMarkup(
      <SideChatComposer
        workspaceId="ws_1"
        parentSessionId="ses_p1"
        session={sideSession}
        sideChatOpen
        focusNonce={0}
        onJumpQuote={() => {}}
      />,
    );
    expect(populatedSideHtml).toContain('existing side prompt');
    expect(populatedSideHtml).not.toContain('draft side prompt');
  });
});
