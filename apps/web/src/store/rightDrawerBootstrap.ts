import type { RightDrawerMode } from './storeTypes';
import type { MainView } from './taskStoreTypes';
import {
  pruneRightDrawerPreferences,
  resolveViewRightDrawerState,
  type RightDrawerPreferences,
} from './rightDrawerPreferences';

export function reconcileRightDrawerOnBootstrap(
  state: {
    readonly mainView: MainView;
    readonly rightDrawerMode: RightDrawerMode;
    readonly activeTaskId: string | null;
    readonly butlerPreviewArtifactId?: string | null;
    readonly rightDrawerPrefs: RightDrawerPreferences;
  },
  ctx: {
    readonly wasReady: boolean;
    readonly validActive: string | null;
    readonly currentActive: string | null;
    readonly validWorkspaceIds: ReadonlySet<string>;
    readonly tasksById: Readonly<Record<string, unknown>>;
    readonly artifactsById?: Readonly<Record<string, unknown>>;
    readonly hasWorkflowTemplates: boolean;
  },
): {
  rightDrawerPrefs: RightDrawerPreferences;
  rightDrawerMode?: RightDrawerMode;
  mainPaneCollapsed?: boolean;
  activeTaskId?: string | null;
  stackedArtifactId?: null;
  butlerPreviewArtifactId?: null;
  workflowTemplateInspectorTarget?: null;
  workflowStackedArtifactId?: null;
} {
  const pruned = pruneRightDrawerPreferences(state.rightDrawerPrefs, {
    validWorkspaceIds: ctx.validWorkspaceIds,
    validTaskIds: new Set(Object.keys(ctx.tasksById)),
    hasWorkflowTemplates: ctx.hasWorkflowTemplates,
  });

  if (!ctx.wasReady || (state.mainView === 'workspace' && ctx.validActive !== ctx.currentActive)) {
    return {
      rightDrawerPrefs: pruned,
      ...(state.butlerPreviewArtifactId ? { butlerPreviewArtifactId: null } : {}),
      ...resolveViewRightDrawerState(pruned, {
        mainView: state.mainView,
        activeWorkspaceId: ctx.validActive,
        tasksById: ctx.tasksById,
        hasWorkflowTemplates: ctx.hasWorkflowTemplates,
      }),
    };
  }

  if (
    state.rightDrawerMode === 'task' &&
    (!state.activeTaskId || !ctx.tasksById[state.activeTaskId])
  ) {
    return {
      rightDrawerPrefs: pruned,
      rightDrawerMode: 'closed',
      mainPaneCollapsed: false,
      activeTaskId: null,
      stackedArtifactId: null,
    };
  }

  if (
    state.mainView === 'workflows' &&
    state.rightDrawerMode === 'workflow' &&
    !ctx.hasWorkflowTemplates
  ) {
    return {
      rightDrawerPrefs: pruned,
      rightDrawerMode: 'closed',
      mainPaneCollapsed: false,
      workflowTemplateInspectorTarget: null,
      workflowStackedArtifactId: null,
    };
  }

  const previewId = state.butlerPreviewArtifactId ?? null;
  const butlerPreviewMissing =
    previewId !== null && (!ctx.artifactsById || !ctx.artifactsById[previewId]);
  if (
    butlerPreviewMissing ||
    (state.mainView === 'butler' && state.rightDrawerMode === 'artifacts' && previewId === null)
  ) {
    return {
      rightDrawerPrefs: pruned,
      butlerPreviewArtifactId: null,
      ...(state.mainView === 'butler' && state.rightDrawerMode === 'artifacts'
        ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
        : {}),
    };
  }

  return { rightDrawerPrefs: pruned };
}
