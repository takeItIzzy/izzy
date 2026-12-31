import { describe, expect, it } from 'vitest';
import type { Turn } from '@izzy/shared';
import {
  computeAutoScrollTarget,
  computeTurnScrollTop,
  isLayoutShrinkClamp,
  resolveSummaryAnchorItemId,
  resolveUserScrollTransition,
  shouldFollowBottomOnResize,
  shouldShowScrollToBottom,
} from '../chatScrollLogic';

function makeTurn(items: Turn['items'], status: Turn['status'] = 'running'): Turn {
  return {
    id: 'trn_scroll',
    sessionId: 'ses_scroll',
    seq: 1,
    userText: 'hi',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status,
    items,
    createdAt: 100,
  };
}

describe('shouldShowScrollToBottom', () => {
  it('stays hidden within 48px of the bottom and shows beyond 48px', () => {
    expect(shouldShowScrollToBottom(1000, 500, 500)).toBe(false);
    expect(shouldShowScrollToBottom(1000, 452, 500)).toBe(false);
    expect(shouldShowScrollToBottom(1000, 451, 500)).toBe(true);
  });
});

describe('resolveSummaryAnchorItemId', () => {
  it('returns null when turn is missing, empty, or ends with execution items/errors', () => {
    expect(resolveSummaryAnchorItemId(undefined)).toBeNull();
    expect(resolveSummaryAnchorItemId(makeTurn([]))).toBeNull();
    expect(
      resolveSummaryAnchorItemId(
        makeTurn([
          { id: 'a1', seq: 1, type: 'assistant_text', text: 'intermediate note' },
          {
            id: 't1',
            seq: 2,
            type: 'tool_call',
            tool: { id: 'tc1', name: 'read_file', summary: 'read', status: 'running' },
          },
        ]),
      ),
    ).toBeNull();
    expect(
      resolveSummaryAnchorItemId(
        makeTurn([{ id: 'r1', seq: 1, type: 'reasoning', text: 'thinking' }]),
      ),
    ).toBeNull();
    expect(
      resolveSummaryAnchorItemId(
        makeTurn([
          { id: 'a1', seq: 1, type: 'assistant_text', text: 'partial' },
          { id: 'e1', seq: 2, type: 'error', message: 'boom' },
        ]),
      ),
    ).toBeNull();
  });

  it('returns the earliest non-empty assistant_text in a contiguous trailing summary run', () => {
    expect(
      resolveSummaryAnchorItemId(
        makeTurn([
          {
            id: 't1',
            seq: 1,
            type: 'tool_call',
            tool: { id: 'tc1', name: 'read_file', summary: 'read', status: 'done' },
          },
          { id: 'a_empty', seq: 2, type: 'assistant_text', text: '   ' },
          { id: 'a_first', seq: 3, type: 'assistant_text', text: '第一段总结' },
          { id: 'art1', seq: 4, type: 'artifact_ref', artifactId: 'art_1' },
          { id: 'a_second', seq: 5, type: 'assistant_text', text: '第二段总结' },
          { id: 'tsk1', seq: 6, type: 'task_ref', taskId: 'tsk_1', action: 'updated' },
          { id: 'wfr1', seq: 7, type: 'workflow_run_ref', runId: 'wfr_1' },
          { id: 'sr1', seq: 8, type: 'session_ref', sessionId: 'ses_2' },
        ]),
      ),
    ).toBe('a_first');
  });
});

describe('computeAutoScrollTarget', () => {
  it('never overrides manual scroll mode', () => {
    expect(
      computeAutoScrollTarget({
        mode: 'manual',
        scrollHeight: 2000,
        clientHeight: 600,
        summaryAnchorTop: 900,
        applySummaryCap: true,
      }),
    ).toEqual({ nextScrollTop: null, nextMode: 'manual' });
  });

  it('follows bottom when summary cap is inactive or anchor is missing', () => {
    expect(
      computeAutoScrollTarget({
        mode: 'summary-top-locked',
        scrollHeight: 2000,
        clientHeight: 600,
        summaryAnchorTop: null,
        applySummaryCap: false,
      }),
    ).toEqual({ nextScrollTop: 1400, nextMode: 'follow-bottom' });
  });

  it('follows bottom while short summary fits, then locks at summaryAnchorTop - 20 when long', () => {
    expect(
      computeAutoScrollTarget({
        mode: 'follow-bottom',
        scrollHeight: 1200,
        clientHeight: 600,
        summaryAnchorTop: 800,
        applySummaryCap: true,
      }),
    ).toEqual({ nextScrollTop: 600, nextMode: 'follow-bottom' });

    expect(
      computeAutoScrollTarget({
        mode: 'follow-bottom',
        scrollHeight: 2200,
        clientHeight: 600,
        summaryAnchorTop: 800,
        applySummaryCap: true,
      }),
    ).toEqual({ nextScrollTop: 780, nextMode: 'summary-top-locked' });
  });
});

describe('isLayoutShrinkClamp', () => {
  it('returns true only when scrollHeight shrinks and scrollTop clamps upward or stays put', () => {
    expect(
      isLayoutShrinkClamp({
        prevScrollHeight: 4000,
        prevScrollTop: 3400,
        scrollHeight: 1600,
        scrollTop: 1000,
      }),
    ).toBe(true);
    expect(
      isLayoutShrinkClamp({
        prevScrollHeight: 4000,
        prevScrollTop: 780,
        scrollHeight: 1600,
        scrollTop: 780,
      }),
    ).toBe(true);
    expect(
      isLayoutShrinkClamp({
        prevScrollHeight: 4000,
        prevScrollTop: 780,
        scrollHeight: 4000,
        scrollTop: 600,
      }),
    ).toBe(false);
    expect(
      isLayoutShrinkClamp({
        prevScrollHeight: 1600,
        prevScrollTop: 780,
        scrollHeight: 2200,
        scrollTop: 780,
      }),
    ).toBe(false);
    expect(
      isLayoutShrinkClamp({
        prevScrollHeight: 4000,
        prevScrollTop: 780,
        scrollHeight: 3000,
        scrollTop: 900,
      }),
    ).toBe(false);
  });
});

describe('resolveUserScrollTransition', () => {
  it('does not bypass summary cap when barely overflowing while scrollTop stays at the cap', () => {
    expect(
      resolveUserScrollTransition({
        currentMode: 'summary-top-locked',
        scrollTop: 780,
        scrollHeight: 1410,
        clientHeight: 600,
        summaryCapTop: 780,
      }),
    ).toEqual({ nextMode: 'summary-top-locked', shouldBypassSummaryCap: false });
  });

  it('bypasses summary cap only after scrolling past capTop to the bottom', () => {
    expect(
      resolveUserScrollTransition({
        currentMode: 'summary-top-locked',
        scrollTop: 810,
        scrollHeight: 1420,
        clientHeight: 600,
        summaryCapTop: 780,
      }),
    ).toEqual({ nextMode: 'follow-bottom', shouldBypassSummaryCap: true });
  });

  it('switches to manual when scrolling above summaryCapTop', () => {
    expect(
      resolveUserScrollTransition({
        currentMode: 'summary-top-locked',
        scrollTop: 500,
        scrollHeight: 2200,
        clientHeight: 600,
        summaryCapTop: 780,
      }),
    ).toEqual({ nextMode: 'manual', shouldBypassSummaryCap: false });
  });
});

describe('shouldFollowBottomOnResize', () => {
  it('follows bottom only in follow-bottom mode when not smooth scrolling', () => {
    expect(shouldFollowBottomOnResize({ mode: 'follow-bottom', isSmoothScrolling: false })).toBe(
      true,
    );
    expect(shouldFollowBottomOnResize({ mode: 'follow-bottom', isSmoothScrolling: true })).toBe(
      false,
    );
    expect(shouldFollowBottomOnResize({ mode: 'manual', isSmoothScrolling: false })).toBe(false);
    expect(
      shouldFollowBottomOnResize({ mode: 'summary-top-locked', isSmoothScrolling: false }),
    ).toBe(false);
  });
});

describe('computeTurnScrollTop', () => {
  it('computes direct scroll offset with default 20px top margin and clamps at 0', () => {
    expect(computeTurnScrollTop({ scrollTop: 500, containerTop: 100, targetTop: 420 })).toBe(800);
    expect(
      computeTurnScrollTop({
        scrollTop: 500,
        containerTop: 100,
        targetTop: 420,
        scrollMarginTop: 12,
      }),
    ).toBe(808);
    expect(computeTurnScrollTop({ scrollTop: 10, containerTop: 100, targetTop: 80 })).toBe(0);
  });
});
