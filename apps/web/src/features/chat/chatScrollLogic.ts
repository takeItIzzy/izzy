import type { Turn } from '@izzy/shared';

export type AutoScrollMode = 'follow-bottom' | 'summary-top-locked' | 'manual';

export const PIN_BOTTOM_THRESHOLD_PX = 48;
export const SUMMARY_TOP_OFFSET_PX = 20;

export function shouldShowScrollToBottom(
  scrollHeight: number,
  scrollTop: number,
  clientHeight: number,
): boolean {
  return scrollHeight - scrollTop - clientHeight > PIN_BOTTOM_THRESHOLD_PX;
}

/**
 * Resolves the item id of the earliest non-empty assistant_text in the trailing summary run.
 * Returns null while execution items (reasoning, tool_call, user_input, user_steer, error) are at the tail.
 */
export function resolveSummaryAnchorItemId(turn: Turn | undefined): string | null {
  if (!turn || turn.items.length === 0) return null;

  let anchorId: string | null = null;
  for (let i = turn.items.length - 1; i >= 0; i -= 1) {
    const item = turn.items[i]!;
    if (
      item.type === 'artifact_ref' ||
      item.type === 'task_ref' ||
      item.type === 'workflow_run_ref' ||
      item.type === 'session_ref'
    ) {
      continue;
    }
    if (item.type === 'assistant_text') {
      if (item.text.trim().length > 0) {
        anchorId = item.id;
      }
      continue;
    }
    break;
  }

  return anchorId;
}

export function computeAutoScrollTarget(input: {
  readonly mode: AutoScrollMode;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly summaryAnchorTop: number | null;
  readonly applySummaryCap: boolean;
}): {
  readonly nextScrollTop: number | null;
  readonly nextMode: AutoScrollMode;
} {
  if (input.mode === 'manual') {
    return { nextScrollTop: null, nextMode: 'manual' };
  }

  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  if (input.applySummaryCap && input.summaryAnchorTop !== null) {
    const capTop = Math.max(0, Math.round(input.summaryAnchorTop - SUMMARY_TOP_OFFSET_PX));
    if (maxScrollTop > capTop) {
      return { nextScrollTop: capTop, nextMode: 'summary-top-locked' };
    }
    return { nextScrollTop: maxScrollTop, nextMode: 'follow-bottom' };
  }

  return { nextScrollTop: maxScrollTop, nextMode: 'follow-bottom' };
}

/**
 * Detects browser-initiated scrollTop clamping triggered when content height shrinks
 * (e.g., ProcessDisclosure collapsing on turn completion).
 */
export function isLayoutShrinkClamp(input: {
  readonly prevScrollHeight: number;
  readonly prevScrollTop: number;
  readonly scrollHeight: number;
  readonly scrollTop: number;
}): boolean {
  return (
    input.prevScrollHeight > 0 &&
    input.scrollHeight < input.prevScrollHeight - 1 &&
    input.scrollTop <= input.prevScrollTop
  );
}

/**
 * Resolves the next scroll mode and whether an active summary cap should be bypassed
 * after a genuine scroll event.
 */
export function resolveUserScrollTransition(input: {
  readonly currentMode: AutoScrollMode;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly summaryCapTop: number | null;
}): {
  readonly nextMode: AutoScrollMode;
  readonly shouldBypassSummaryCap: boolean;
} {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  const distanceFromBottom = input.scrollHeight - input.scrollTop - input.clientHeight;
  const hasActiveCap = input.summaryCapTop !== null && maxScrollTop > input.summaryCapTop;

  if (hasActiveCap) {
    if (
      distanceFromBottom <= PIN_BOTTOM_THRESHOLD_PX &&
      input.scrollTop > input.summaryCapTop + 4
    ) {
      return { nextMode: 'follow-bottom', shouldBypassSummaryCap: true };
    }
    if (
      input.currentMode === 'summary-top-locked' &&
      Math.abs(input.scrollTop - input.summaryCapTop) <= 4
    ) {
      return { nextMode: 'summary-top-locked', shouldBypassSummaryCap: false };
    }
    return { nextMode: 'manual', shouldBypassSummaryCap: false };
  }

  if (distanceFromBottom <= PIN_BOTTOM_THRESHOLD_PX) {
    return { nextMode: 'follow-bottom', shouldBypassSummaryCap: false };
  }
  return { nextMode: 'manual', shouldBypassSummaryCap: false };
}

export function shouldFollowBottomOnResize(input: {
  readonly mode: AutoScrollMode;
  readonly isSmoothScrolling: boolean;
}): boolean {
  return input.mode === 'follow-bottom' && !input.isSmoothScrolling;
}

export function computeTurnScrollTop(input: {
  readonly scrollTop: number;
  readonly containerTop: number;
  readonly targetTop: number;
  readonly scrollMarginTop?: number;
}): number {
  const margin = input.scrollMarginTop ?? SUMMARY_TOP_OFFSET_PX;
  return Math.max(0, Math.round(input.scrollTop + (input.targetTop - input.containerTop) - margin));
}
