import { describe, expect, it } from 'vitest';
import type { WorkflowGraph } from '@izzy/shared';
import {
  WORKFLOW_EXIT_H,
  WORKFLOW_EXIT_W,
  WORKFLOW_NODE_H,
  WORKFLOW_NODE_W,
  WORKFLOW_SUB_NODE_H,
  WORKFLOW_SUB_NODE_W,
  WORKFLOW_SUB_NODE_W_WIDE,
  computeWorkflowGraphLayout,
} from '../workflowGraphLayout';

describe('computeWorkflowGraphLayout', () => {
  it('classifies forward, skip, and loop edges with non-overlapping rails', () => {
    const graph: WorkflowGraph = {
      nodes: [
        {
          id: 'n_plan',
          kind: 'agent',
          title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n_impl',
          kind: 'agent',
          title: 'Impl',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n_rev',
          kind: 'agent',
          title: 'Review',
          mode: 'auto',
          reentry: 'new',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n_test',
          kind: 'agent',
          title: 'Test',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e_plan_impl',
          from: 'n_plan',
          to: 'n_impl',
          label: '定稿',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_submit',
          from: 'n_impl',
          to: 'n_rev',
          label: '提交评审',
          maxTraversals: 2,
          onLimitReached: 'pause',
        },
        {
          id: 'e_reject',
          from: 'n_rev',
          to: 'n_impl',
          label: '打回',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_pass',
          from: 'n_rev',
          to: 'n_test',
          label: '通过',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_skip',
          from: 'n_impl',
          to: 'n_test',
          label: '转测试',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    };

    const layout = computeWorkflowGraphLayout(graph);
    const byId = new Map(layout.edgePaths.map((ep) => [ep.edge.id, ep]));

    expect(byId.get('e_plan_impl')?.kind).toBe('forward');
    expect(byId.get('e_submit')?.kind).toBe('forward');
    expect(byId.get('e_pass')?.kind).toBe('forward');
    expect(byId.get('e_skip')?.kind).toBe('skip');
    expect(byId.get('e_reject')?.kind).toBe('loop');

    // Skip rail arcs above nodes, loop rail arcs below nodes
    const implPos = layout.positions.get('n_impl')!;
    expect(byId.get('e_skip')!.railY!).toBeLessThan(implPos.y);
    expect(byId.get('e_reject')!.railY!).toBeGreaterThan(implPos.y + layout.nodeH);
  });

  it('packs disjoint back-edges onto shared inner lanes and expands totalH so rails never clip', () => {
    const makeNode = (id: string) => ({
      id,
      kind: 'agent' as const,
      title: id,
      mode: 'auto' as const,
      reentry: 'reuse' as const,
      provider: 'codex' as const,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high' as const,
      sop: '',
    });
    const makeEdge = (id: string, from: string, to: string) => ({
      id,
      from,
      to,
      label: id,
      maxTraversals: null,
      onLimitReached: 'pause' as const,
    });
    const graph: WorkflowGraph = {
      nodes: ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'].map(makeNode),
      edges: [
        makeEdge('f1', 'n1', 'n2'),
        makeEdge('f2', 'n2', 'n3'),
        makeEdge('f3', 'n3', 'n4'),
        makeEdge('f4', 'n4', 'n5'),
        makeEdge('f5', 'n5', 'n6'),
        makeEdge('b_3_2', 'n3', 'n2'),
        makeEdge('b_3_1', 'n3', 'n1'),
        makeEdge('b_5_2', 'n5', 'n2'),
        makeEdge('b_5_4', 'n5', 'n4'),
      ],
    };

    const layout = computeWorkflowGraphLayout(graph);
    const byId = new Map(layout.edgePaths.map((ep) => [ep.edge.id, ep]));

    for (const ep of layout.edgePaths) {
      if (ep.railY !== undefined) {
        expect(ep.railY).toBeGreaterThanOrEqual(16);
        expect(ep.railY).toBeLessThanOrEqual(layout.totalH - 16);
      }
      expect(ep.labelY).toBeGreaterThanOrEqual(16);
      expect(ep.labelY).toBeLessThanOrEqual(layout.totalH - 16);
    }

    // Disjoint short back-edges share the innermost rail below the outer back-edge
    expect(byId.get('b_3_2')!.railY).toBe(byId.get('b_5_4')!.railY);
    expect(byId.get('b_3_1')!.railY!).toBeGreaterThan(byId.get('b_3_2')!.railY!);
    expect(byId.get('b_5_2')!.railY!).toBeGreaterThan(byId.get('b_3_1')!.railY!);
  });

  it('expands top and bottom padding dynamically for many overlapping skip and loop edges', () => {
    const makeNode = (id: string) => ({
      id,
      kind: 'agent' as const,
      title: id,
      mode: 'auto' as const,
      reentry: 'reuse' as const,
      provider: 'codex' as const,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high' as const,
      sop: '',
    });
    const makeEdge = (id: string, from: string, to: string) => ({
      id,
      from,
      to,
      label: id,
      maxTraversals: null,
      onLimitReached: 'pause' as const,
    });
    const graph: WorkflowGraph = {
      nodes: ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'].map(makeNode),
      edges: [
        makeEdge('f1', 'n1', 'n2'),
        makeEdge('f2', 'n2', 'n3'),
        makeEdge('f3', 'n3', 'n4'),
        makeEdge('f4', 'n4', 'n5'),
        makeEdge('f5', 'n5', 'n6'),
        makeEdge('s1', 'n1', 'n6'),
        makeEdge('s2', 'n1', 'n5'),
        makeEdge('s3', 'n1', 'n4'),
        makeEdge('s4', 'n1', 'n3'),
        makeEdge('l1', 'n6', 'n1'),
        makeEdge('l2', 'n5', 'n1'),
        makeEdge('l3', 'n4', 'n1'),
        makeEdge('l4', 'n3', 'n1'),
        makeEdge('l5', 'n2', 'n1'),
      ],
    };

    const layout = computeWorkflowGraphLayout(graph);
    const skips = layout.edgePaths.filter((ep) => ep.kind === 'skip');
    const loops = layout.edgePaths.filter((ep) => ep.kind === 'loop');
    expect(skips).toHaveLength(4);
    expect(loops).toHaveLength(5);

    for (const ep of skips) {
      expect(ep.railY!).toBeGreaterThan(0);
      expect(ep.labelY).toBeGreaterThanOrEqual(16);
    }
    for (const ep of loops) {
      expect(ep.railY!).toBeLessThan(layout.totalH);
      expect(ep.labelY).toBeLessThanOrEqual(layout.totalH - 16);
    }
  });

  it('sizes heterogeneous subworkflow containers, centers vertically, and lays out named exits column', () => {
    const graph: WorkflowGraph = {
      nodes: [
        {
          id: 'n_plan',
          kind: 'agent',
          title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n_sub_2',
          kind: 'subworkflow',
          title: 'Sub 2',
          reentry: 'reuse',
          subTemplateId: 'tpl_2',
        },
        {
          id: 'n_sub_3',
          kind: 'subworkflow',
          title: 'Sub 3',
          reentry: 'reuse',
          subTemplateId: 'tpl_3',
        },
      ],
      edges: [
        {
          id: 'e1',
          from: 'n_plan',
          to: 'n_sub_2',
          label: 'go',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e2',
          from: 'n_sub_2',
          to: 'n_sub_3',
          label: 'next',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_pass',
          from: 'n_sub_3',
          to: null,
          targetExitId: 'exit_pass',
          label: 'pass',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_arch',
          from: 'n_sub_3',
          to: null,
          targetExitId: 'exit_arch',
          label: 'arch',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
      exits: [
        { id: 'exit_pass', label: '审查通过' },
        { id: 'exit_arch', label: '架构硬伤' },
      ],
    };

    const layout = computeWorkflowGraphLayout(graph, {
      getSubNodeCount: (node) => (node.id === 'n_sub_3' ? 3 : 2),
    });

    expect(layout.sizes.get('n_plan')).toEqual({ w: WORKFLOW_NODE_W, h: WORKFLOW_NODE_H });
    expect(layout.sizes.get('n_sub_2')).toEqual({ w: WORKFLOW_SUB_NODE_W, h: WORKFLOW_SUB_NODE_H });
    expect(layout.sizes.get('n_sub_3')).toEqual({
      w: WORKFLOW_SUB_NODE_W_WIDE,
      h: WORKFLOW_SUB_NODE_H,
    });

    const planPos = layout.positions.get('n_plan')!;
    const sub2Pos = layout.positions.get('n_sub_2')!;
    const sub3Pos = layout.positions.get('n_sub_3')!;
    expect(planPos.y + WORKFLOW_NODE_H / 2).toBeCloseTo(sub2Pos.y + WORKFLOW_SUB_NODE_H / 2);
    expect(sub2Pos.y + WORKFLOW_SUB_NODE_H / 2).toBeCloseTo(sub3Pos.y + WORKFLOW_SUB_NODE_H / 2);

    const exitPassPos = layout.exitPositions.get('exit_pass')!;
    const exitArchPos = layout.exitPositions.get('exit_arch')!;
    expect(exitPassPos.x).toBeGreaterThan(sub3Pos.x + WORKFLOW_SUB_NODE_W_WIDE);
    expect(exitArchPos.y - (exitPassPos.y + WORKFLOW_EXIT_H)).toBe(18);
    expect(layout.exitW).toBe(WORKFLOW_EXIT_W);
    expect(layout.exitH).toBe(WORKFLOW_EXIT_H);

    const passEdge = layout.edgePaths.find((ep) => ep.edge.id === 'e_pass')!;
    const archEdge = layout.edgePaths.find((ep) => ep.edge.id === 'e_arch')!;
    expect(passEdge.x2).toBe(exitPassPos.x);
    expect(passEdge.y2).toBe(exitPassPos.y + WORKFLOW_EXIT_H / 2);
    expect(archEdge.x2).toBe(exitArchPos.x);
    expect(archEdge.y1).toBeGreaterThan(passEdge.y1);
  });

  it('staggers bottom loop anchors when a node has outgoing and incoming loops or a self-loop', () => {
    const makeNode = (id: string) => ({
      id,
      kind: 'agent' as const,
      title: id,
      mode: 'auto' as const,
      reentry: 'reuse' as const,
      provider: 'codex' as const,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high' as const,
      sop: '',
    });
    const makeEdge = (id: string, from: string, to: string) => ({
      id,
      from,
      to,
      label: id,
      maxTraversals: null,
      onLimitReached: 'pause' as const,
    });
    const graph: WorkflowGraph = {
      nodes: ['n1', 'n2', 'n3', 'n4'].map(makeNode),
      edges: [
        makeEdge('f1', 'n1', 'n2'),
        makeEdge('f2', 'n2', 'n3'),
        makeEdge('f3', 'n3', 'n4'),
        makeEdge('loop_left', 'n2', 'n1'),
        makeEdge('loop_right', 'n3', 'n2'),
        makeEdge('self_loop', 'n4', 'n4'),
      ],
    };

    const layout = computeWorkflowGraphLayout(graph);
    const byId = new Map(layout.edgePaths.map((ep) => [ep.edge.id, ep]));

    const n1Pos = layout.positions.get('n1')!;
    const n2Pos = layout.positions.get('n2')!;
    const n3Pos = layout.positions.get('n3')!;
    const n4Pos = layout.positions.get('n4')!;

    const loopLeft = byId.get('loop_left')!;
    const loopRight = byId.get('loop_right')!;
    const selfLoop = byId.get('self_loop')!;

    // Node n2 has an outgoing loop to the left and an incoming loop from the right.
    expect(loopLeft.x1).toBeLessThan(loopRight.x2);
    expect(loopLeft.x1).toBeLessThan(n2Pos.x + WORKFLOW_NODE_W / 2);
    expect(loopRight.x2).toBeGreaterThan(n2Pos.x + WORKFLOW_NODE_W / 2);

    // Single bottom attachments stay centered.
    expect(loopLeft.x2).toBeCloseTo(n1Pos.x + WORKFLOW_NODE_W / 2);
    expect(loopRight.x1).toBeCloseTo(n3Pos.x + WORKFLOW_NODE_W / 2);

    // Self-loop anchors stagger cleanly with outgoing right of incoming.
    expect(selfLoop.x1).toBeGreaterThan(selfLoop.x2);
    expect(selfLoop.x2).toBeLessThan(n4Pos.x + WORKFLOW_NODE_W / 2);
    expect(selfLoop.x1).toBeGreaterThan(n4Pos.x + WORKFLOW_NODE_W / 2);
  });
});
