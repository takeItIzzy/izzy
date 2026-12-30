import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkflowEdgePopover } from '../WorkflowEdgePopover';
import type { ComputedEdgePath } from '../workflowGraphLayout';

function makeEdgePath(kind: ComputedEdgePath['kind'], label: string): ComputedEdgePath {
  return {
    edge: {
      id: 'e_1',
      from: 'n_sub',
      to: 'n_next',
      sourceExitId: 'exit_pass',
      label,
      maxTraversals: null,
      onLimitReached: 'pause',
    },
    kind,
    x1: 0,
    y1: 0,
    cx1: 40,
    cy1: 0,
    cx2: 80,
    cy2: 0,
    x2: 120,
    y2: 0,
    labelX: 60,
    labelY: 0,
  };
}

describe('WorkflowEdgePopover', () => {
  it('shows only the source exit label on the pill and applies kind-based max widths with truncation', () => {
    const exits = [{ id: 'exit_pass', label: '审查通过（无 P0/P1）' }];

    const forwardHtml = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowEdgePopover
          scope="instance"
          edgePath={makeEdgePath('forward', '无 P0/P1，进入 Dev 部署')}
          fromTitle="审查"
          toTitle="部署"
          sourceSubExits={exits}
          open={false}
          onOpenChange={() => {}}
          onHoverChange={() => {}}
          onUpdateEdge={() => {}}
          onDeleteEdge={() => {}}
        />
      </TooltipProvider>,
    );

    const forwardBtn =
      forwardHtml.match(/<button[^>]*data-workflow-edge="e_1"[\s\S]*?<\/button>/)?.[0] ?? '';
    const forwardText = forwardBtn.replace(/<[^>]+>/g, '');
    expect(forwardText).toBe('审查通过（无 P0/P1）');
    expect(forwardText).not.toContain('·');
    expect(forwardBtn).toContain('max-w-[152px]');
    expect(forwardBtn).toContain('truncate');

    const loopHtml = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowEdgePopover
          scope="instance"
          edgePath={makeEdgePath('loop', '需修改代码，回退开发')}
          fromTitle="录屏验收"
          toTitle="开发实现"
          sourceSubExits={exits}
          open={false}
          onOpenChange={() => {}}
          onHoverChange={() => {}}
          onUpdateEdge={() => {}}
          onDeleteEdge={() => {}}
        />
      </TooltipProvider>,
    );

    const loopBtn =
      loopHtml.match(/<button[^>]*data-workflow-edge="e_1"[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(loopBtn).toContain('max-w-[240px]');
    expect(loopBtn).toContain('truncate');
  });
});
