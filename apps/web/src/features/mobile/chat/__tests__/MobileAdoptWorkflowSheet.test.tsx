import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session, WorkflowTemplate, Workspace } from '@izzy/shared';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileAdoptWorkflowSheet } from '../MobileAdoptWorkflowSheet';
import { MobileWorkspaceMoreSheet } from '../MobileWorkspaceMoreSheet';

const initialState = useWorkbenchStore.getState();

const ws: Workspace = {
  id: 'ws_adopt',
  directoryId: null,
  primarySessionId: 'ses_p1',
  activeSessionId: 'ses_p1',
  title: 'Adopt WS',
  kind: 'scratch',
  status: 'active',
  sourcePath: '',
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 100,
  createdAt: 100,
};

const primarySes: Session = {
  id: 'ses_p1',
  workspaceId: ws.id,
  kind: 'primary',
  title: 'Normal Chat',
  provider: 'codex',
  providerLocked: true,
  modelId: 'm1',
  thinkingLevel: 'high',
  status: 'idle',
  turnCount: 1,
  openedAt: 10,
  createdAt: 10,
  updatedAt: 10,
};

const template: WorkflowTemplate = {
  id: 'tpl_1',
  name: 'E2E Flow',
  description: '',
  graph: {
    nodes: [
      {
        id: 'n1',
        kind: 'agent',
        title: 'Design',
        mode: 'manual',
        reentry: 'reuse',
        provider: 'codex',
        modelId: 'm1',
        thinkingLevel: 'high',
        sop: 'Design',
      },
      {
        id: 'n2',
        kind: 'subworkflow',
        title: 'Sub',
        reentry: 'new',
        subTemplateId: 'tpl_child',
      },
    ],
    edges: [],
  },
  createdAt: 10,
  updatedAt: 10,
};

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('Mobile adopt workflow entry and sheet', () => {
  it('shows 接入工作流 in MobileWorkspaceMoreSheet only for idle active primary sessions', () => {
    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      sessionsById: { [primarySes.id]: primarySes },
      workflowsById: { [template.id]: template },
      workflowOrder: [template.id],
    });
    const eligibleHtml = renderToStaticMarkup(
      <MobileWorkspaceMoreSheet
        open
        workspaceId={ws.id}
        activeSessionId={primarySes.id}
        onClose={() => {}}
      />,
    );
    expect(eligibleHtml).toContain('data-mobile-adopt-workflow-btn');
    expect(eligibleHtml).toContain('接入工作流');

    useWorkbenchStore.setState({
      sessionsById: { [primarySes.id]: { ...primarySes, status: 'running' } },
    });
    const runningHtml = renderToStaticMarkup(
      <MobileWorkspaceMoreSheet
        open
        workspaceId={ws.id}
        activeSessionId={primarySes.id}
        onClose={() => {}}
      />,
    );
    expect(runningHtml).not.toContain('data-mobile-adopt-workflow-btn');
  });

  it('renders approved copy and only agent nodes in MobileAdoptWorkflowSheet', () => {
    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      sessionsById: { [primarySes.id]: primarySes },
      workflowsById: { [template.id]: template },
      workflowOrder: [template.id],
    });
    const html = renderToStaticMarkup(
      <MobileAdoptWorkflowSheet open sessionId={primarySes.id} onClose={() => {}} />,
    );
    expect(html).toContain('接入工作流');
    expect(html).toContain('工作流模板');
    expect(html).toContain('绑定到节点');
    expect(html).toContain('Design');
    expect(html).not.toContain('Sub');
    expect(html).toContain('接入后立即推进下一节点');
    expect(html).toContain('停留在当前节点');
    expect(html).toContain('确认接入');
  });
});
