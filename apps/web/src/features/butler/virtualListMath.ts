export interface VirtualLayoutItem {
  readonly key: string;
  readonly estimatedHeight?: number;
}

export interface VirtualLayout {
  readonly offsets: number[];
  readonly sizes: number[];
  readonly totalHeight: number;
}

export function buildVirtualLayout(
  items: readonly VirtualLayoutItem[],
  heightsByKey: ReadonlyMap<string, number>,
  estimateHeight: (item: VirtualLayoutItem) => number,
  gap: number,
): VirtualLayout {
  const count = items.length;
  if (count === 0) {
    return { offsets: [], sizes: [], totalHeight: 0 };
  }
  const offsets: number[] = [];
  const sizes: number[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const item = items[i]!;
    const measured = heightsByKey.get(item.key);
    const size = measured !== undefined && measured > 0 ? measured : estimateHeight(item);
    offsets.push(cursor);
    sizes.push(size);
    cursor += size + (i < count - 1 ? gap : 0);
  }
  return { offsets, sizes, totalHeight: cursor };
}

/** O(log N) binary search for visible index range [startIndex, endIndex] inclusive. */
export function computeVisibleRange(
  offsets: readonly number[],
  sizes: readonly number[],
  scrollTop: number,
  viewportHeight: number,
  overscan: number,
): { readonly startIndex: number; readonly endIndex: number } {
  const count = offsets.length;
  if (count === 0) {
    return { startIndex: 0, endIndex: -1 };
  }
  const viewBottom = scrollTop + Math.max(0, viewportHeight);

  // First index whose bottom edge >= scrollTop
  let lo = 0;
  let hi = count - 1;
  let firstVisible = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const bottom = offsets[mid]! + sizes[mid]!;
    if (bottom >= scrollTop) {
      firstVisible = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  // Last index whose top edge <= viewBottom
  lo = firstVisible;
  hi = count - 1;
  let lastVisible = firstVisible;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid]! <= viewBottom) {
      lastVisible = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return {
    startIndex: Math.max(0, firstVisible - overscan),
    endIndex: Math.min(count - 1, lastVisible + overscan),
  };
}

export function computePrependScrollTop(
  prevAnchorOffsetInViewport: number,
  nextAnchorTop: number,
): number {
  return Math.max(0, nextAnchorTop - prevAnchorOffsetInViewport);
}

export const LOAD_OLDER_THRESHOLD_PX = 240;
export const FOLLOW_BOTTOM_THRESHOLD_PX = 96;
export const SHOW_BOTTOM_BTN_THRESHOLD_PX = 180;

export interface ButlerScrollMetricsInput {
  readonly followBottom: boolean;
  readonly smoothScrolling: boolean;
  readonly programmaticScrollTop: number | null;
  readonly prevScrollTop: number;
  readonly prevScrollHeight: number;
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface ButlerScrollMetricsResult {
  readonly nextFollowBottom: boolean;
  readonly nextSmoothScrolling: boolean;
  readonly nextProgrammaticScrollTop: number | null;
  readonly showScrollBottom: boolean;
  readonly shouldRepinToBottom: boolean;
  readonly shouldCheckLoadOlder: boolean;
}

export function resolveButlerScrollMetrics(
  input: ButlerScrollMetricsInput,
): ButlerScrollMetricsResult {
  const distanceFromBottom = Math.max(0, input.scrollHeight - input.scrollTop - input.clientHeight);
  if (input.smoothScrolling) {
    return {
      nextFollowBottom: true,
      nextSmoothScrolling: distanceFromBottom > FOLLOW_BOTTOM_THRESHOLD_PX,
      nextProgrammaticScrollTop: null,
      showScrollBottom: false,
      shouldRepinToBottom: false,
      shouldCheckLoadOlder: false,
    };
  }
  if (
    input.programmaticScrollTop !== null &&
    Math.abs(input.scrollTop - input.programmaticScrollTop) <= 2
  ) {
    const shouldRepin = input.followBottom && distanceFromBottom > 1;
    return {
      nextFollowBottom: input.followBottom,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: shouldRepin ? false : distanceFromBottom > SHOW_BOTTOM_BTN_THRESHOLD_PX,
      shouldRepinToBottom: shouldRepin,
      shouldCheckLoadOlder: false,
    };
  }
  const shrinkAmount = input.prevScrollHeight - input.scrollHeight;
  const isShrinkClamp =
    input.prevScrollHeight > 0 &&
    shrinkAmount > 1 &&
    input.scrollTop <= input.prevScrollTop &&
    (distanceFromBottom <= 2 || input.prevScrollTop - input.scrollTop <= shrinkAmount + 2);
  if (isShrinkClamp) {
    const shouldRepin = input.followBottom && distanceFromBottom > 1;
    return {
      nextFollowBottom: input.followBottom,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: shouldRepin ? false : distanceFromBottom > SHOW_BOTTOM_BTN_THRESHOLD_PX,
      shouldRepinToBottom: shouldRepin,
      shouldCheckLoadOlder: false,
    };
  }
  const isHeightGrowthOnly =
    input.followBottom &&
    input.prevScrollHeight > 0 &&
    input.scrollHeight > input.prevScrollHeight + 1 &&
    Math.abs(input.scrollTop - input.prevScrollTop) <= 1;
  if (isHeightGrowthOnly) {
    return {
      nextFollowBottom: true,
      nextSmoothScrolling: false,
      nextProgrammaticScrollTop: null,
      showScrollBottom: false,
      shouldRepinToBottom: distanceFromBottom > 1,
      shouldCheckLoadOlder: false,
    };
  }
  return {
    nextFollowBottom: distanceFromBottom <= FOLLOW_BOTTOM_THRESHOLD_PX,
    nextSmoothScrolling: false,
    nextProgrammaticScrollTop: null,
    showScrollBottom: distanceFromBottom > SHOW_BOTTOM_BTN_THRESHOLD_PX,
    shouldRepinToBottom: false,
    shouldCheckLoadOlder: input.scrollTop < LOAD_OLDER_THRESHOLD_PX,
  };
}
