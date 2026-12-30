import type { ShareLintDiagnostic } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { formatPreflightFixPrompt, SharePreflightPanel } from '../ShareCreateView';

const SAMPLE_ERROR: ShareLintDiagnostic = {
  code: 'SHARE_HTML_HARDCODED_LOCALHOST',
  severity: 'error',
  message: '存在硬编码 localhost/127.0.0.1 请求地址，同事访问时会连向其本机',
  file: 'checkout-demo.html',
  line: 27,
  fixHint: '静态 HTML Demo 请改为本地 Mock 数据；如需真实后端请改为分享开发服务器',
};

const SAMPLE_WARNING: ShareLintDiagnostic = {
  code: 'SHARE_HTML_CANVAS_ONLY',
  severity: 'warning',
  message: '页面主要为 <canvas> 绘制且语义 DOM 很少，元素级标注定位粒度会偏粗',
  file: 'canvas-chart.html',
  fixHint: '如无强要求可忽略；如需精细标注，建议保留语义化外层 DOM 控件',
};

describe('formatPreflightFixPrompt', () => {
  it('formats errors and warnings with optional file and line metadata', () => {
    const prompt = formatPreflightFixPrompt([
      SAMPLE_ERROR,
      { ...SAMPLE_WARNING, file: undefined, line: undefined },
    ]);
    expect(prompt).toContain('请修复以下分享预检问题：');
    expect(prompt).toContain(
      '- [SHARE_HTML_HARDCODED_LOCALHOST] 存在硬编码 localhost/127.0.0.1 请求地址，同事访问时会连向其本机 (checkout-demo.html:27)',
    );
    expect(prompt).toContain(
      '修复建议：静态 HTML Demo 请改为本地 Mock 数据；如需真实后端请改为分享开发服务器',
    );
    expect(prompt).toContain(
      '- [SHARE_HTML_CANVAS_ONLY] 页面主要为 <canvas> 绘制且语义 DOM 很少，元素级标注定位粒度会偏粗\n  修复建议：如无强要求可忽略；如需精细标注，建议保留语义化外层 DOM 控件',
    );
  });
});

describe('SharePreflightPanel SSR rendering', () => {
  it('renders standalone file:line metadata and primary fix CTA for blocking errors', () => {
    const html = renderToStaticMarkup(
      <SharePreflightPanel
        errors={[SAMPLE_ERROR]}
        warnings={[SAMPLE_WARNING]}
        onAskAgentToFix={vi.fn()}
      />,
    );
    expect(html).toContain('data-lint-code="SHARE_HTML_HARDCODED_LOCALHOST"');
    expect(html).toContain('data-lint-code="SHARE_HTML_CANVAS_ONLY"');
    expect(html).toContain('checkout-demo.html:27');
    expect(html).toContain('canvas-chart.html');
    expect(html).toContain('border-destructive/20');
    expect(html).toContain('data-variant="default"');
    expect(html).toContain('交给 Agent 修复');
  });

  it('renders amber styling, standalone file metadata, and outline fix CTA for warnings only', () => {
    const html = renderToStaticMarkup(
      <SharePreflightPanel errors={[]} warnings={[SAMPLE_WARNING]} onAskAgentToFix={vi.fn()} />,
    );
    expect(html).toContain('data-lint-code="SHARE_HTML_CANVAS_ONLY"');
    expect(html).toContain('canvas-chart.html');
    expect(html).toContain('border-warning/25');
    expect(html).toContain('data-variant="outline"');
    expect(html).toContain('交给 Agent 修复');
  });
});
