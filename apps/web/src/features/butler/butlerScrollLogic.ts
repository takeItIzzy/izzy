import { isLayoutShrinkClamp } from '@/features/chat/chatScrollLogic';
import { areButlerScrollAnchorsEqual, type ButlerScrollAnchor } from '@/store/butlerStore';

export { areButlerScrollAnchorsEqual, type ButlerScrollAnchor };

export type ButlerScrollMode = 'follow-bottom' | 'manual';

export const BUTLER_PIN_BOTTOM_THRESHOLD_PX = 48;
export const BUTLER_SHOW_BOTTOM_BTN_THRESHOLD_PX = 180;
export const BUTLER_UNREAD_DIVIDER_TOP_OFFSET_PX = 16;
export const BUTLER_ANCHOR_MIN_VISIBLE_PX = 8;

export function isWithinButlerBottomPin(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
): boolean {
  return scrollHeight - scrollTop - clientHeight <= BUTLER_PIN_BOTTOM_THRESHOLD_PX;
}

export function shouldShowButlerScrollToBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
): boolean {
  return scrollHeight - scrollTop - clientHeight > BUTLER_SHOW_BOTTOM_BTN_THRESHOLD_PX;
}

export function computeUnreadDividerScrollTop(input: {
  readonly scrollTop: number;
  readonly containerTop: number;
  readonly dividerTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly topOffsetPx?: number;
}): { readonly scrollTop: number; readonly mode: ButlerScrollMode } {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  const offsetInContent = input.scrollTop + (input.dividerTop - input.containerTop);
  const topOffset = input.topOffsetPx ?? BUTLER_UNREAD_DIVIDER_TOP_OFFSET_PX;
  const desired = Math.max(0, Math.round(offsetInContent - topOffset));
  const clamped = Math.min(desired, maxScrollTop);
  return {
    scrollTop: clamped,
    mode: isWithinButlerBottomPin(input.scrollHeight, clamped, input.clientHeight)
      ? 'follow-bottom'
      : 'manual',
  };
}

export function computeRestoredAnchorScrollTop(input: {
  readonly anchor: ButlerScrollAnchor | null;
  readonly scrollTop: number;
  readonly containerTop: number;
  readonly entryTop: number | null;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}): { readonly scrollTop: number; readonly mode: ButlerScrollMode } {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  if (!input.anchor || input.anchor.mode === 'bottom' || input.entryTop === null) {
    return { scrollTop: maxScrollTop, mode: 'follow-bottom' };
  }
  const entryOffsetInContent = input.scrollTop + (input.entryTop - input.containerTop);
  const desired = Math.round(entryOffsetInContent - input.anchor.offsetInViewport);
  const clamped = Math.min(Math.max(0, desired), maxScrollTop);
  return {
    scrollTop: clamped,
    mode: isWithinButlerBottomPin(input.scrollHeight, clamped, input.clientHeight)
      ? 'follow-bottom'
      : 'manual',
  };
}

export interface ButlerVisibleEntryRect {
  readonly entryId: string;
  readonly top: number;
  readonly bottom: number;
}

export function selectButlerVisibleAnchor(input: {
  readonly mode: ButlerScrollMode;
  readonly scrollHeight: number;
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly containerTop: number;
  readonly entries: readonly ButlerVisibleEntryRect[];
}): ButlerScrollAnchor | null {
  if (input.entries.length === 0) return null;
  if (
    input.mode === 'follow-bottom' ||
    isWithinButlerBottomPin(input.scrollHeight, input.scrollTop, input.clientHeight)
  ) {
    return { mode: 'bottom' };
  }
  const cutoff = input.containerTop + BUTLER_ANCHOR_MIN_VISIBLE_PX;
  const chosen =
    input.entries.find((entry) => entry.bottom > cutoff) ??
    input.entries[input.entries.length - 1]!;
  return {
    mode: 'entry',
    entryId: chosen.entryId,
    offsetInViewport: Math.round(chosen.top - input.containerTop),
  };
}

export function shouldFollowNewUserEntry(input: {
  readonly prevLastUserEntryId: string | null;
  readonly nextLastUserEntryId: string | null;
  readonly nextLastUserEntrySeq: number;
  readonly prevMaxEntrySeq: number;
}): boolean {
  return (
    input.nextLastUserEntryId !== null &&
    input.nextLastUserEntryId !== input.prevLastUserEntryId &&
    input.nextLastUserEntrySeq > input.prevMaxEntrySeq
  );
}

export function resolveButlerScrollTransition(input: {
  readonly currentMode: ButlerScrollMode;
  readonly smoothScrolling: boolean;
  readonly expectedScrollTop: number | null;
  readonly prevScrollTop: number;
  readonly prevScrollHeight: number;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}): {
  readonly nextMode: ButlerScrollMode;
  readonly nextSmoothScrolling: boolean;
  readonly clearExpected: boolean;
  readonly isUserScroll: boolean;
  readonly showScrollBottom: boolean;
} {
  const showScrollBottom = shouldShowButlerScrollToBottom(
    input.scrollHeight,
    input.scrollTop,
    input.clientHeight,
  );

  if (
    input.expectedScrollTop !== null &&
    Math.abs(input.scrollTop - input.expectedScrollTop) <= 2
  ) {
    return {
      nextMode: input.currentMode,
      nextSmoothScrolling: input.smoothScrolling,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom,
    };
  }

  if (
    isLayoutShrinkClamp({
      prevScrollHeight: input.prevScrollHeight,
      prevScrollTop: input.prevScrollTop,
      scrollHeight: input.scrollHeight,
      scrollTop: input.scrollTop,
    })
  ) {
    return {
      nextMode: input.currentMode,
      nextSmoothScrolling: input.smoothScrolling,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom,
    };
  }

  if (input.smoothScrolling) {
    const reachedBottom = isWithinButlerBottomPin(
      input.scrollHeight,
      input.scrollTop,
      input.clientHeight,
    );
    return {
      nextMode: 'follow-bottom',
      nextSmoothScrolling: !reachedBottom,
      clearExpected: true,
      isUserScroll: false,
      showScrollBottom,
    };
  }

  const nearBottom = isWithinButlerBottomPin(
    input.scrollHeight,
    input.scrollTop,
    input.clientHeight,
  );
  return {
    nextMode: nearBottom ? 'follow-bottom' : 'manual',
    nextSmoothScrolling: false,
    clearExpected: true,
    isUserScroll: true,
    showScrollBottom,
  };
}
