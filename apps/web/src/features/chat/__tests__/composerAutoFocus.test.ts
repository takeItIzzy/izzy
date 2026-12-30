import { describe, expect, it, vi } from 'vitest';
import { canAutoFocusSideChatComposer } from '@/features/sidechat/SideChatComposer';
import { requestMainComposerFocus, subscribeMainComposerFocus } from '../composerFocusSignal';
import { canAutoFocusDraftComposer } from '../useComposerController';

describe('canAutoFocusDraftComposer', () => {
  const base = {
    isCenteredDraft: true,
    isArchived: false,
    mainView: 'workspace' as const,
    sideChatOpen: false,
    hasPendingUserInput: false,
    hasBlockingOverlay: false,
  };

  it('allows autofocus on active centered draft screens (new workspace, new session, empty task workspace)', () => {
    expect(canAutoFocusDraftComposer(base)).toBe(true);
  });

  it('blocks autofocus on non-draft existing conversations', () => {
    expect(canAutoFocusDraftComposer({ ...base, isCenteredDraft: false })).toBe(false);
  });

  it('blocks autofocus on archived workspaces', () => {
    expect(canAutoFocusDraftComposer({ ...base, isArchived: true })).toBe(false);
  });

  it('blocks autofocus when viewing tasks board', () => {
    expect(canAutoFocusDraftComposer({ ...base, mainView: 'tasks' })).toBe(false);
  });

  it('blocks autofocus when side chat drawer is open', () => {
    expect(canAutoFocusDraftComposer({ ...base, sideChatOpen: true })).toBe(false);
  });

  it('blocks autofocus when a pending user input dock is active', () => {
    expect(canAutoFocusDraftComposer({ ...base, hasPendingUserInput: true })).toBe(false);
  });

  it('blocks autofocus when a modal or lightbox overlay is open', () => {
    expect(canAutoFocusDraftComposer({ ...base, hasBlockingOverlay: true })).toBe(false);
  });
});

describe('canAutoFocusSideChatComposer', () => {
  it('allows autofocus when side chat is open and unblocked', () => {
    expect(
      canAutoFocusSideChatComposer({
        sideChatOpen: true,
        hasPendingUserInput: false,
        hasBlockingOverlay: false,
      }),
    ).toBe(true);
  });

  it('blocks autofocus when side chat is closed', () => {
    expect(
      canAutoFocusSideChatComposer({
        sideChatOpen: false,
        hasPendingUserInput: false,
        hasBlockingOverlay: false,
      }),
    ).toBe(false);
  });

  it('blocks autofocus when pending user input or overlay is active', () => {
    expect(
      canAutoFocusSideChatComposer({
        sideChatOpen: true,
        hasPendingUserInput: true,
        hasBlockingOverlay: false,
      }),
    ).toBe(false);
    expect(
      canAutoFocusSideChatComposer({
        sideChatOpen: true,
        hasPendingUserInput: false,
        hasBlockingOverlay: true,
      }),
    ).toBe(false);
  });
});

describe('composerFocusSignal', () => {
  it('notifies subscribed listeners with draft-only by default and supports any mode', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMainComposerFocus(listener);

    requestMainComposerFocus();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith('draft-only');

    requestMainComposerFocus('any');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith('any');

    unsubscribe();
    requestMainComposerFocus('any');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
