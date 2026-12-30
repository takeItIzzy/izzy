import type { ServerWsEvent } from '@izzy/shared';
import { updateWorkflowsRightDrawerPref } from './rightDrawerPreferences';
import type { WorkbenchState } from './storeTypes';
import { applyWorkflowWsEvent } from './workflowEntitiesReducer';

export function applyWorkflowWsEventWithDrawer(
  state: WorkbenchState,
  event: ServerWsEvent,
): Partial<WorkbenchState> {
  const next = applyWorkflowWsEvent(state, event);
  if (event.type === 'workflow_template_deleted') {
    const remainingOrder = next.workflowOrder ?? state.workflowOrder;
    if (remainingOrder.length === 0) {
      const nextPrefs = updateWorkflowsRightDrawerPref(state.rightDrawerPrefs, { mode: 'closed' });
      return {
        ...next,
        ...(nextPrefs !== state.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
        ...(state.mainView === 'workflows' && state.rightDrawerMode === 'workflow'
          ? {
              rightDrawerMode: 'closed' as const,
              mainPaneCollapsed: false,
              workflowTemplateInspectorTarget: null,
              workflowStackedArtifactId: null,
            }
          : {}),
      };
    }
  }
  return next;
}
