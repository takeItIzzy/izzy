import type { TurnCollapsedTraceSummary, TurnItem, TurnStatus } from '@izzy/shared';

export type TraceItem = Extract<TurnItem, { type: 'reasoning' | 'tool_call' }>;

export type TurnSegment =
  | { readonly kind: 'trace'; readonly items: TraceItem[]; readonly key: string }
  | { readonly kind: 'item'; readonly item: Exclude<TurnItem, TraceItem>; readonly key: string };

export interface PartitionedTurnSegments {
  readonly segments: readonly TurnSegment[];
  readonly collapsedProcessSegments: readonly TurnSegment[];
  readonly visibleSegments: readonly TurnSegment[];
  readonly processStepCount: number;
  readonly processHasError: boolean;
  readonly hasLazyCollapsedTrace: boolean;
  readonly lazyCollapsedOnlyTrace: boolean;
}

/**
 * Groups consecutive reasoning/tool_call items into trace segments while keeping
 * assistant text, artifact refs, steers, and errors as standalone item segments.
 */
export function buildTurnSegments(items: readonly TurnItem[]): TurnSegment[] {
  const segments: TurnSegment[] = [];
  for (const item of items) {
    if (item.type === 'reasoning' || item.type === 'tool_call') {
      const last = segments[segments.length - 1];
      if (last && last.kind === 'trace') {
        last.items.push(item);
      } else {
        segments.push({ kind: 'trace', items: [item], key: item.id });
      }
    } else {
      segments.push({ kind: 'item', item, key: item.id });
    }
  }
  return segments;
}

/**
 * On completed turns that include a final non-empty assistant report, folds all earlier
 * execution traces and intermediate assistant commentary into collapsedProcessSegments.
 */
export function partitionTurnSegments(
  items: readonly TurnItem[],
  status: TurnStatus,
  collapsedTrace?: TurnCollapsedTraceSummary,
): PartitionedTurnSegments {
  const segments = buildTurnSegments(items);
  if (status !== 'completed') {
    return {
      segments,
      collapsedProcessSegments: [],
      visibleSegments: segments,
      processStepCount: 0,
      processHasError: false,
      hasLazyCollapsedTrace: false,
      lazyCollapsedOnlyTrace: false,
    };
  }

  if (collapsedTrace && collapsedTrace.stepCount + collapsedTrace.intermediateAssistantCount > 0) {
    return {
      segments,
      collapsedProcessSegments: [],
      visibleSegments: segments,
      processStepCount: collapsedTrace.stepCount,
      processHasError: collapsedTrace.hasError,
      hasLazyCollapsedTrace: true,
      lazyCollapsedOnlyTrace: collapsedTrace.onlyTrace,
    };
  }

  let lastAssistantIdx = -1;
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]!;
    if (
      seg.kind === 'item' &&
      seg.item.type === 'assistant_text' &&
      seg.item.text.trim().length > 0
    ) {
      lastAssistantIdx = i;
      break;
    }
  }

  if (lastAssistantIdx === -1) {
    return {
      segments,
      collapsedProcessSegments: [],
      visibleSegments: segments,
      processStepCount: 0,
      processHasError: false,
      hasLazyCollapsedTrace: false,
      lazyCollapsedOnlyTrace: false,
    };
  }

  const collapsedProcessSegments: TurnSegment[] = [];
  const visibleSegments: TurnSegment[] = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.kind === 'trace') {
      collapsedProcessSegments.push(seg);
      continue;
    }
    if (seg.item.type === 'assistant_text' && i < lastAssistantIdx) {
      collapsedProcessSegments.push(seg);
      continue;
    }
    if (seg.item.type === 'user_input' && i < lastAssistantIdx) {
      collapsedProcessSegments.push(seg);
      continue;
    }
    visibleSegments.push(seg);
  }

  let toolCount = 0;
  let reasoningCount = 0;
  let userInputCount = 0;
  let processHasError = false;
  for (const seg of collapsedProcessSegments) {
    if (seg.kind !== 'trace') {
      if (seg.item.type === 'user_input') {
        userInputCount += 1;
        if (seg.item.status === 'interrupted') processHasError = true;
      }
      continue;
    }
    for (const item of seg.items) {
      if (item.type === 'tool_call') {
        toolCount += 1;
        if (item.tool.status === 'error') processHasError = true;
      } else {
        reasoningCount += 1;
      }
    }
  }

  const primarySteps = toolCount + userInputCount;
  return {
    segments,
    collapsedProcessSegments,
    visibleSegments,
    processStepCount: primarySteps > 0 ? primarySteps : reasoningCount,
    processHasError,
    hasLazyCollapsedTrace: false,
    lazyCollapsedOnlyTrace: false,
  };
}
