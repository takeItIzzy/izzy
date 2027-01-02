import type { ReactNode } from 'react';
import type { Session, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/ui/context-menu', () => ({
  ContextMenu: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
  ContextMenuTrigger: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>,
  ContextMenuContent: ({ children }: { readonly children: ReactNode }) => (
    <div data-menu-content="">{children}</div>
  ),
  ContextMenuItem: ({
    children,
    disabled,
  }: {
    readonly children: ReactNode;
    readonly disabled?: boolean;
  }) => <div data-menu-item={disabled ? 'disabled' : 'enabled'}>{children}</div>,
  ContextMenuSeparator: () => <hr />,
  ContextMenuShortcut: ({ children }: { readonly children: ReactNode }) => <span>{children}</span>,
}));

import { TabContextMenu } from '../TabContextMenu';
import { WorkflowGroupTabCluster } from '../WorkflowGroupTabCluster';

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeRun(id: string): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Flow 1',
    goal: '',
    status: 'running',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
  };
}

describe('TabContextMenu bulk-close guard (P1-3)', () => {
  it('shows bulk close items by default and hides them when allowBulkClose is false', () => {
    const ses = makeSession('ses_1');
    const defaultHtml = renderToStaticMarkup(
      <TabContextMenu
        session={ses}
        isArchived={false}
        sideChatOpen={false}
        hasOtherOpenTabs
        hasRightOpenTabs
        onCopySessionId={vi.fn()}
        onStartRename={vi.fn()}
        onToggleSideChat={vi.fn()}
        onClose={vi.fn()}
      >
        <span>Trigger</span>
      </TabContextMenu>,
    );
    expect(defaultHtml).toContain('关闭标签页');
    expect(defaultHtml).toContain('关闭其他标签页');
    expect(defaultHtml).toContain('关闭右侧标签页');

    const singleOnlyHtml = renderToStaticMarkup(
      <TabContextMenu
        session={ses}
        isArchived={false}
        sideChatOpen={false}
        hasOtherOpenTabs
        hasRightOpenTabs
        allowBulkClose={false}
        onCopySessionId={vi.fn()}
        onStartRename={vi.fn()}
        onToggleSideChat={vi.fn()}
        onClose={vi.fn()}
      >
        <span>Trigger</span>
      </TabContextMenu>,
    );
    expect(singleOnlyHtml).toContain('关闭标签页');
    expect(singleOnlyHtml).not.toContain('关闭其他标签页');
    expect(singleOnlyHtml).not.toContain('关闭右侧标签页');
  });

  it('omits bulk close items on workflow group child node tabs', () => {
    const rootRun = makeRun('wf_1');
    const childSes = makeSession('ses_child', {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:n1',
    });
    const html = renderToStaticMarkup(
      <WorkflowGroupTabCluster
        group={{
          rootRun,
          pinnedSessions: [childSes],
          previewSession: null,
          orderedChildSessions: [childSes],
          isGroupActive: true,
          isRootTabActive: false,
          isExpanded: true,
          aggregateAttention: null,
        }}
        workflowRunsById={{ wf_1: rootRun }}
        activeMainSessionId="ses_child"
        isArchived={false}
        canClose
        hasOtherOpenTabs
        hasRightOpenTabs
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        collapseGhost={null}
        ghostRef={{ current: null }}
        setRootTabRef={vi.fn()}
        setChildGroupRef={vi.fn()}
        setChildTabRef={vi.fn()}
        onSelectNodeSession={vi.fn()}
        onCloseWorkflowRun={vi.fn()}
        onCloseNodeTab={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    const childStart = html.indexOf('data-session-tab="ses_child"');
    expect(childStart).toBeGreaterThan(-1);
    const childSection = html.slice(Math.max(0, childStart - 400));
    expect(childSection).toContain('关闭标签页');
    expect(childSection).not.toContain('关闭其他标签页');
    expect(childSection).not.toContain('关闭右侧标签页');
  });
});
