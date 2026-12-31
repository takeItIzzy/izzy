import type { ComponentProps, MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const capturedButtons = vi.hoisted(
  () => [] as Array<{ ariaLabel?: string; onClick?: ComponentProps<'button'>['onClick'] }>,
);

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/button')>();
  return {
    ...actual,
    Button: (props: ComponentProps<typeof actual.Button>) => {
      capturedButtons.push({ ariaLabel: props['aria-label'], onClick: props.onClick });
      return <actual.Button {...props} />;
    },
  };
});

import { ComposerActionButton } from '../ComposerActionButton';

const noop = () => {};

describe('ComposerActionButton', () => {
  afterEach(() => {
    capturedButtons.length = 0;
  });

  it('invokes onSend, onStop, and onResume without forwarding the click event', () => {
    const fakeEvent = { type: 'click' } as unknown as MouseEvent<HTMLButtonElement>;

    const onSend = vi.fn();
    renderToStaticMarkup(
      <ComposerActionButton
        hasContent
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        onSend={onSend}
        onStop={noop}
      />,
    );
    const sendBtn = capturedButtons.find((b) => b.ariaLabel === '发送消息');
    expect(sendBtn?.onClick).toBeDefined();
    sendBtn?.onClick?.(fakeEvent);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith();

    capturedButtons.length = 0;
    const onStop = vi.fn();
    renderToStaticMarkup(
      <ComposerActionButton
        hasContent={false}
        isRunning
        hasPendingUserInput={false}
        canInterrupt
        onSend={noop}
        onStop={onStop}
      />,
    );
    const stopBtn = capturedButtons.find((b) => b.ariaLabel === '停止生成');
    expect(stopBtn?.onClick).toBeDefined();
    stopBtn?.onClick?.(fakeEvent);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledWith();

    capturedButtons.length = 0;
    const onResume = vi.fn();
    renderToStaticMarkup(
      <ComposerActionButton
        hasContent={false}
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        canResume
        onSend={noop}
        onStop={noop}
        onResume={onResume}
      />,
    );
    const resumeBtn = capturedButtons.find((b) => b.ariaLabel === '继续执行');
    expect(resumeBtn?.onClick).toBeDefined();
    resumeBtn?.onClick?.(fakeEvent);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onResume).toHaveBeenCalledWith();
  });

  it('renders stop button when running with empty input', () => {
    const html = renderToStaticMarkup(
      <ComposerActionButton
        hasContent={false}
        isRunning
        hasPendingUserInput={false}
        canInterrupt
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(html).toContain('aria-label="停止生成"');
    expect(html).not.toContain('data-composer-resume');
  });

  it('renders play resume button when canResume and input is empty', () => {
    const html = renderToStaticMarkup(
      <ComposerActionButton
        hasContent={false}
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        canResume
        onSend={noop}
        onStop={noop}
        onResume={noop}
      />,
    );
    expect(html).toContain('aria-label="继续执行"');
    expect(html).toContain('data-composer-resume');
    expect(html).not.toContain('aria-label="发送消息"');
  });

  it('switches back to send button when user enters content even if canResume', () => {
    const html = renderToStaticMarkup(
      <ComposerActionButton
        hasContent
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        canResume
        onSend={noop}
        onStop={noop}
        onResume={noop}
      />,
    );
    expect(html).toContain('aria-label="发送消息"');
    expect(html).not.toContain('data-composer-resume');
  });

  it('disables send button with aria-busy and higher opacity before the 150ms spinner delay elapses', () => {
    const html = renderToStaticMarkup(
      <ComposerActionButton
        hasContent
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        submitting
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled:opacity-85');
    expect(html).toContain('aria-label="发送消息"');
    expect(html).not.toContain('data-composer-submitting');
    expect(html).not.toContain('motion-safe:animate-spin');
  });

  it('renders spinner feedback and stays on send button when submitting after delay even if running or resumable', () => {
    const html = renderToStaticMarkup(
      <ComposerActionButton
        hasContent={false}
        isRunning
        hasPendingUserInput={false}
        canInterrupt
        canResume
        submitting
        submitSpinnerDelayMs={0}
        onSend={noop}
        onStop={noop}
        onResume={noop}
      />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-composer-submitting="true"');
    expect(html).toContain('aria-label="发送中"');
    expect(html).toContain('title="发送中"');
    expect(html).toContain('motion-safe:animate-spin');
    expect(html).toContain('disabled:opacity-85');
    expect(html).not.toContain('aria-label="停止生成"');
    expect(html).not.toContain('data-composer-resume');
  });

  it('renders determinate and indeterminate circular upload progress rings around the send button', () => {
    const detHtml = renderToStaticMarkup(
      <ComposerActionButton
        hasContent
        isRunning
        hasPendingUserInput={false}
        canInterrupt
        submitting
        uploadProgress={64}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(detHtml).toContain('data-composer-upload-ring="64"');
    expect(detHtml).toContain('<progress');
    expect(detHtml).toContain('value="64"');
    expect(detHtml).toContain('--ds-upload-ring-value:64');
    expect(detHtml).toContain('aria-label="正在上传附件 64%"');
    expect(detHtml).toContain('disabled=""');
    expect(detHtml).not.toContain('motion-safe:animate-spin');

    const indetHtml = renderToStaticMarkup(
      <ComposerActionButton
        hasContent
        isRunning={false}
        hasPendingUserInput={false}
        canInterrupt
        submitting
        uploadProgress={null}
        compact
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(indetHtml).toContain('data-composer-upload-ring="indeterminate"');
    expect(indetHtml).toContain('<progress');
    expect(indetHtml).not.toContain('value="');
    expect(indetHtml).toContain('aria-label="正在上传附件"');
  });
});
