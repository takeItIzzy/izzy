import type { ButlerEntry, ButlerMemory } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  buildHandoffCapsule,
  compactRollingSummary,
  MAX_HANDOFF_MEMORIES_CHARS,
  MAX_HANDOFF_RECENT_CHARS,
  MAX_HANDOFF_SINGLE_ENTRY_CHARS,
  MAX_HANDOFF_WATCHES_CHARS,
  MAX_ROLLING_SUMMARY_CHARS,
  MAX_SEGMENT_ESTIMATED_CHARS,
  MAX_SEGMENT_TURNS,
  packRecentDialogue,
  shouldRolloverSegment,
} from '../butler/butlerContextBuilder';
import type { ButlerSegment } from '../butler/repos/butlerSegmentRepo';

function makeSegment(overrides: Partial<ButlerSegment> = {}): ButlerSegment {
  return {
    id: 'bseg_1',
    provider: 'antigravity',
    providerSessionId: 'ps_1',
    status: 'active',
    turnCount: 0,
    estimatedChars: 0,
    handoffFromSeq: 0,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
    ...overrides,
  };
}

describe('butlerContextBuilder rollover & handoff budgets', () => {
  it('triggers segment rollover on missing segment, provider switch, turn limit, and char budget', () => {
    expect(shouldRolloverSegment(null, 'codex')).toEqual({ rollover: true, reason: 'initial' });
    expect(shouldRolloverSegment(makeSegment(), 'antigravity')).toEqual({ rollover: false });
    expect(shouldRolloverSegment(makeSegment(), 'codex')).toEqual({
      rollover: true,
      reason: 'provider_switch',
    });
    expect(
      shouldRolloverSegment(makeSegment({ turnCount: MAX_SEGMENT_TURNS }), 'antigravity'),
    ).toEqual({ rollover: true, reason: 'turn_limit' });
    expect(
      shouldRolloverSegment(
        makeSegment({ estimatedChars: MAX_SEGMENT_ESTIMATED_CHARS }),
        'antigravity',
      ),
    ).toEqual({ rollover: true, reason: 'char_budget' });
  });

  it('compacts rolling summaries deterministically and caps length at MAX_ROLLING_SUMMARY_CHARS', () => {
    const entries: ButlerEntry[] = [];
    for (let i = 1; i <= 40; i += 1) {
      entries.push({
        id: `u_${i}`,
        seq: i * 2 - 1,
        role: 'user',
        text: `第 ${i} 个需求：${'x'.repeat(60)}`,
        createdAt: i,
      });
      entries.push({
        id: `a_${i}`,
        seq: i * 2,
        role: 'assistant',
        segmentId: 'bseg_1',
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `b_${i}`, text: `已完成第 ${i} 项：${'y'.repeat(80)}` }],
        steps: [],
        entityRefs: [{ kind: 'task', id: `tsk_${i}`, title: `任务 ${i}`, subtitle: '任务' }],
        confirmations: [],
        createdAt: i,
      });
    }

    const summary = compactRollingSummary('', entries);
    expect(summary.length).toBeLessThanOrEqual(MAX_ROLLING_SUMMARY_CHARS);
    expect(summary).toContain('[seq=79]');
    expect(summary).toContain('[seq=80]');
    expect(summary).toContain('第 40 个需求');
    expect(summary).toContain('任务 40');
    expect(summary).not.toContain('第 1 个需求');
  });

  it('preserves multi-line numbered checklists verbatim and tracks firstIncludedSeq with truncation markers', () => {
    const checklist = Array.from(
      { length: 10 },
      (_, i) =>
        `${i + 1}. **待确认事项 ${i + 1}**\n   - **背景**：${'说明'.repeat(110)}（第 ${i + 1} 项完整结尾）`,
    ).join('\n\n');
    expect(checklist.length).toBeGreaterThan(2_500);

    const recent: ButlerEntry[] = [
      {
        id: 'u_1',
        seq: 25,
        role: 'user',
        text: '所有待确定项给我列个清单',
        createdAt: 1,
      },
      {
        id: 'a_1',
        seq: 26,
        role: 'assistant',
        segmentId: 'bseg_1',
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [
          { id: 'b1', text: '我先整理一下完整清单。' },
          { id: 'b2', text: checklist },
        ],
        steps: [],
        entityRefs: [],
        confirmations: [],
        createdAt: 2,
      },
    ];

    const packed = packRecentDialogue(recent);
    expect(packed.firstIncludedSeq).toBe(25);
    expect(packed.hasTruncatedEntries).toBe(false);
    expect(packed.text).toContain('[seq=26] 管家：');
    expect(packed.text).toContain('10. **待确认事项 10**');
    expect(packed.text).toContain('（第 10 项完整结尾）');
    expect(packed.text).toContain('\n\n');

    // Oversized entries exceeding MAX_HANDOFF_SINGLE_ENTRY_CHARS are truncated with total char count and seq anchor.
    const hugeEntries: ButlerEntry[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `a_big_${idx}`,
      seq: idx + 1,
      role: 'assistant',
      segmentId: 'bseg_1',
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [{ id: `bb_${idx}`, text: `条目${idx + 1}：` + '长'.repeat(MAX_HANDOFF_SINGLE_ENTRY_CHARS + 500) }],
      steps: [],
      entityRefs: [],
      confirmations: [],
      createdAt: idx,
    }));
    const packedHuge = packRecentDialogue(hugeEntries);
    expect(packedHuge.text.length).toBeLessThanOrEqual(MAX_HANDOFF_RECENT_CHARS);
    expect(packedHuge.hasTruncatedEntries).toBe(true);
    expect(packedHuge.firstIncludedSeq).toBeGreaterThan(1);
    expect(packedHuge.text).toContain('[seq=6] 管家：');
    expect(packedHuge.text).toContain('已截断，完整共');
  });

  it('builds budgeted handoff capsules preserving memories, summary, recent dialogue, active watches, pending cards, and lookup hint', () => {
    const memories: ButlerMemory[] = Array.from({ length: 60 }, (_, i) => ({
      id: `m_${i}`,
      content: `偏好 ${i}：${'偏好'.repeat(80)}`,
      source: 'user',
      createdAt: i,
      updatedAt: i,
    }));
    const recentEntries: ButlerEntry[] = Array.from({ length: 24 }, (_, i) => ({
      id: `u_${i}`,
      seq: i + 1,
      role: 'user',
      text: `近期消息 ${i}：${'z'.repeat(280)}`,
      createdAt: i,
    }));
    const activeWatches = Array.from({ length: 40 }, (_, i) => ({
      kind: i % 2 === 0 ? ('session' as const) : ('workflow_run' as const),
      id: i % 2 === 0 ? `ses_${i}` : `wfr_${i}`,
      workspaceId: `ws_${i}`,
      title: `后台运行任务 ${i}：${'描'.repeat(40)}`,
      mode: i % 2 === 0 ? ('notify' as const) : ('delegate' as const),
      ...(i % 2 === 1 ? { guidance: '常规放行' } : {}),
      createdAt: i,
      updatedAt: i,
    }));
    const capsule = buildHandoffCapsule({
      memories,
      rollingSummary: '- [seq=1] 用户：早期偏好\n- [seq=2] 管家：已处理',
      recentEntries,
      activeWatches,
      pendingConfirmations: [
        {
          id: 'bcf_1',
          entryId: 'a_1',
          title: '发布前检查',
          summary: '待确认创建工作流',
          confirmLabel: '确认',
          cancelLabel: '取消',
          status: 'pending',
          createdAt: 1,
        },
      ],
    });
    expect(capsule).toContain('### 长期记忆');
    expect(capsule).toContain('### 更早对话摘要');
    expect(capsule).toContain('### 最近对话');
    expect(capsule).toContain('### 进行中的异步任务（完成后会自动回流）');
    expect(capsule).toContain('### 待确认事项');
    expect(capsule).toContain('id=bcf_1');
    expect(capsule).toContain('butler_history_detail');
    expect(capsule.length).toBeLessThanOrEqual(
      MAX_HANDOFF_MEMORIES_CHARS +
        MAX_ROLLING_SUMMARY_CHARS +
        MAX_HANDOFF_RECENT_CHARS +
        MAX_HANDOFF_WATCHES_CHARS +
        800,
    );
  });
});
