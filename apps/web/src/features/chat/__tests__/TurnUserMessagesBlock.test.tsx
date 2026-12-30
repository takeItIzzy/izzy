import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TurnUserMessage } from '@izzy/shared';
import { TurnUserMessagesBlock } from '../TurnUserMessagesBlock';

const WAKEUP_ORIGIN = {
  kind: 'subworkflow_wakeup' as const,
  label: '前端三步开发 · 已完成',
  childRunId: 'wfr_child',
  childRunName: '前端三步开发',
  completedExitId: null,
  outcome: 'completed' as const,
};

describe('TurnUserMessagesBlock', () => {
  it('renders pure subworkflow_wakeup turn as WakeupEventStrip without user bubble', () => {
    const html = renderToStaticMarkup(
      <TurnUserMessagesBlock
        turnId="trn_1"
        messages={[{ text: 'Child summary text', attachments: [], origin: WAKEUP_ORIGIN }]}
        sessionsById={{}}
        workflowRunsById={{}}
        onPreviewAttachment={() => {}}
        onOpenOrigin={() => {}}
      />,
    );
    expect(html).toContain('data-wakeup-strip="trn_1"');
    expect(html).not.toContain('data-user-text-body="true"');
  });

  it('preserves human message bubble alongside wakeup strip for mixed turns in either order', () => {
    const humanMsg: TurnUserMessage = { text: '人类插话指令', attachments: [] };
    const wakeupMsg: TurnUserMessage = {
      text: '[Subworkflow Wakeup]',
      attachments: [],
      origin: WAKEUP_ORIGIN,
    };

    const humanFirstHtml = renderToStaticMarkup(
      <TurnUserMessagesBlock
        turnId="trn_hf"
        messages={[humanMsg, wakeupMsg]}
        sessionsById={{}}
        workflowRunsById={{}}
        onPreviewAttachment={() => {}}
        onOpenOrigin={() => {}}
      />,
    );
    expect(humanFirstHtml).toContain('人类插话指令');
    expect(humanFirstHtml).toContain('data-user-text-body="true"');
    expect(humanFirstHtml).toContain('data-wakeup-strip="trn_hf-wakeup-1"');

    const wakeupFirstHtml = renderToStaticMarkup(
      <TurnUserMessagesBlock
        turnId="trn_wf"
        messages={[wakeupMsg, humanMsg]}
        sessionsById={{}}
        workflowRunsById={{}}
        onPreviewAttachment={() => {}}
        onOpenOrigin={() => {}}
      />,
    );
    expect(wakeupFirstHtml).toContain('人类插话指令');
    expect(wakeupFirstHtml).toContain('data-user-text-body="true"');
    expect(wakeupFirstHtml).toContain('data-wakeup-strip="trn_wf-wakeup-0"');
  });
});
