import type { TurnItem } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { partitionTurnSegments } from '../turnSegments';

function reason(id: string, seq: number, text = 'thinking'): TurnItem {
  return { id, seq, type: 'reasoning', text, durationMs: 25 };
}

function tool(id: string, seq: number, status: 'running' | 'done' | 'error' = 'done'): TurnItem {
  return {
    id,
    seq,
    type: 'tool_call',
    tool: { id, name: 'read', summary: `File ${id}`, status },
  };
}

function msg(id: string, seq: number, text: string): TurnItem {
  return { id, seq, type: 'assistant_text', text };
}

describe('partitionTurnSegments', () => {
  it('keeps running, interrupted, and failed turns uncollapsed', () => {
    const items: TurnItem[] = [
      reason('r1', 1),
      tool('t1', 2),
      msg('m1', 3, 'Working note'),
      tool('t2', 4),
      msg('m2', 5, 'Partial answer'),
    ];

    for (const status of ['running', 'interrupted', 'failed'] as const) {
      const res = partitionTurnSegments(items, status);
      expect(res.collapsedProcessSegments).toHaveLength(0);
      expect(res.visibleSegments).toEqual(res.segments);
    }
  });

  it('folds intermediate traces and narration into collapsedProcessSegments above final report', () => {
    const items: TurnItem[] = [
      reason('r1', 1),
      tool('t1', 2),
      msg('m1', 3, 'Let me check more files.'),
      tool('t2', 4),
      tool('t3', 5, 'error'),
      msg('m2', 6, '# Final Architecture Report'),
    ];

    const res = partitionTurnSegments(items, 'completed');
    expect(res.collapsedProcessSegments).toHaveLength(3);
    expect(res.visibleSegments).toHaveLength(1);
    expect(res.visibleSegments[0]).toMatchObject({
      kind: 'item',
      item: { id: 'm2', type: 'assistant_text', text: '# Final Architecture Report' },
    });
    expect(res.processStepCount).toBe(3);
    expect(res.processHasError).toBe(true);
  });

  it('keeps deliverable artifact cards and steers visible alongside final report', () => {
    const items: TurnItem[] = [
      reason('r1', 1),
      tool('t1', 2),
      { id: 'ref1', seq: 3, type: 'artifact_ref', artifactId: 'art_1' },
      { id: 'st1', seq: 4, type: 'user_steer', text: 'focus', attachments: [] },
      msg('m1', 5, 'Summary ready'),
    ];

    const res = partitionTurnSegments(items, 'completed');
    expect(res.collapsedProcessSegments).toHaveLength(1);
    expect(res.collapsedProcessSegments[0]?.kind).toBe('trace');
    expect(res.visibleSegments.map((s) => s.key)).toEqual(['ref1', 'st1', 'm1']);
  });

  it('does not fold when a turn has no trace/intermediate narration or lacks a final report', () => {
    const textOnly = partitionTurnSegments([msg('m1', 1, 'Direct reply')], 'completed');
    expect(textOnly.collapsedProcessSegments).toHaveLength(0);
    expect(textOnly.visibleSegments).toHaveLength(1);

    const noReport = partitionTurnSegments([reason('r1', 1), tool('t1', 2)], 'completed');
    expect(noReport.collapsedProcessSegments).toHaveLength(0);
    expect(noReport.visibleSegments).toHaveLength(1);
  });

  it('keeps user_input inline while running and folds into collapsedProcessSegments before final report', () => {
    const userInput: TurnItem = {
      id: 'ui_1',
      seq: 2,
      type: 'user_input',
      requestId: 'req_1',
      origin: 'codex_request_user_input',
      questions: [
        {
          id: 'q1',
          question: '选择数据库',
          kind: 'single_select',
          required: true,
          allowCustomInput: true,
          options: [{ id: 'pg', label: 'PostgreSQL' }],
        },
      ],
      answers: { q1: { selectedOptionIds: ['pg'], customText: '' } },
      status: 'answered',
      resolvedAt: 500,
    };

    const items: TurnItem[] = [tool('t1', 1), userInput, msg('m1', 3, 'Done using PG')];
    const running = partitionTurnSegments(items, 'running');
    expect(running.collapsedProcessSegments).toHaveLength(0);
    expect(running.visibleSegments.map((s) => s.key)).toEqual(['t1', 'ui_1', 'm1']);

    const completed = partitionTurnSegments(items, 'completed');
    expect(completed.collapsedProcessSegments.map((s) => s.key)).toEqual(['t1', 'ui_1']);
    expect(completed.visibleSegments.map((s) => s.key)).toEqual(['m1']);
    expect(completed.processStepCount).toBe(2);
  });
});
