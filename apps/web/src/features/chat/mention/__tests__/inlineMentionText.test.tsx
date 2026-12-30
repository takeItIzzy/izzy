import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InlineMentionText } from '../InlineMentionText';

describe('InlineMentionText', () => {
  it('renders plain text unchanged without mention markup', () => {
    const html = renderToStaticMarkup(<InlineMentionText text="Contact user@example.com today" />);
    expect(html).toBe('Contact user@example.com today');
  });

  it('renders deleted task pill fallback without leaking raw mention tokens', () => {
    const html = renderToStaticMarkup(
      <InlineMentionText text="请处理 @[task:tsk_missing] 的问题" />,
    );
    expect(html).toContain('请处理 ');
    expect(html).toContain(' 的问题');
    expect(html).toContain('data-inline-task-pill="tsk_missing"');
    expect(html).toContain('data-inline-task-deleted="true"');
    expect(html).toContain('任务已删除');
    expect(html).not.toContain('@[task:tsk_missing]');
    expect(html).not.toContain('移除已删除任务引用');
  });

  it('keeps malformed mention syntax as literal text', () => {
    const html = renderToStaticMarkup(<InlineMentionText text="keep @[unknown:abc] literal" />);
    expect(html).toBe('keep @[unknown:abc] literal');
  });
});
