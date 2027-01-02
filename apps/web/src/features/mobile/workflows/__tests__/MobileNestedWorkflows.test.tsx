import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowRun } from '@izzy/shared';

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
import { MobileWorkflowRunScreen } from '../MobileWorkflowRunScreen';
import { MobileWorkflowsScreen } from '../MobileWorkflowsScreen';

const initialState = useWorkbenchStore.getState();

function makeChildRun(overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 'wfr_child',
    workspaceId: 'ws_test',
    templateId: 'tpl_child',
    seedSessionId: null,
    parentRunId: 'wfr_root',
    parentNodeId: 'n_sub',
    parentSessionId: null,
    depth: 1,
    roundInParent: 2,
    completedExitId: null,
    name: '开发与对抗审查',
    goal: '子流目标',
    status: 'paused_limit',
    graph: {
      nodes: [
        {
          id: 'c_dev',
          kind: 'agent',
          title: '实现功能',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'c_rev',
          kind: 'agent',
          title: '独立审查',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'ce_fwd',
          from: 'c_dev',
          to: 'c_rev',
          label: '提交审查',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'ce_loop',
          from: 'c_rev',
          to: 'c_dev',
          label: '打回修复',
          maxTraversals: 4,
          onLimitReached: 'pause',
        },
        {
          id: 'ce_pass',
          from: 'c_rev',
          to: null,
          targetExitId: 'exit_pass',
          label: '审查通过',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'ce_arch',
          from: 'c_rev',
          to: null,
          targetExitId: 'exit_arch',
          label: '架构硬伤',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
      exits: [
        { id: 'exit_pass', label: '审查通过' },
        { id: 'exit_arch', label: '架构硬伤' },
      ],
    },
    nodeStates: {
      c_dev: {
        status: 'done',
        round: 4,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_cdev'],
      },
      c_rev: {
        status: 'waiting_input',
        round: 4,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_crev'],
      },
    },
    edgeTraversals: { ce_loop: 4 },
    lastTraversedEdgeId: 'ce_loop',
    currentNodeId: 'c_rev',
    limitEdgeId: 'ce_loop',
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: false,
    createdAt: 100,
    updatedAt: 210,
    completedAt: null,
    ...overrides,
  };
}

function makeRootWithSubworkflow(child: WorkflowRun): WorkflowRun {
  return {
    id: 'wfr_root',
    workspaceId: 'ws_test',
    templateId: 'tpl_root',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '大需求端到端交付',
    goal: '根流程',
    status: 'running',
    graph: {
      nodes: [
        {
          id: 'n_sub',
          kind: 'subworkflow',
          title: '开发与对抗审查',
          subTemplateId: 'tpl_child',
          reentry: 'reuse',
        },
        {
          id: 'n_dev_form_a',
          kind: 'agent',
          title: '前端修补',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'gemini-3-pro',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e_sub_next',
          from: 'n_sub',
          sourceExitId: 'exit_pass',
          to: 'n_dev_form_a',
          label: '审查通过',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    nodeStates: {
      n_sub: {
        status: 'running',
        round: 2,
        summary: '',
        artifactIds: [],
        sessionIds: [],
        childRunIds: [child.id],
      },
      n_dev_form_a: {
        status: 'waiting_subworkflow',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_fa'],
        waitingSubworkflowRunId: child.id,
        dispatchedChildRunIds: [child.id],
      },
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    currentNodeId: 'n_sub',
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
  };
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('Mobile nested workflows parity', () => {
  it('renders single aura liquid-glass subworkflow card with borderless timeline and Form A chip on root run', () => {
    const child = makeChildRun();
    const root = makeRootWithSubworkflow(child);
    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
      workflowRunStackByWorkspace: { ws_test: [root.id] },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={root.id} />);

    expect(html).not.toContain('data-mobile-breadcrumb-bar');
    expect(html).not.toContain('data-mobile-bubbled-alert');
    expect(html).not.toContain('data-mobile-mini-step');
    expect(html).toContain('data-mobile-subworkflow-card="n_sub"');
    expect(html).toContain('data-mobile-timeline-step="c_dev"');
    expect(html).toContain('data-mobile-timeline-step="c_rev"');
    expect(html).toContain(`data-mobile-subflow-chip="${child.id}"`);
    expect(html).toContain('等待子流');
    const cardStart = html.indexOf('data-mobile-subworkflow-card="n_sub"');
    const nextNodeStart = html.indexOf('data-mobile-node-card="n_dev_form_a"');
    const cardSlice = html.slice(cardStart, nextNodeStart);
    expect((cardSlice.match(/data-aura-surface=/g) ?? []).length).toBe(1);
  });

  it('renders blurred parent backdrop, shared-anchor HUD pill, compass capsule, limit banner, exit fork, and sibling wing on child run', () => {
    const child = makeChildRun();
    const root = makeRootWithSubworkflow(child);
    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
      workflowRunStackByWorkspace: { ws_test: [root.id, child.id] },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={root.id} />);

    expect(html).not.toContain('data-mobile-breadcrumb-bar');
    expect(html).not.toContain('回图');
    expect(html).toContain('data-mobile-depth="1"');
    expect(html).toContain(`data-mobile-parent-ghost="${root.id}"`);
    expect(html).toContain('data-mobile-hud-pill=""');
    expect(html).toContain('data-mobile-float-up=""');
    expect(html).toContain(`data-hud-anchor="${root.id}"`);
    expect(html).toContain(`data-hud-anchor="${child.id}"`);
    expect(html).toContain('data-mobile-compass-capsule=""');
    expect(html).toContain('data-mobile-limit-banner="true"');
    expect(html).toContain('data-mobile-limit-branch-btn="ce_pass"');
    expect(html).toContain('走「审查通过」');
    expect(html).toContain('走「架构硬伤」');
    expect(html).toContain('加一轮');
    expect(html).toContain('终止');
    expect(html).toContain('data-mobile-exit-fork');
    expect(html).toContain('data-mobile-exit-capsule="exit_pass"');
    expect(html).toContain('data-mobile-exit-capsule="exit_arch"');
    expect(html).toContain('data-mobile-wing="next"');
    expect(html).not.toContain('命名出口');
  });

  it('highlights hit exit capsule when child run completed via named exit', () => {
    const child = makeChildRun({ status: 'completed', completedExitId: 'exit_pass' });
    const root = makeRootWithSubworkflow(child);
    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
      workflowRunStackByWorkspace: { ws_test: [root.id, child.id] },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={root.id} />);

    expect(html).toMatch(/data-mobile-exit-capsule="exit_pass"[^>]*data-exit-completed="true"/);
    expect(html).not.toMatch(/data-mobile-exit-capsule="exit_arch"[^>]*data-exit-completed="true"/);
  });

  it('excludes child runs from MobileWorkflowsScreen active list and bubbles deep limit status', () => {
    const child = makeChildRun();
    const root = makeRootWithSubworkflow(child);
    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowsScreen onOpenRun={() => {}} onOpenSession={() => {}} />,
    );

    const matches = html.match(/data-mobile-open-workflow="[^"]+"/g) ?? [];
    expect(matches).toEqual([`data-mobile-open-workflow="${root.id}"`]);
    expect(html).toContain('达上限');
  });

  it('shows 待推进 badge for stopped_without_handoff instead of falling back to 草稿', () => {
    const stoppedRoot = makeRootWithSubworkflow(makeChildRun({ status: 'completed' }));
    stoppedRoot.status = 'stopped_without_handoff';
    stoppedRoot.nodeStates.n_sub = {
      ...stoppedRoot.nodeStates.n_sub!,
      status: 'running',
      childRunIds: [],
    };
    useWorkbenchStore.setState({
      workflowRunsById: { [stoppedRoot.id]: stoppedRoot },
    });

    const html = renderToStaticMarkup(
      <MobileWorkflowsScreen onOpenRun={() => {}} onOpenSession={() => {}} />,
    );
    expect(html).toContain('待推进');
    expect(html).not.toContain('草稿');
  });

  it('shows 待推进 on subworkflow card status and timeline step for stopped_without_handoff child run', () => {
    const child = makeChildRun({ status: 'stopped_without_handoff', limitEdgeId: null });
    const root = makeRootWithSubworkflow(child);
    useWorkbenchStore.setState({
      workflowRunsById: { [root.id]: root, [child.id]: child },
      workflowRunStackByWorkspace: { ws_test: [root.id] },
    });

    const html = renderToStaticMarkup(<MobileWorkflowRunScreen rootRunId={root.id} />);

    const cardStart = html.indexOf('data-mobile-subworkflow-card="n_sub"');
    const stepStart = html.indexOf('data-mobile-timeline-step="c_rev"');
    const nextNodeStart = html.indexOf('前端修补');
    const headerSlice = html.slice(cardStart, html.indexOf('data-mobile-timeline-step="c_dev"'));
    const stepSlice = html.slice(stepStart, nextNodeStart);

    expect(headerSlice).toContain('待推进');
    expect(headerSlice).not.toContain('待确认');
    expect(stepSlice).toContain('待推进');
    expect(stepSlice).not.toContain('待确认');
  });
});
