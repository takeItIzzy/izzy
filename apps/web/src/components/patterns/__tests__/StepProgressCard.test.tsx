import { renderToStaticMarkup } from 'react-dom/server';
import { GitBranch } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { Button } from '@/components/ui/button';
import { StepProgressCard, type ProgressStepItem } from '../StepProgressCard';

const SAMPLE_STEPS: readonly ProgressStepItem[] = [
  {
    key: 'attachments',
    title: '上传附件 (1 个文件)',
    detail: 'spec.png',
    state: 'done',
    durationMs: 200,
  },
  {
    key: 'worktree_create',
    title: '创建隔离 Worktree',
    detail: 'git worktree add --detach ~/.izzy/worktrees/... origin/main',
    detailMono: true,
    state: 'running',
    startedAt: Date.now(),
  },
  {
    key: 'session_connect',
    title: '启动会话与模型连接',
    detail: 'Gemini Orchestrator · 建立模型连接与 MCP Bridge',
    state: 'pending',
  },
];

describe('StepProgressCard', () => {
  it('renders semantic ordered list, aria-current on running step, and indeterminate progress spinner', () => {
    const html = renderToStaticMarkup(
      <StepProgressCard
        title="正在准备新工作区"
        badgeTone="primary"
        badgeIcon={<GitBranch className="size-3.5" />}
        startedAt={Date.now()}
        active
        steps={SAMPLE_STEPS}
        footerContext="目录: demo-repo · 取消将撤回创建并还原输入"
        footerActions={
          <Button type="button" variant="outline" size="sm">
            取消
          </Button>
        }
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('<ol');
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('<progress');
    expect(html).toContain('ds-spinner');
    expect(html).toContain('data-layer="dot"');
    expect(html).toContain('data-layer="spinner"');
    expect(html).toContain('data-layer="check"');
    expect(html).toContain('data-layer="cross"');
    expect(html).toContain('data-layer="undo"');
    expect(html).toContain('Gemini Orchestrator · 建立模型连接与 MCP Bridge');
    expect(html).toContain(
      '<footer class="flex h-12 items-center justify-between gap-3 border-t border-border bg-card px-4">',
    );
    expect(html).toContain('>取消<');
  });

  it('replaces the single-line detail inline on error without adding an extra error block', () => {
    const errorSteps: readonly ProgressStepItem[] = [
      {
        ...SAMPLE_STEPS[0]!,
        state: 'done',
      },
      {
        ...SAMPLE_STEPS[1]!,
        state: 'error',
        durationMs: 410,
        errorMessage: 'fatal: invalid reference origin/main',
      },
      SAMPLE_STEPS[2]!,
    ];

    const html = renderToStaticMarkup(
      <StepProgressCard
        title="创建工作区失败"
        badgeTone="destructive"
        badgeIcon={<GitBranch className="size-3.5" />}
        startedAt={Date.now()}
        active={false}
        steps={errorSteps}
        footerContext="创建失败 · 可重试或取消并还原输入"
        footerActions={
          <>
            <Button type="button" variant="outline" size="sm">
              取消并还原
            </Button>
            <Button type="button" size="sm">
              重试
            </Button>
          </>
        }
      />,
    );

    expect(html).toContain('fatal: invalid reference origin/main');
    expect(html).not.toContain('git worktree add --detach');
    expect(html).not.toContain('aria-current="step"');
    expect(html).toContain('取消并还原');
    expect(html).toContain('重试');
  });

  it('renders determinate and indeterminate progress bars inside a running step', () => {
    const detSteps: readonly ProgressStepItem[] = [
      {
        key: 'attachments',
        title: '上传附件 (1 个文件)',
        detail: '归档.zip · 25.0 MB / 62.5 MB',
        state: 'running',
        startedAt: Date.now(),
        progress: { percent: 40, label: '40% · 归档.zip · 25.0 MB / 62.5 MB' },
      },
    ];
    const detHtml = renderToStaticMarkup(
      <StepProgressCard
        title="正在准备新工作区"
        badgeTone="primary"
        badgeIcon={<GitBranch className="size-3.5" />}
        startedAt={Date.now()}
        active
        steps={detSteps}
        footerContext="目录: 临时项目"
        footerActions={<Button type="button">取消</Button>}
      />,
    );
    expect(detHtml).toContain('data-step-progress-bar=""');
    expect(detHtml).toContain('value="40"');
    expect(detHtml).toContain('max="100"');
    expect(detHtml).toContain('40%');
    expect(detHtml).toContain('归档.zip · 25.0 MB / 62.5 MB');

    const indetSteps: readonly ProgressStepItem[] = [
      {
        ...detSteps[0]!,
        progress: { percent: null },
      },
    ];
    const indetHtml = renderToStaticMarkup(
      <StepProgressCard
        title="正在准备新工作区"
        badgeTone="primary"
        badgeIcon={<GitBranch className="size-3.5" />}
        startedAt={Date.now()}
        active
        steps={indetSteps}
        footerContext="目录: 临时项目"
        footerActions={<Button type="button">取消</Button>}
      />,
    );
    expect(indetHtml).toContain('data-step-progress-bar=""');
    expect(indetHtml).not.toContain('value="');
  });
});
