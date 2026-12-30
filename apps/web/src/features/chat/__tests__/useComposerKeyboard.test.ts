import { describe, expect, it } from 'vitest';
import {
  COMPOSER_BLOCKING_OVERLAY_SELECTOR,
  COMPOSER_INTERACTIVE_TARGET_SELECTOR,
  EDITABLE_ANCESTOR_SELECTOR,
  MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR,
  SIDECHAT_OVERLAY_OPEN_SELECTOR,
  canFocusMainComposer,
  computeComposerKeyAction,
  isComposerWindowTargetBlocked,
  isFocusHeldOutsideMainComposer,
  type ComposerDocumentLike,
  type ComposerKeyContext,
  type ComposerTargetLike,
} from '../useComposerKeyboard';

function keyCtx(overrides: Partial<ComposerKeyContext> = {}): ComposerKeyContext {
  return {
    key: 'Enter',
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    repeat: false,
    defaultPrevented: false,
    canSubmit: true,
    canEnqueue: false,
    isBlocked: false,
    ...overrides,
  };
}

function makeTarget(opts: {
  tagName?: string;
  isContentEditable?: boolean;
  matches?: readonly string[];
}): ComposerTargetLike {
  const matchSet = new Set(opts.matches ?? []);
  return {
    tagName: opts.tagName,
    isContentEditable: opts.isContentEditable,
    closest: (selector: string) => (matchSet.has(selector) ? {} : null),
  };
}

function makeDoc(opts?: {
  overlays?: readonly string[];
  sideChatOverlayOpen?: boolean;
  body?: ComposerTargetLike;
  documentElement?: ComposerTargetLike;
  activeElement?: ComposerTargetLike | null;
}): ComposerDocumentLike {
  const overlaySet = new Set(opts?.overlays ?? []);
  return {
    body: opts?.body,
    documentElement: opts?.documentElement,
    activeElement: opts?.activeElement ?? null,
    querySelector: (selector: string) => {
      if (selector === COMPOSER_BLOCKING_OVERLAY_SELECTOR) {
        return overlaySet.size > 0 ? {} : null;
      }
      if (selector === SIDECHAT_OVERLAY_OPEN_SELECTOR) {
        return opts?.sideChatOverlayOpen ? {} : null;
      }
      return null;
    },
  };
}

describe('computeComposerKeyAction', () => {
  it('sends on plain Enter and enqueues on Cmd/Ctrl+Enter when running', () => {
    expect(computeComposerKeyAction(keyCtx())).toBe('send');
    expect(computeComposerKeyAction(keyCtx({ metaKey: true, canEnqueue: true }))).toBe('enqueue');
    expect(computeComposerKeyAction(keyCtx({ ctrlKey: true, canEnqueue: true }))).toBe('enqueue');
    expect(computeComposerKeyAction(keyCtx({ metaKey: true, canEnqueue: false }))).toBe('send');
    expect(computeComposerKeyAction(keyCtx({ ctrlKey: true, canEnqueue: false }))).toBe('send');
  });

  it('ignores Shift+Enter, Alt+Enter, IME, repeat, defaultPrevented, blocked, and non-submit states', () => {
    expect(computeComposerKeyAction(keyCtx({ shiftKey: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ shiftKey: true, metaKey: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ altKey: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ key: 'Space' }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ isComposing: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ keyCode: 229 }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ repeat: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ defaultPrevented: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ isBlocked: true }))).toBe('none');
    expect(computeComposerKeyAction(keyCtx({ canSubmit: false, canEnqueue: false }))).toBe('none');
  });
});

describe('isComposerWindowTargetBlocked', () => {
  it('blocks when any overlay is open and allows when none are open', () => {
    const body = makeTarget({ tagName: 'BODY' });
    const overlayNames = [
      'role="dialog"',
      'role="alertdialog"',
      'role="menu"',
      'role="listbox"',
      'data-slot="popover-content"][data-state="open"]',
      'data-slot="select-content"][data-state="open"]',
      'data-slot="context-menu-content"][data-state="open"]',
      'data-selection-toolbar="true"',
    ];
    for (const overlay of overlayNames) {
      expect(COMPOSER_BLOCKING_OVERLAY_SELECTOR).toContain(overlay);
      expect(
        isComposerWindowTargetBlocked({
          target: body,
          doc: makeDoc({ body, overlays: [overlay] }),
          scope: 'main',
        }),
      ).toBe(true);
    }

    expect(
      isComposerWindowTargetBlocked({
        target: body,
        doc: makeDoc({ body }),
        scope: 'main',
      }),
    ).toBe(false);
  });

  it('blocks editable and interactive targets', () => {
    const doc = makeDoc();
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'INPUT' }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'TEXTAREA' }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'SELECT' }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'DIV', isContentEditable: true }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'SPAN', matches: [EDITABLE_ANCESTOR_SELECTOR] }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'BUTTON', matches: [COMPOSER_INTERACTIVE_TARGET_SELECTOR] }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: makeTarget({ tagName: 'DIV', matches: [COMPOSER_INTERACTIVE_TARGET_SELECTOR] }),
        doc,
        scope: 'main',
      }),
    ).toBe(true);
  });

  it('keeps main and sidechat scopes mutually exclusive across split and overlay layouts', () => {
    const body = makeTarget({ tagName: 'BODY' });
    const mainTarget = makeTarget({ tagName: 'DIV' });
    const excludedRegionTarget = makeTarget({
      tagName: 'DIV',
      matches: [MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR],
    });
    const sideChatTarget = makeTarget({
      tagName: 'DIV',
      matches: [MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR, '[data-tab-sidechat="true"]'],
    });

    const splitDoc = makeDoc({ body, sideChatOverlayOpen: false });
    expect(isComposerWindowTargetBlocked({ target: body, doc: splitDoc, scope: 'main' })).toBe(
      false,
    );
    expect(isComposerWindowTargetBlocked({ target: body, doc: splitDoc, scope: 'sidechat' })).toBe(
      true,
    );
    expect(
      isComposerWindowTargetBlocked({ target: mainTarget, doc: splitDoc, scope: 'main' }),
    ).toBe(false);
    expect(
      isComposerWindowTargetBlocked({ target: mainTarget, doc: splitDoc, scope: 'sidechat' }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({ target: sideChatTarget, doc: splitDoc, scope: 'main' }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({ target: sideChatTarget, doc: splitDoc, scope: 'sidechat' }),
    ).toBe(false);
    expect(
      isComposerWindowTargetBlocked({
        target: excludedRegionTarget,
        doc: splitDoc,
        scope: 'main',
      }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({
        target: excludedRegionTarget,
        doc: splitDoc,
        scope: 'sidechat',
      }),
    ).toBe(true);

    const overlayDoc = makeDoc({ body, sideChatOverlayOpen: true });
    expect(isComposerWindowTargetBlocked({ target: body, doc: overlayDoc, scope: 'main' })).toBe(
      true,
    );
    expect(
      isComposerWindowTargetBlocked({ target: body, doc: overlayDoc, scope: 'sidechat' }),
    ).toBe(false);
    expect(
      isComposerWindowTargetBlocked({ target: mainTarget, doc: overlayDoc, scope: 'main' }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({ target: mainTarget, doc: overlayDoc, scope: 'sidechat' }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({ target: sideChatTarget, doc: overlayDoc, scope: 'main' }),
    ).toBe(true);
    expect(
      isComposerWindowTargetBlocked({ target: sideChatTarget, doc: overlayDoc, scope: 'sidechat' }),
    ).toBe(false);
  });
});

describe('canFocusMainComposer and isFocusHeldOutsideMainComposer', () => {
  const baseFocus = {
    isArchived: false,
    mainView: 'workspace' as const,
    mainPaneHidden: false,
    hasPendingUserInput: false,
    hasBlockingOverlay: false,
    hasActiveAnnotationPopover: false,
    isSideChatOverlayOpen: false,
    isFocusHeldElsewhere: false,
  };

  it('allows refocus on non-draft active threads when focus is neutral or inside main chat', () => {
    expect(isFocusHeldOutsideMainComposer(null)).toBe(false);
    expect(isFocusHeldOutsideMainComposer(makeTarget({ tagName: 'BODY' }))).toBe(false);
    expect(isFocusHeldOutsideMainComposer(makeTarget({ tagName: 'BUTTON' }))).toBe(false);
    expect(
      isFocusHeldOutsideMainComposer(
        makeTarget({
          tagName: 'DIV',
          isContentEditable: true,
          matches: ['[data-composer-input="true"]'],
        }),
      ),
    ).toBe(false);
    expect(canFocusMainComposer(baseFocus)).toBe(true);
  });

  it('blocks refocus when focus is held in sidechat, right drawer, sidebar, or another editable field', () => {
    expect(
      isFocusHeldOutsideMainComposer(
        makeTarget({ tagName: 'DIV', matches: [MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR] }),
      ),
    ).toBe(true);
    expect(isFocusHeldOutsideMainComposer(makeTarget({ tagName: 'INPUT' }))).toBe(true);
    expect(isFocusHeldOutsideMainComposer(makeTarget({ tagName: 'TEXTAREA' }))).toBe(true);
    expect(
      isFocusHeldOutsideMainComposer(
        makeTarget({ tagName: 'DIV', matches: [EDITABLE_ANCESTOR_SELECTOR] }),
      ),
    ).toBe(true);

    expect(canFocusMainComposer({ ...baseFocus, isArchived: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, mainView: 'tasks' })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, mainPaneHidden: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, hasPendingUserInput: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, hasBlockingOverlay: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, hasActiveAnnotationPopover: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, isSideChatOverlayOpen: true })).toBe(false);
    expect(canFocusMainComposer({ ...baseFocus, isFocusHeldElsewhere: true })).toBe(false);
  });
});
