import type {
  AgentWorkflowNodeDef,
  SubworkflowNodeDef,
  TabCloseScope,
  WorkflowEdgeDef,
  WorkflowGraph,
  WorkflowLimitPolicy,
  WorkflowNodeDef,
  WorkflowNodeMode,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
  WorkflowReentryStrategy,
  WorkflowRun,
  WorkflowRunStatus,
  WorkflowTemplate,
} from '@izzy/shared';

export type {
  AgentWorkflowNodeDef,
  SubworkflowNodeDef,
  WorkflowEdgeDef,
  WorkflowGraph,
  WorkflowLimitPolicy,
  WorkflowNodeDef,
  WorkflowNodeMode,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
  WorkflowReentryStrategy,
  WorkflowRun,
  WorkflowRunStatus,
  WorkflowTemplate,
};

export type WorkflowNodePatch =
  | Partial<Omit<AgentWorkflowNodeDef, 'id'>>
  | Partial<Omit<SubworkflowNodeDef, 'id'>>;

export type WorkflowGraphScope = 'template' | 'instance';

export type WorkflowInspectorTarget =
  | { readonly type: 'node'; readonly id: string }
  | { readonly type: 'edge'; readonly id: string }
  | null;

export interface WorkflowStoreState {
  readonly workflowsById: Record<string, WorkflowTemplate>;
  readonly workflowOrder: string[];
  readonly workflowRunsById: Record<string, WorkflowRun>;
  readonly workflowRunIdsByWorkspace: Record<string, string[]>;
  readonly openWorkflowRunTabsByWorkspace: Record<string, string[]>;
  readonly activeWorkflowRunIdByWorkspace: Record<string, string | null>;
  readonly workflowRunStackByWorkspace: Record<string, string[]>;
  readonly activeWorkflowTemplateId: string | null;
  readonly workflowTemplateStack: string[];
  readonly workflowInspectorTarget: WorkflowInspectorTarget;
  readonly workflowTemplateInspectorTarget: WorkflowInspectorTarget;
  readonly workflowStackedArtifactId: string | null;
  readonly selectedNodeRoundSessionByKey: Record<string, string>;
  readonly draftWorkflowIdByComposerKey: Record<string, string | null>;
  readonly adoptWorkflowSessionId: string | null;
  readonly addEdgeDialogScope: WorkflowGraphScope | null;
}

export interface WorkflowStoreActions {
  openWorkflowTemplates: () => void;
  selectWorkflowRunTab: (workspaceId: string, runId: string) => void;
  drillIntoWorkflowRun: (workspaceId: string, childRunId: string) => void;
  navigateWorkflowRunStack: (workspaceId: string, targetIndex: number) => void;
  openWorkflowRunPath: (workspaceId: string, runPath: readonly string[]) => void;
  closeWorkflowRunTab: (workspaceId: string, runId: string, scope?: TabCloseScope) => Promise<void>;
  renameWorkflowRun: (runId: string, name: string) => Promise<void>;
  openWorkflowNodeSession: (sessionId: string) => void;
  openWorkflowInspector: (target: WorkflowInspectorTarget) => void;
  clearWorkflowInspectorSelection: () => void;
  closeWorkflowInspector: () => void;
  openWorkflowStackedArtifact: (artifactId: string, nodeId?: string) => void;
  closeWorkflowStackedArtifact: () => void;
  setSelectedNodeRoundSession: (runId: string, nodeId: string, sessionId: string) => void;

  selectWorkflowTemplate: (templateId: string) => void;
  drillIntoWorkflowTemplate: (templateId: string) => void;
  navigateWorkflowTemplateStack: (targetIndex: number) => void;
  createWorkflowTemplate: () => Promise<void>;
  updateWorkflowTemplateMeta: (
    templateId: string,
    patch: { readonly name?: string; readonly description?: string },
  ) => Promise<void>;
  duplicateWorkflowTemplate: (templateId: string) => Promise<void>;
  deleteWorkflowTemplate: (templateId: string) => Promise<void>;
  useWorkflowTemplate: (templateId: string) => void;

  addWorkflowNode: (scope: WorkflowGraphScope) => void;
  addWorkflowSubworkflowNode: (scope: WorkflowGraphScope) => void;
  updateWorkflowNode: (scope: WorkflowGraphScope, nodeId: string, patch: WorkflowNodePatch) => void;
  deleteWorkflowNode: (scope: WorkflowGraphScope, nodeId: string) => void;
  addWorkflowExit: (scope: WorkflowGraphScope, label?: string) => void;
  updateWorkflowExit: (scope: WorkflowGraphScope, exitId: string, label: string) => void;
  deleteWorkflowExit: (scope: WorkflowGraphScope, exitId: string) => void;
  openAddEdgeDialog: (scope: WorkflowGraphScope) => void;
  closeAddEdgeDialog: () => void;
  addWorkflowEdge: (scope: WorkflowGraphScope, edge: Omit<WorkflowEdgeDef, 'id'>) => void;
  updateWorkflowEdge: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
  deleteWorkflowEdge: (scope: WorkflowGraphScope, edgeId: string) => void;

  setDraftWorkflowId: (composerKey: string, workflowId: string | null) => void;
  launchWorkflowFromDraft: (input: {
    readonly workspaceId: string | null;
    readonly directoryId: string | null;
    readonly pendingDirectoryPath?: string;
    readonly templateId: string;
    readonly goal: string;
    readonly composerKey: string;
    readonly attachmentIds?: readonly string[];
  }) => Promise<WorkflowRun | null>;

  startDraftWorkflowRun: (runId: string) => Promise<void>;
  saveWorkflowRunAsTemplate: (runId: string) => Promise<string | null>;

  openAdoptWorkflowDialog: (sessionId: string) => void;
  closeAdoptWorkflowDialog: () => void;
  adoptSessionIntoWorkflow: (input: {
    readonly sessionId: string;
    readonly templateId: string;
    readonly nodeId: string;
    readonly advanceAfterAdopt: boolean;
  }) => Promise<WorkflowRun | null>;

  advanceWorkflowRun: (runId: string, explicitEdgeId?: string) => Promise<void>;
  togglePauseWorkflowRun: (runId: string) => Promise<void>;
  terminateWorkflowRun: (runId: string) => Promise<void>;
  retryWorkflowRunNode: (runId: string) => Promise<void>;
  resolveWorkflowRunLimit: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => Promise<void>;
}

export type WorkflowStoreSlice = WorkflowStoreState & WorkflowStoreActions;

export const INITIAL_WORKFLOW_STORE_STATE: WorkflowStoreState = {
  workflowsById: {},
  workflowOrder: [],
  workflowRunsById: {},
  workflowRunIdsByWorkspace: {},
  openWorkflowRunTabsByWorkspace: {},
  activeWorkflowRunIdByWorkspace: {},
  workflowRunStackByWorkspace: {},
  activeWorkflowTemplateId: null,
  workflowTemplateStack: [],
  workflowInspectorTarget: null,
  workflowTemplateInspectorTarget: null,
  workflowStackedArtifactId: null,
  selectedNodeRoundSessionByKey: {},
  draftWorkflowIdByComposerKey: {},
  adoptWorkflowSessionId: null,
  addEdgeDialogScope: null,
};
