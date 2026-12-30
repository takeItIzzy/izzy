import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationLoadingStage } from '../ConversationLoadingStage';

describe('ConversationLoadingStage', () => {
  it('renders accessible session loading stage with WebGL orb canvas and zero visible text', () => {
    const html = renderToStaticMarkup(
      <ConversationLoadingStage variant="session" ariaLabel="正在加载会话消息" />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('data-loading-stage="session"');
    expect(html).toContain('data-loading-size="md"');
    expect(html).toContain('aria-label="正在加载会话消息"');
    expect(html).toContain('<canvas');
    expect(html).not.toContain('加载中');
  });

  it('supports compact sm size and custom butler centerpiece', () => {
    const html = renderToStaticMarkup(
      <ConversationLoadingStage
        variant="butler"
        size="sm"
        ariaLabel="正在加载管家消息"
        renderCenterpiece={({ burstSeq }) => (
          <span data-testid="custom-bot" data-burst={String(burstSeq)} />
        )}
      />,
    );

    expect(html).toContain('data-loading-stage="butler"');
    expect(html).toContain('data-loading-size="sm"');
    expect(html).toContain('data-testid="custom-bot"');
    expect(html).toContain('data-burst="0"');
    expect(html).not.toContain('加载中');
  });
});
