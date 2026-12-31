import { useCallback, useMemo, useState } from 'react';
import type {
  ArtifactCanvasLayoutUpdateItem,
  ArtifactMeta,
  LocalFilePreviewDescriptor,
} from '@izzy/shared';
import { FileBox } from 'lucide-react';
import {
  RightDrawerExpandButton,
  useRightDrawerShell,
} from '@/components/layout/RightDrawerShellContext';
import { ResourceState } from '@/components/patterns/ResourceState';
import { StackedDrawerStage } from '@/components/patterns/StackedDrawerStage';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { resolveWorkspaceCanvasLayouts, sortArtifactsSpatialOrder } from './artifactCanvasLayout';
import { ArtifactInfiniteCanvas } from './ArtifactInfiniteCanvas';
import { ArtifactStackedPreviewSheet } from './ArtifactStackedPreviewSheet';
import { EphemeralLocalPreviewSheet } from './EphemeralLocalPreviewSheet';

type ActivePreviewSheet =
  | { readonly kind: 'ephemeral'; readonly preview: LocalFilePreviewDescriptor }
  | { readonly kind: 'artifact'; readonly artifact: ArtifactMeta };

export async function jumpToArtifactOriginSession(
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const state = useWorkbenchStore.getState();
  if (!state.workspacesById[workspaceId]) return;
  if (state.mainView !== 'workspace' || state.activeWorkspaceId !== workspaceId) {
    await state.selectWorkspace(workspaceId);
  }
  const latest = useWorkbenchStore.getState();
  const ses = latest.sessionsById[sessionId];
  const wsArchived = latest.workspacesById[workspaceId]?.status === 'archived';
  if (ses?.closedAt !== undefined && !wsArchived) {
    await latest.reopenSessionTab(sessionId);
  } else {
    await latest.selectSessionTab(workspaceId, sessionId);
  }
}

export function ArtifactDrawer() {
  const { isResizing } = useRightDrawerShell();
  const mainView = useWorkbenchStore((s) => s.mainView);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const artifactIdsByWorkspace = useWorkbenchStore((s) => s.artifactIdsByWorkspace);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const activeArtifactIdByWorkspace = useWorkbenchStore((s) => s.activeArtifactIdByWorkspace);
  const ephemeralPreviewByWorkspace = useWorkbenchStore((s) => s.ephemeralPreviewByWorkspace);
  const butlerPreviewArtifactId = useWorkbenchStore((s) => s.butlerPreviewArtifactId);
  const openArtifactInDrawer = useWorkbenchStore((s) => s.openArtifactInDrawer);
  const closeArtifactPreview = useWorkbenchStore((s) => s.closeArtifactPreview);
  const openButlerArtifactPreview = useWorkbenchStore((s) => s.openButlerArtifactPreview);
  const closeButlerArtifactPreview = useWorkbenchStore((s) => s.closeButlerArtifactPreview);
  const updateArtifactsCanvasLayout = useWorkbenchStore((s) => s.updateArtifactsCanvasLayout);

  const isButlerView = mainView === 'butler';
  const butlerArtifact =
    isButlerView && butlerPreviewArtifactId
      ? (artifactsById[butlerPreviewArtifactId] ?? null)
      : null;
  const listWorkspaceId = isButlerView ? (butlerArtifact?.workspaceId ?? null) : activeWorkspaceId;

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const isArchived = workspace?.status === 'archived';

  const list = useMemo(() => {
    if (!listWorkspaceId) return [];
    const ids = artifactIdsByWorkspace[listWorkspaceId] ?? [];
    const items = ids.map((id) => artifactsById[id]).filter((a): a is ArtifactMeta => Boolean(a));
    if (isButlerView && butlerArtifact && !items.some((a) => a.id === butlerArtifact.id)) {
      return [butlerArtifact, ...items];
    }
    return items;
  }, [listWorkspaceId, artifactIdsByWorkspace, artifactsById, isButlerView, butlerArtifact]);

  const resolvedLayouts = useMemo(() => resolveWorkspaceCanvasLayouts(list), [list]);
  const orderedList = useMemo(
    () => sortArtifactsSpatialOrder(list, resolvedLayouts),
    [list, resolvedLayouts],
  );

  const ephemeralPreview = isButlerView
    ? null
    : activeWorkspaceId
      ? (ephemeralPreviewByWorkspace[activeWorkspaceId] ?? null)
      : null;
  const activeArtifactId = activeWorkspaceId
    ? (activeArtifactIdByWorkspace[activeWorkspaceId] ?? null)
    : null;
  const previewArtifact = isButlerView
    ? butlerArtifact
    : activeArtifactId
      ? (list.find((a) => a.id === activeArtifactId) ?? null)
      : null;

  const currentSheet: ActivePreviewSheet | null = ephemeralPreview
    ? { kind: 'ephemeral', preview: ephemeralPreview }
    : previewArtifact
      ? { kind: 'artifact', artifact: previewArtifact }
      : null;

  const scopeKey = `${mainView}:${isButlerView ? (butlerPreviewArtifactId ?? '') : (activeWorkspaceId ?? '')}`;
  const [prevScopeKey, setPrevScopeKey] = useState(scopeKey);
  const [lastSheet, setLastSheet] = useState<ActivePreviewSheet | null>(currentSheet);
  if (scopeKey !== prevScopeKey) {
    setPrevScopeKey(scopeKey);
    setLastSheet(currentSheet);
  } else if (
    currentSheet &&
    (lastSheet?.kind !== currentSheet.kind ||
      (currentSheet.kind === 'ephemeral' &&
        lastSheet.kind === 'ephemeral' &&
        currentSheet.preview !== lastSheet.preview) ||
      (currentSheet.kind === 'artifact' &&
        lastSheet.kind === 'artifact' &&
        currentSheet.artifact !== lastSheet.artifact))
  ) {
    setLastSheet(currentSheet);
  }
  const renderedSheet = currentSheet ?? lastSheet;

  const handleClosePreview = useCallback(() => {
    if (isButlerView) {
      closeButlerArtifactPreview();
    } else if (activeWorkspaceId) {
      closeArtifactPreview(activeWorkspaceId);
    }
  }, [activeWorkspaceId, closeArtifactPreview, closeButlerArtifactPreview, isButlerView]);

  const handleCommitLayoutUpdates = useCallback(
    (updates: readonly ArtifactCanvasLayoutUpdateItem[]) => {
      if (!activeWorkspaceId || isArchived) return;
      void updateArtifactsCanvasLayout(activeWorkspaceId, updates);
    },
    [activeWorkspaceId, isArchived, updateArtifactsCanvasLayout],
  );

  const handleJumpSession = useCallback((workspaceId: string, sessionId: string) => {
    void jumpToArtifactOriginSession(workspaceId, sessionId);
  }, []);

  const baseContent = (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <RightDrawerExpandButton
        variant="floating"
        className={currentSheet ? 'pointer-events-none opacity-0' : undefined}
      />
      {isButlerView || !activeWorkspaceId || list.length === 0 ? (
        <ResourceState icon={<FileBox className="size-7" />} title="暂无产物" />
      ) : (
        <ArtifactInfiniteCanvas
          workspaceId={activeWorkspaceId}
          artifacts={list}
          resolvedLayouts={resolvedLayouts}
          readOnly={isArchived}
          observeResize={rightDrawerMode === 'artifacts' && !currentSheet && !isResizing}
          onOpenArtifact={openArtifactInDrawer}
          onCommitLayoutUpdates={handleCommitLayoutUpdates}
        />
      )}
    </div>
  );

  const isPreviewActive = rightDrawerMode === 'artifacts' && Boolean(currentSheet);

  const stackedContent = renderedSheet ? (
    renderedSheet.kind === 'ephemeral' && activeWorkspaceId ? (
      <EphemeralLocalPreviewSheet
        workspaceId={activeWorkspaceId}
        preview={renderedSheet.preview}
        isActive={isPreviewActive}
        onBack={handleClosePreview}
      />
    ) : renderedSheet.kind === 'artifact' ? (
      <ArtifactStackedPreviewSheet
        artifact={renderedSheet.artifact}
        orderedArtifacts={orderedList}
        backLabel={isButlerView ? '关闭预览' : '返回画布'}
        subtitle={
          isButlerView ? workspacesById[renderedSheet.artifact.workspaceId]?.title : undefined
        }
        isActive={isPreviewActive}
        onSelectArtifact={isButlerView ? openButlerArtifactPreview : openArtifactInDrawer}
        onBack={handleClosePreview}
        onJumpSession={handleJumpSession}
      />
    ) : null
  ) : null;

  return (
    <StackedDrawerStage
      base={baseContent}
      stacked={stackedContent}
      stackedOpen={Boolean(currentSheet)}
      active={rightDrawerMode === 'artifacts'}
      onCloseStacked={handleClosePreview}
    />
  );
}
