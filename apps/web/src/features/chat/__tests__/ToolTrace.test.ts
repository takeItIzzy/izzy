import type { TurnItem } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { deriveToolTraceDisplay } from '../ToolTrace';

type TraceItem = Extract<TurnItem, { type: 'reasoning' | 'tool_call' }>;

function doneTool(id: string, summary: string): TraceItem {
  return {
    id,
    seq: 1,
    type: 'tool_call',
    tool: { id, name: 'read', summary, status: 'done' },
  };
}

function runningTool(id: string, summary: string): TraceItem {
  return {
    id,
    seq: 2,
    type: 'tool_call',
    tool: { id, name: 'execute', summary, status: 'running' },
  };
}

describe('deriveToolTraceDisplay', () => {
  it('marks earlier completed trace segments as finished while turn is still running', () => {
    const res = deriveToolTraceDisplay(
      [doneTool('t1', 'Read README.md'), doneTool('t2', 'Read AGENTS.md')],
      true,
      false,
    );
    expect(res.isTraceRunning).toBe(false);
    expect(res.headline).toBe('2 步执行');
  });

  it('marks latest segment as finished once all its tools are done and reasoning is closed', () => {
    const res = deriveToolTraceDisplay(
      [
        { id: 'r1', seq: 1, type: 'reasoning', text: 'Analyzing...', durationMs: 120 },
        doneTool('t1', 'Read README.md'),
        doneTool('t2', 'Read AGENTS.md'),
      ],
      true,
      true,
    );
    expect(res.isTraceRunning).toBe(false);
    expect(res.headline).toBe('2 步执行');
  });

  it('keeps running status when a tool call is currently executing', () => {
    const res = deriveToolTraceDisplay(
      [doneTool('t1', 'Read README.md'), runningTool('t2', 'Running tests')],
      true,
      true,
    );
    expect(res.isTraceRunning).toBe(true);
    expect(res.headline).toBe('Running tests');
  });

  it('shows active reasoning on the latest segment until durationMs closes it or another segment follows', () => {
    const openReasoning: TraceItem = { id: 'r1', seq: 1, type: 'reasoning', text: 'Thinking...' };
    const active = deriveToolTraceDisplay([openReasoning], true, true);
    expect(active.isTraceRunning).toBe(true);
    expect(active.headline).toBe('思考中...');

    const closed: TraceItem = { ...openReasoning, durationMs: 42 };
    expect(deriveToolTraceDisplay([closed], true, true).isTraceRunning).toBe(false);
    expect(deriveToolTraceDisplay([openReasoning], true, false).isTraceRunning).toBe(false);
  });
});
