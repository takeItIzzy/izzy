import { describe, expect, it } from 'vitest';
import { isSessionActivelyBoundToWorkflow, parseWorkflowNodeRunLink } from '../index';

describe('workflow node binding helpers', () => {
  it('parses workflow node run links and checks active session binding', () => {
    expect(parseWorkflowNodeRunLink('wfr_1:n_plan')).toEqual({
      runId: 'wfr_1',
      nodeId: 'n_plan',
    });
    expect(parseWorkflowNodeRunLink('wfr_1:n:extra')).toEqual({
      runId: 'wfr_1',
      nodeId: 'n:extra',
    });
    expect(parseWorkflowNodeRunLink(null)).toBeNull();
    expect(parseWorkflowNodeRunLink(undefined)).toBeNull();
    expect(parseWorkflowNodeRunLink('')).toBeNull();
    expect(parseWorkflowNodeRunLink(':n_plan')).toBeNull();
    expect(parseWorkflowNodeRunLink('wfr_1:')).toBeNull();
    expect(parseWorkflowNodeRunLink('wfr_1')).toBeNull();

    const baseRun = {
      id: 'wfr_1',
      status: 'running' as const,
      currentNodeId: 'n_impl',
      nodeStates: {
        n_plan: {
          status: 'done' as const,
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_plan'],
        },
        n_impl: {
          status: 'running' as const,
          round: 2,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_impl_old', 'ses_impl_new'],
        },
      },
    };

    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_impl' },
        baseRun,
      ),
    ).toBe(true);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_impl' },
        { ...baseRun, status: 'completed' },
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_impl' },
        { ...baseRun, status: 'draft' },
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_plan', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_plan' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_old', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_impl' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'primary', workflowNodeRunId: 'wfr_1:n_impl' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'side', workflowNodeRunId: 'wfr_1:n_impl' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'wfr_other:n_impl' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'badlink' },
        baseRun,
      ),
    ).toBe(false);
    expect(
      isSessionActivelyBoundToWorkflow(
        { id: 'ses_impl_new', kind: 'workflow_node', workflowNodeRunId: 'wfr_1:n_impl' },
        null,
      ),
    ).toBe(false);
  });
});
