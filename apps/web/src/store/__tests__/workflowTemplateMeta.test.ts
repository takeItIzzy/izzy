import type { WorkflowTemplate } from '@izzy/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workflowApi } from '@/api/workflowApi';
import { DEFAULT_RIGHT_DRAWER_PREFERENCES } from '../rightDrawerPreferences';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

function makeTemplate(overrides?: Partial<WorkflowTemplate>): WorkflowTemplate {
  return {
    id: 'wf_1',
    name: '原模板名称',
    description: '原模板描述',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '方案',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '明确范围',
        },
      ],
      edges: [],
    },
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

describe('workflow template metadata & inspector selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const tpl = makeTemplate();
    useWorkbenchStore.setState({
      ...INITIAL_WORKFLOW_STORE_STATE,
      workflowsById: { [tpl.id]: tpl },
      workflowOrder: [tpl.id],
      activeWorkflowTemplateId: tpl.id,
      mainView: 'workflows',
      rightDrawerMode: 'workflow',
      rightDrawerPrefs: DEFAULT_RIGHT_DRAWER_PREFERENCES,
      workflowTemplateInspectorTarget: { type: 'node', id: 'n1' },
    });
  });

  it('optimistically updates trimmed name and description, skips blank name, and allows clearing description', async () => {
    const patchSpy = vi.spyOn(workflowApi, 'patchTemplate').mockImplementation(async (id, body) => {
      const cur = useWorkbenchStore.getState().workflowsById[id]!;
      return {
        template: {
          ...cur,
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          updatedAt: cur.updatedAt + 10,
        },
      };
    });

    await useWorkbenchStore.getState().updateWorkflowTemplateMeta('wf_1', { name: '   ' });
    expect(patchSpy).not.toHaveBeenCalled();
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.name).toBe('原模板名称');

    await useWorkbenchStore
      .getState()
      .updateWorkflowTemplateMeta('wf_1', { name: '  新名称  ', description: '完整 SOP 描述' });
    expect(patchSpy).toHaveBeenCalledWith('wf_1', {
      name: '新名称',
      description: '完整 SOP 描述',
    });
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.name).toBe('新名称');
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.description).toBe('完整 SOP 描述');

    await useWorkbenchStore.getState().updateWorkflowTemplateMeta('wf_1', { description: '' });
    expect(patchSpy).toHaveBeenLastCalledWith('wf_1', { description: '' });
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.description).toBe('');
  });

  it('ignores stale out-of-order responses and rolls back on failure', async () => {
    const first = Promise.withResolvers<{ template: WorkflowTemplate }>();
    const second = Promise.withResolvers<{ template: WorkflowTemplate }>();
    vi.spyOn(workflowApi, 'patchTemplate')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const p1 = useWorkbenchStore
      .getState()
      .updateWorkflowTemplateMeta('wf_1', { description: 'first' });
    const p2 = useWorkbenchStore
      .getState()
      .updateWorkflowTemplateMeta('wf_1', { description: 'second' });

    second.resolve({ template: makeTemplate({ description: 'second', updatedAt: 200 }) });
    await p2;
    first.resolve({ template: makeTemplate({ description: 'first', updatedAt: 150 }) });
    await p1;
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.description).toBe('second');

    vi.spyOn(workflowApi, 'patchTemplate').mockRejectedValueOnce(new Error('network error'));
    await useWorkbenchStore
      .getState()
      .updateWorkflowTemplateMeta('wf_1', { description: 'broken' });
    expect(useWorkbenchStore.getState().workflowsById.wf_1?.description).toBe('second');
  });

  it('clears node selection on template switch and canvas clear without closing the drawer', () => {
    useWorkbenchStore.setState({
      workflowsById: {
        wf_1: makeTemplate({ id: 'wf_1' }),
        wf_2: makeTemplate({ id: 'wf_2', name: '第二个模板' }),
      },
      workflowOrder: ['wf_1', 'wf_2'],
      rightDrawerMode: 'closed',
      workflowTemplateInspectorTarget: { type: 'node', id: 'n1' },
    });

    useWorkbenchStore.getState().selectWorkflowTemplate('wf_2');
    expect(useWorkbenchStore.getState().activeWorkflowTemplateId).toBe('wf_2');
    expect(useWorkbenchStore.getState().workflowTemplateInspectorTarget).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');

    useWorkbenchStore.setState({
      rightDrawerMode: 'workflow',
      workflowTemplateInspectorTarget: { type: 'node', id: 'n1' },
      workflowStackedArtifactId: 'art_1',
    });
    useWorkbenchStore.getState().clearWorkflowInspectorSelection();
    expect(useWorkbenchStore.getState().workflowTemplateInspectorTarget).toBeNull();
    expect(useWorkbenchStore.getState().workflowStackedArtifactId).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('workflow');
  });
});
