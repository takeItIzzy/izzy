import { useEffect, useRef } from 'react';
import { resolveActiveMainSessionId, type WorkbenchState } from '@/store/storeTypes';
import type { MainView } from '@/store/taskStoreTypes';
import type { MainComposerFocusMode } from './composerFocusSignal';

export const COMPOSER_BLOCKING_OVERLAY_SELECTOR = [
  '[role="dialog"]:not([data-state="closed"])',
  '[role="alertdialog"]:not([data-state="closed"])',
  '[role="menu"]:not([data-state="closed"])',
  '[role="listbox"]:not([data-state="closed"])',
  '[data-slot="popover-content"][data-state="open"]',
  '[data-slot="select-content"][data-state="open"]',
  '[data-slot="context-menu-content"][data-state="open"]',
  '[data-selection-toolbar="true"]',
].join(', ');

export const COMPOSER_INTERACTIVE_TARGET_SELECTOR = [
  'button',
  'a',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="combobox"]',
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="treeitem"]',
].join(', ');

export const MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR =
  '[data-tab-sidechat="true"], [data-drawer-shell="right"], [data-sidebar-shell="left"]';

export const SIDECHAT_OVERLAY_OPEN_SELECTOR =
  '[data-tab-sidechat="true"][data-state="open"][data-overlay="true"]';

export const EDITABLE_ANCESTOR_SELECTOR =
  '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

export type ComposerKeyCommand = 'none' | 'send' | 'enqueue';

export interface ComposerKeyContext {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  readonly canSubmit: boolean;
  readonly canEnqueue: boolean;
  readonly isBlocked: boolean;
}

export interface ComposerTargetLike {
  readonly tagName?: string;
  readonly isContentEditable?: boolean;
  readonly closest?: (selector: string) => unknown;
}

export interface ComposerDocumentLike {
  readonly body?: unknown;
  readonly documentElement?: unknown;
  readonly activeElement?: unknown;
  readonly querySelector: (selector: string) => unknown;
}

export interface UseComposerKeyboardOptions {
  readonly enabled: boolean;
  readonly canSubmit: boolean;
  readonly canEnqueue: boolean;
  readonly scope: 'main' | 'sidechat';
  readonly onSend: () => void;
  readonly onEnqueue: () => void;
}

function isEditableComposerTarget(target: ComposerTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest?.(EDITABLE_ANCESTOR_SELECTOR));
}

export function computeComposerKeyAction(ctx: ComposerKeyContext): ComposerKeyCommand {
  if (
    ctx.isComposing ||
    ctx.keyCode === 229 ||
    ctx.repeat ||
    ctx.defaultPrevented ||
    ctx.isBlocked
  ) {
    return 'none';
  }
  if (ctx.key !== 'Enter' || ctx.shiftKey || ctx.altKey) {
    return 'none';
  }
  if ((ctx.metaKey || ctx.ctrlKey) && ctx.canEnqueue) {
    return 'enqueue';
  }
  if (ctx.canSubmit) {
    return 'send';
  }
  return 'none';
}

export function isComposerWindowTargetBlocked(opts: {
  readonly target: ComposerTargetLike | null;
  readonly doc: ComposerDocumentLike;
  readonly scope: 'main' | 'sidechat';
}): boolean {
  const { target, doc, scope } = opts;
  if (doc.querySelector(COMPOSER_BLOCKING_OVERLAY_SELECTOR) !== null) {
    return true;
  }
  if (isEditableComposerTarget(target)) {
    return true;
  }
  if (target?.closest?.(COMPOSER_INTERACTIVE_TARGET_SELECTOR)) {
    return true;
  }

  const isSideChatOverlayOpen = doc.querySelector(SIDECHAT_OVERLAY_OPEN_SELECTOR) !== null;
  const rawTarget: unknown = target;
  const isBodyOrDocument =
    rawTarget === null ||
    rawTarget === doc ||
    rawTarget === doc.body ||
    rawTarget === doc.documentElement;

  if (scope === 'main') {
    return (
      isSideChatOverlayOpen || Boolean(target?.closest?.(MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR))
    );
  }

  if (target?.closest?.('[data-tab-sidechat="true"]')) {
    return false;
  }
  return !(isSideChatOverlayOpen && isBodyOrDocument);
}

export function canAutoFocusDraftComposer(opts: {
  readonly isCenteredDraft: boolean;
  readonly isArchived: boolean;
  readonly mainView: MainView;
  readonly sideChatOpen: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasBlockingOverlay: boolean;
}): boolean {
  return (
    opts.isCenteredDraft &&
    !opts.isArchived &&
    opts.mainView === 'workspace' &&
    !opts.sideChatOpen &&
    !opts.hasPendingUserInput &&
    !opts.hasBlockingOverlay
  );
}

export function isFocusHeldOutsideMainComposer(
  activeElement: ComposerTargetLike | null | undefined,
): boolean {
  if (!activeElement) return false;
  if (activeElement.closest?.(MAIN_COMPOSER_EXCLUDED_REGION_SELECTOR)) {
    return true;
  }
  if (
    isEditableComposerTarget(activeElement) &&
    !activeElement.closest?.('[data-composer-input="true"]')
  ) {
    return true;
  }
  return false;
}

export function canFocusMainComposer(opts: {
  readonly isArchived: boolean;
  readonly mainView: MainView;
  readonly mainPaneHidden: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasBlockingOverlay: boolean;
  readonly hasActiveAnnotationPopover: boolean;
  readonly isSideChatOverlayOpen: boolean;
  readonly isFocusHeldElsewhere: boolean;
}): boolean {
  return (
    !opts.isArchived &&
    opts.mainView === 'workspace' &&
    !opts.mainPaneHidden &&
    !opts.hasPendingUserInput &&
    !opts.hasBlockingOverlay &&
    !opts.hasActiveAnnotationPopover &&
    !opts.isSideChatOverlayOpen &&
    !opts.isFocusHeldElsewhere
  );
}

export function canFocusMainComposerFromStore(
  s: WorkbenchState,
  mode: MainComposerFocusMode,
  doc?: ComposerDocumentLike,
): boolean {
  const currentWs = s.activeWorkspaceId ? s.workspacesById[s.activeWorkspaceId] : undefined;
  const currentMainSessionId = resolveActiveMainSessionId({
    workspaceId: s.activeWorkspaceId,
    workspacesById: s.workspacesById,
    sessionsById: s.sessionsById,
    primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
    workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
  });
  const currentSession = currentMainSessionId ? s.sessionsById[currentMainSessionId] : undefined;
  const currentLoadedTurns = currentSession ? s.turnsBySession[currentSession.id] : undefined;
  const currentTurnCount = currentSession
    ? Math.max(currentSession.turnCount, currentLoadedTurns?.length ?? 0)
    : 0;
  const currentProviderLocked = Boolean(
    currentSession && (currentSession.providerLocked || currentTurnCount > 0),
  );
  const currentIsCenteredDraft = !currentWs || !currentSession || !currentProviderLocked;
  const sideChatOpen = Boolean(
    currentMainSessionId && s.sideChatOpenBySession[currentMainSessionId],
  );
  const hasPendingUserInput = Boolean(
    currentMainSessionId && s.pendingUserInputsBySession[currentMainSessionId],
  );
  const mainPaneHidden = s.rightDrawerMode !== 'closed' && s.mainPaneCollapsed;
  const hasBlockingOverlay =
    s.dirtyArchiveConflict !== null ||
    s.pendingDirtyLru !== null ||
    s.pendingDeleteTaskId !== null ||
    s.lightboxArtifact !== null;

  if (mode === 'draft-only') {
    return (
      !mainPaneHidden &&
      canAutoFocusDraftComposer({
        isCenteredDraft: currentIsCenteredDraft,
        isArchived: currentWs?.status === 'archived',
        mainView: s.mainView,
        sideChatOpen,
        hasPendingUserInput,
        hasBlockingOverlay,
      })
    );
  }

  const hasDomOverlay = Boolean(doc?.querySelector(COMPOSER_BLOCKING_OVERLAY_SELECTOR));
  const isSideChatOverlayOpen = Boolean(doc?.querySelector(SIDECHAT_OVERLAY_OPEN_SELECTOR));
  const isFocusHeldElsewhere = isFocusHeldOutsideMainComposer(
    doc?.activeElement as ComposerTargetLike | null | undefined,
  );

  return canFocusMainComposer({
    isArchived: currentWs?.status === 'archived',
    mainView: s.mainView,
    mainPaneHidden,
    hasPendingUserInput,
    hasBlockingOverlay: hasBlockingOverlay || hasDomOverlay,
    hasActiveAnnotationPopover: s.activeAnnotationPopover !== null,
    isSideChatOverlayOpen,
    isFocusHeldElsewhere,
  });
}

export function useComposerKeyboard(opts: UseComposerKeyboardOptions): void {
  const optsRef = useRef(opts);

  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    if (!opts.enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const current = optsRef.current;
      if (!current.enabled) return;
      const isBlocked = isComposerWindowTargetBlocked({
        target: e.target as ComposerTargetLike | null,
        doc: document,
        scope: current.scope,
      });
      const command = computeComposerKeyAction({
        key: e.key,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        repeat: e.repeat,
        defaultPrevented: e.defaultPrevented,
        canSubmit: current.canSubmit,
        canEnqueue: current.canEnqueue,
        isBlocked,
      });
      if (command === 'none') return;
      e.preventDefault();
      if (command === 'enqueue') {
        current.onEnqueue();
      } else {
        current.onSend();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opts.enabled]);
}
