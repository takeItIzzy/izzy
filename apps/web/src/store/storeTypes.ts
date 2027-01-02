import type {
  Annotation,
  ArtifactCanvasLayoutUpdateItem,
  ArtifactMeta,
  CloseSessionScope,
  DirtyArchiveConflictDetails,
  LocalFilePreviewDescriptor,
  ModelDescriptor,
  PatchWorkspaceTarget,
  ProviderId,
  QueueBatch,
  QuoteReference,
  Session,
  TextQuoteAnchor,
  ThinkingLevel,
  TurnArtifactBinding,
  UserInputAnswer,
  WebAnnotationGroupRef,
  Workspace,
} from '@izzy/shared';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import type { ToastTone } from '@/components/patterns/notifyToast';
import type { BrowserStoreSlice } from './browserStoreTypes';
import type { ComposerAttachmentsSlice } from './composerAttachmentsSlice';
import type { NormalizedEntitiesState } from './entitiesSlice';
import type { PendingDirtyLruPrompt } from './pendingDirtyLru';
import type { RightDrawerPreferences } from './rightDrawerPreferences';
import type { ShareStoreSlice } from './shareStoreSlice';
import type { TaskStoreSlice } from './taskStoreTypes';
import type { WebAnnotationStoreSlice } from './webAnnotationStoreTypes';
import type { WorkflowStoreSlice, WorkflowTabGroupClientState } from './workflowStoreTypes';
import type { WorkspaceCreationJob } from './workspaceCreationSlice';
import type { PendingAttachment } from '@/lib/attachments';

export type { PendingDirtyLruPrompt };

export type ThemeMode = 'light' | 'dark';
export type RightDrawerMode = 'closed' | 'artifacts' | 'browser' | 'task' | 'workflow' | 'butler';
export type DaemonStatus = 'connecting' | 'ready' | 'unauthorized' | 'error';

export interface ModelPreference {
  readonly provider: ProviderId;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
}

export interface DraftComposerState extends ModelPreference {
  readonly directoryId: string | null;
  readonly pendingDirectoryPath?: string;
}

export interface WorkspaceDraftTabState extends ModelPreference {
  readonly open: boolean;
}

export interface AnchorRectSnapshot {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface ActiveAnnotationPopover {
  readonly annotationId: string;
  readonly rect: AnchorRectSnapshot;
}

export interface JumpAnchorRequest {
  readonly turnId: string;
  readonly itemId?: string;
  readonly annotationId?: string;
  readonly quote?: string;
  readonly openPopover?: boolean;
  readonly nonce: number;
}

export const LAST_MODEL_STORAGE_KEY = 'wb-last-model';

export const DEFAULT_DRAFT_COMPOSER: DraftComposerState = {
  directoryId: null,
  provider: 'codex',
  modelId: 'gpt-6.3-astra',
  thinkingLevel: 'high',
};

export function getSavedModelPreference(): ModelPreference | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_MODEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const { provider, modelId, thinkingLevel } = parsed;
    if (provider !== 'codex' && provider !== 'antigravity') return null;
    if (typeof modelId !== 'string' || !modelId.trim()) return null;
    if (typeof thinkingLevel !== 'string' || !thinkingLevel.trim()) return null;
    return {
      provider,
      modelId: modelId.trim(),
      thinkingLevel: thinkingLevel.trim(),
    };
  } catch {
    return null;
  }
}

export function saveModelPreference(pref: ModelPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_MODEL_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    /* ignore storage errors */
  }
}

export function resolveDraftModel(
  models: readonly ModelDescriptor[],
  preferred?: ModelPreference,
): ModelPreference {
  if (preferred) {
    if (models.length === 0) {
      return {
        provider: preferred.provider,
        modelId: preferred.modelId,
        thinkingLevel: preferred.thinkingLevel,
      };
    }
    const matched = models.find(
      (m) => m.provider === preferred.provider && m.id === preferred.modelId,
    );
    if (matched) {
      const validThinking =
        matched.thinkingOptions.length === 0
          ? matched.defaultThinking
          : matched.thinkingOptions.some((opt) => opt.id === preferred.thinkingLevel)
            ? preferred.thinkingLevel
            : matched.defaultThinking;
      return {
        provider: matched.provider,
        modelId: matched.id,
        thinkingLevel: validThinking,
      };
    }
  }
  const first = models[0];
  if (first) {
    return {
      provider: first.provider,
      modelId: first.id,
      thinkingLevel: first.defaultThinking,
    };
  }
  return {
    provider: DEFAULT_DRAFT_COMPOSER.provider,
    modelId: DEFAULT_DRAFT_COMPOSER.modelId,
    thinkingLevel: DEFAULT_DRAFT_COMPOSER.thinkingLevel,
  };
}

export function selectOpenMainTabSessions(opts: {
  readonly workspaceId: string | null;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly includeClosed?: boolean;
}): Session[] {
  const { workspaceId, sessionsById, primarySessionIdsByWorkspace, includeClosed = false } = opts;
  if (!workspaceId) return [];
  const nodeTabs = Object.values(sessionsById)
    .filter(
      (s) =>
        s.workspaceId === workspaceId &&
        s.kind === 'workflow_node' &&
        (includeClosed || s.closedAt === undefined),
    )
    .sort((a, b) => a.openedAt - b.openedAt || a.createdAt - b.createdAt);
  const primary = (primarySessionIdsByWorkspace[workspaceId] ?? [])
    .map((id) => sessionsById[id])
    .filter((s): s is Session => Boolean(s && (includeClosed || s.closedAt === undefined)));
  return [...nodeTabs, ...primary];
}

export function resolveActiveMainSessionId(opts: {
  readonly workspaceId: string | null;
  readonly workspacesById: Readonly<Record<string, Workspace>>;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly primarySessionIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  readonly activeSessionIdByWorkspace: Readonly<Record<string, string | null>>;
  readonly workflowTabGroupByWorkspace?: Readonly<
    Record<string, Readonly<Record<string, WorkflowTabGroupClientState>>>
  >;
}): string | null {
  const { workspaceId } = opts;
  if (!workspaceId) return null;
  const ws = opts.workspacesById[workspaceId];
  if (!ws) return null;
  const isArchived = ws.status === 'archived';

  const hasClientSelection = Object.hasOwn(opts.activeSessionIdByWorkspace, workspaceId);
  const candidateId = hasClientSelection
    ? opts.activeSessionIdByWorkspace[workspaceId]
    : ws.activeSessionId;

  if (candidateId === null) {
    if (!isArchived) return null;
  } else if (typeof candidateId === 'string') {
    const ses = opts.sessionsById[candidateId];
    const wsGroups = opts.workflowTabGroupByWorkspace?.[workspaceId];
    const isPreviewNodeSession = Boolean(
      ses &&
      ses.kind === 'workflow_node' &&
      wsGroups &&
      Object.values(wsGroups).some((g) => g?.previewSessionId === ses.id),
    );
    if (
      ses &&
      ses.workspaceId === workspaceId &&
      (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
      (isArchived || ses.closedAt === undefined || isPreviewNodeSession)
    ) {
      return ses.id;
    }
  }

  const openTabs = selectOpenMainTabSessions({
    workspaceId,
    sessionsById: opts.sessionsById,
    primarySessionIdsByWorkspace: opts.primarySessionIdsByWorkspace,
    includeClosed: isArchived,
  });
  return openTabs[0]?.id ?? null;
}

export function resolveActiveSideSessionId(opts: {
  readonly parentSessionId: string | null | undefined;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly sideSessionIdsByParent: Readonly<Record<string, string[]>>;
  readonly activeSideSessionByParent: Readonly<Record<string, string | null>>;
}): string | null {
  const { parentSessionId } = opts;
  if (!parentSessionId) return null;
  const explicit = opts.activeSideSessionByParent[parentSessionId];
  if (explicit === null) return null;
  if (typeof explicit === 'string') {
    const ses = opts.sessionsById[explicit];
    if (ses && ses.kind === 'side' && ses.parentSessionId === parentSessionId) {
      return ses.id;
    }
  }
  const indexed = opts.sideSessionIdsByParent[parentSessionId];
  if (indexed && indexed.length > 0) {
    for (const id of indexed) {
      const ses = opts.sessionsById[id];
      if (ses && ses.kind === 'side' && ses.parentSessionId === parentSessionId) {
        return ses.id;
      }
    }
    return null;
  }
  let latest: Session | undefined;
  for (const ses of Object.values(opts.sessionsById)) {
    if (ses.kind === 'side' && ses.parentSessionId === parentSessionId) {
      if (!latest || ses.updatedAt > latest.updatedAt) {
        latest = ses;
      }
    }
  }
  return latest?.id ?? null;
}

export interface WorkbenchState
  extends
    NormalizedEntitiesState,
    TaskStoreSlice,
    BrowserStoreSlice,
    WorkflowStoreSlice,
    ComposerAttachmentsSlice,
    WebAnnotationStoreSlice,
    ShareStoreSlice {
  daemonStatus: DaemonStatus;
  daemonError: string | null;

  theme: ThemeMode;
  sidebarOpen: boolean;
  scratchCollapsed: boolean;
  activeWorkspaceId: string | null;
  activeSessionIdByWorkspace: Record<string, string | null>;
  draftTabByWorkspace: Record<string, WorkspaceDraftTabState>;
  composerTextBySessionKey: Record<string, string>;
  lastSelectedModel: ModelPreference | null;
  draftComposer: DraftComposerState;

  rightDrawerMode: RightDrawerMode;
  rightDrawerPrefs: RightDrawerPreferences;
  rightDrawerWidth: number;
  mainPaneCollapsed: boolean;
  activeArtifactIdByWorkspace: Record<string, string | null>;
  ephemeralPreviewByWorkspace: Record<string, LocalFilePreviewDescriptor | null>;
  butlerPreviewArtifactId: string | null;

  activeAnnotationPopover: ActiveAnnotationPopover | null;
  jumpRequest: JumpAnchorRequest | null;
  sideChatOpenBySession: Record<string, boolean>;
  sideChatWidth: number;
  activeSideSessionByParent: Record<string, string | null>;
  sideDraftModel: ModelPreference;
  sideDraftQuotesByParent: Record<string, QuoteReference[]>;

  dirtyArchiveConflict: DirtyArchiveConflictDetails | null;
  archivingWorkspaceIds: Record<string, true>;
  pendingDirtyLru: PendingDirtyLruPrompt | null;
  draftPendingAttachments: PendingAttachment[];
  workspaceCreationJob: WorkspaceCreationJob | null;
  lightboxArtifact: LightboxItem | null;
  submittingUserInputBySession: Record<string, boolean>;

  initialize: (options?: { readonly deferInitialWorkspace?: boolean }) => Promise<void>;
  submitManualToken: (token: string) => Promise<void>;
  refreshModels: (provider?: ProviderId) => Promise<void>;

  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  toggleScratchCollapsed: () => void;
  pushToast: (tone: ToastTone, message: string) => void;

  toggleDirectoryCollapsed: (directoryId: string, expandOnly?: boolean) => Promise<void>;
  removeDirectory: (directoryId: string) => Promise<void>;

  selectWorkspace: (workspaceId: string, forceEvictWorkspaceId?: string) => Promise<void>;
  selectSessionTab: (workspaceId: string, sessionId: string) => Promise<void>;
  markSessionRead: (sessionId: string) => void;
  openDraftTab: (workspaceId: string) => void;
  closeDraftTab: (workspaceId: string) => void;
  setDraftTabModel: (
    workspaceId: string,
    provider: ProviderId,
    modelId: string,
    thinkingLevel: ThinkingLevel,
  ) => void;
  setComposerText: (composerKey: string, text: string) => void;
  sendNewTabMessage: (
    workspaceId: string,
    text: string,
    attachmentIds?: readonly string[],
    forceEvictWorkspaceId?: string,
    webAnnotations?: readonly WebAnnotationGroupRef[],
  ) => Promise<boolean>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  closeSessionTab: (sessionId: string, scope?: CloseSessionScope) => Promise<void>;
  reopenSessionTab: (sessionId: string) => Promise<void>;
  openDraftComposer: (directoryId?: string | null) => void;
  updateDraftComposerTarget: (target: PatchWorkspaceTarget) => void;
  setDraftComposerModel: (
    provider: ProviderId,
    modelId: string,
    thinkingLevel: ThinkingLevel,
  ) => void;
  renameWorkspace: (workspaceId: string, title: string) => Promise<void>;
  updateDraftWorkspaceTarget: (workspaceId: string, target: PatchWorkspaceTarget) => Promise<void>;

  requestArchiveWorkspace: (workspaceId: string, forceDiscardDirty?: boolean) => Promise<void>;
  cancelDirtyArchive: () => void;
  unarchiveWorkspace: (workspaceId: string, forceEvictWorkspaceId?: string) => Promise<void>;
  dismissPendingDirtyLru: () => void;
  resolveDirtyLruByEvicting: (evictWorkspaceId: string) => Promise<void>;

  setSessionModel: (
    sessionId: string,
    provider: ProviderId,
    modelId: string,
    thinkingLevel: ThinkingLevel,
  ) => Promise<void>;
  loadMoreTurns: (sessionId: string) => Promise<boolean>;
  retrySessionTurns: (sessionId: string) => Promise<void>;
  ensureSessionHydrated: (sessionId: string) => Promise<void>;
  hydrateTurnItems: (sessionId: string, turnId: string) => Promise<boolean>;
  addDraftAttachments: (files: readonly File[]) => void;
  removeDraftAttachment: (attachmentId: string) => void;
  clearDraftAttachments: () => void;
  startDraftWorkspaceCreation: (text: string, filesOverride?: readonly File[]) => Promise<boolean>;
  cancelWorkspaceCreation: () => Promise<void>;
  retryWorkspaceCreation: (forceEvictWorkspaceId?: string) => Promise<void>;
  applyWorkspaceSetupProgress: (
    event: Extract<import('@izzy/shared').ServerWsEvent, { type: 'workspace_setup_progress' }>,
  ) => void;
  onSessionStreamActivityForCreation: (sessionId: string) => void;
  sendDraftMessage: (text: string, files?: readonly File[]) => Promise<boolean>;
  sendMessage: (
    sessionId: string,
    text: string,
    attachmentIds?: readonly string[],
    forceEvictWorkspaceId?: string,
    annotationIds?: readonly string[],
    webAnnotations?: readonly WebAnnotationGroupRef[],
  ) => Promise<boolean>;
  resumeSession: (sessionId: string, text?: string) => Promise<boolean>;
  enqueueMessage: (
    sessionId: string,
    text: string,
    attachmentIds?: readonly string[],
    annotationIds?: readonly string[],
    webAnnotations?: readonly WebAnnotationGroupRef[],
  ) => Promise<'queued' | 'dispatched' | 'failed'>;
  replaceSessionQueue: (
    sessionId: string,
    batches: readonly QueueBatch[],
    paused?: boolean,
  ) => Promise<boolean>;
  removeQueuedMessage: (sessionId: string, messageId: string) => Promise<boolean>;
  directSendQueuedMessage: (
    sessionId: string,
    messageId: string,
    forceEvictWorkspaceId?: string,
  ) => Promise<boolean>;
  resumeSessionQueue: (sessionId: string) => Promise<boolean>;
  stopGeneration: (sessionId: string) => Promise<void>;
  setUserInputDraftAnswer: (requestId: string, questionId: string, answer: UserInputAnswer) => void;
  resolveUserInput: (
    sessionId: string,
    requestId: string,
    action: 'submit' | 'skip',
    answers?: Record<string, UserInputAnswer>,
  ) => Promise<boolean>;

  hydrateSessionAnnotations: (sessionId: string) => Promise<void>;
  createAnnotation: (
    sessionId: string,
    anchor: TextQuoteAnchor,
    rect: AnchorRectSnapshot,
  ) => Promise<Annotation | null>;
  updateAnnotationComment: (annotationId: string, comment: string) => Promise<boolean>;
  deleteAnnotation: (annotationId: string) => Promise<boolean>;
  clearPendingAnnotations: (sessionId: string) => Promise<void>;
  openAnnotationPopover: (annotationId: string, rect: AnchorRectSnapshot) => void;
  closeAnnotationPopover: () => void;
  requestJumpToAnchor: (target: Omit<JumpAnchorRequest, 'nonce'>) => void;
  clearJumpRequest: () => void;

  toggleTabSideChat: (parentSessionId: string) => Promise<void>;
  setTabSideChatOpen: (parentSessionId: string, open: boolean) => Promise<void>;
  setSideChatWidth: (width: number) => void;
  selectSideSession: (parentSessionId: string, sessionId: string | null) => Promise<void>;
  appendSideQuote: (parentSessionId: string, quote: QuoteReference) => Promise<void>;
  removeSideQuote: (parentSessionId: string, quoteId: string) => void;
  clearSideQuotes: (parentSessionId: string) => void;
  setSideDraftModel: (provider: ProviderId, modelId: string, thinkingLevel: ThinkingLevel) => void;
  sendSideMessage: (
    workspaceId: string,
    parentSessionId: string,
    text: string,
    forceEvictWorkspaceId?: string,
  ) => Promise<boolean>;

  setRightDrawerMode: (mode: RightDrawerMode) => void;
  setRightDrawerWidth: (width: number) => void;
  setMainPaneCollapsed: (collapsed: boolean) => void;
  openArtifactInDrawer: (artifactId: string) => void;
  openEphemeralPreview: (workspaceId: string, preview: LocalFilePreviewDescriptor) => void;
  closeArtifactPreview: (workspaceId?: string) => void;
  openButlerArtifactPreview: (artifactId: string) => void;
  closeButlerArtifactPreview: () => void;
  updateArtifactsCanvasLayout: (
    workspaceId: string,
    updates: readonly ArtifactCanvasLayoutUpdateItem[],
  ) => Promise<void>;
  ensureArtifactContent: (artifactId: string, versionId?: string) => Promise<void>;
  upsertArtifactsBatch: (
    workspaceId: string,
    artifacts: readonly ArtifactMeta[],
    turnBindings?: readonly TurnArtifactBinding[],
  ) => void;
  setLightboxArtifact: (item: LightboxItem | null, sourceEl?: HTMLElement | null) => void;
}

export { applyThemeToDom, getInitialTheme } from './themePreferences';
