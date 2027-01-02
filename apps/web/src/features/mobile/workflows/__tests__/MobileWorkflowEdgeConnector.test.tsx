import type { WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MobileLoopEdgePills, MobileWorkflowEdgeConnector } from '../MobileWorkflowEdgeConnector';

const NODES: WorkflowRun['graph']['nodes'] = [
  {
    id: 'n1',
    kind: 'agent',
    title: '方案讨论与决策锁定',
    mode: 'manual',
    reentry: 'reuse',
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    sop: '',
  },
  {
    id: 'n2',
    kind: 'agent',
    title: '代码审查',
    mode: 'auto',
    reentry: 'reuse',
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    sop: '',
  },
];

describe('MobileWorkflowEdgeConnector segmented flow layout', () => {
  it('places loop capsules and edge labels in vertical flex flow without absolute stem overlay', () => {
    const html = renderToStaticMarkup(
      <MobileWorkflowEdgeConnector
        status="done"
        label="无 P0/P1，进入回归验收"
        loopEdges={[
          {
            id: 'e_loop',
            from: 'n2',
            to: 'n1',
            label: '存在架构硬伤，回退讨论方案减法',
            maxTraversals: 3,
            onLimitReached: 'pause',
          },
        ]}
        allNodes={NODES}
        edgeTraversals={{ e_loop: 1 }}
      />,
    );

    expect(html).toContain('data-mobile-loop-edge="e_loop"');
    expect(html).toContain('data-mobile-edge-label="无 P0/P1，进入回归验收"');
    expect(html).toContain('data-mobile-edge-stem=""');
    expect(html).not.toContain('absolute top-0');
    expect(html).toContain('bg-popover');
    expect(html).toContain('break-words');
  });

  it('centers trailing MobileLoopEdgePills with an upper connector stem matching edge connectors', () => {
    const html = renderToStaticMarkup(
      <MobileLoopEdgePills
        status="done"
        edges={[
          {
            id: 'e_tail_loop',
            from: 'n2',
            to: 'n1',
            label: '存在架构级开源/安全阻断',
            maxTraversals: null,
            onLimitReached: 'pause',
          },
        ]}
        allNodes={NODES}
        edgeTraversals={{ e_tail_loop: 0 }}
      />,
    );

    expect(html).toContain('data-mobile-edge-stem=""');
    expect(html).toContain('bg-success/45');
    expect(html).toContain('justify-center');
    expect(html).toContain('data-mobile-loop-edge="e_tail_loop"');
  });
});
