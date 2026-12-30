import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MessageOriginCapsule } from '../MessageOriginCapsule';

describe('MessageOriginCapsule', () => {
  it('renders distinct semantic markers for butler_dispatch, session_message, and workflow_handoff', () => {
    const butler = renderToStaticMarkup(
      <MessageOriginCapsule
        origin={{ kind: 'butler_dispatch', label: '管家派发' }}
        onClick={() => {}}
      />,
    );
    expect(butler).toContain('data-origin-capsule="butler_dispatch"');
    expect(butler).toContain('管家派发');

    const session = renderToStaticMarkup(
      <MessageOriginCapsule
        origin={{ kind: 'session_message', label: '侧边讨论', sourceSessionId: 'ses_1' }}
        onClick={() => {}}
      />,
    );
    expect(session).toContain('data-origin-capsule="session_message"');
    expect(session).toContain('侧边讨论');

    const handoff = renderToStaticMarkup(
      <MessageOriginCapsule
        origin={{
          kind: 'workflow_handoff',
          label: '方案讨论与决策锁定',
          sourceRunId: 'wfr_1',
          sourceNodeId: 'n_plan',
        }}
      />,
    );
    expect(handoff).toContain('data-origin-capsule="workflow_handoff"');
    expect(handoff).toContain('方案讨论与决策锁定');
    // Static non-clickable capsule renders a span instead of button
    expect(handoff.startsWith('<span')).toBe(true);
  });
});
