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

export function ArtifactDrawer() {
  const { isResizing } = useRightDrawerShell();
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const artifactIdsByWorkspace = useWorkbenchStore((s) => s.artifactIdsByWorkspace);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const activeArtifactIdByWorkspace = useWorkbenchStore((s) => s.activeArtifactIdByWorkspace);
  const ephemeralPreviewByWorkspace = useWorkbenchStore((s) => s.ephemeralPreviewByWorkspace);
  const openArtifactInDrawer = useWorkbenchStore((s) => s.openArtifactInDrawer);
  const closeArtifactPreview = useWorkbenchStore((s) => s.closeArtifactPreview);
  const updateArtifactsCanvasLayout = useWorkbenchStore((s) => s.updateArtifactsCanvasLayout);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const reopenSessionTab = useWorkbenchStore((s) => s.reopenSessionTab);

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const isArchived = workspace?.status === 'archived';

  const list = useMemo(() => {
    if (!activeWorkspaceId) return [];
    const ids = artifactIdsByWorkspace[activeWorkspaceId] ?? [];
    return ids.map((id) => artifactsById[id]).filter((a): a is ArtifactMeta => Boolean(a));
  }, [activeWorkspaceId, artifactIdsByWorkspace, artifactsById]);

  const resolvedLayouts = useMemo(() => resolveWorkspaceCanvasLayouts(list), [list]);
  const orderedList = useMemo(
    () => sortArtifactsSpatialOrder(list, resolvedLayouts),
    [list, resolvedLayouts],
  );

  const ephemeralPreview = activeWorkspaceId
    ? (ephemeralPreviewByWorkspace[activeWorkspaceId] ?? null)
    : null;
  const activeArtifactId = activeWorkspaceId
    ? (activeArtifactIdByWorkspace[activeWorkspaceId] ?? null)
    : null;
  const previewArtifact = activeArtifactId
    ? (list.find((a) => a.id === activeArtifactId) ?? null)
    : null;

  const currentSheet: ActivePreviewSheet | null = ephemeralPreview
    ? { kind: 'ephemeral', preview: ephemeralPreview }
    : previewArtifact
      ? { kind: 'artifact', artifact: previewArtifact }
      : null;

  const [prevWorkspaceId, setPrevWorkspaceId] = useState(activeWorkspaceId);
  const [lastSheet, setLastSheet] = useState<ActivePreviewSheet | null>(currentSheet);
  if (activeWorkspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(activeWorkspaceId);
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
    if (activeWorkspaceId) {
      closeArtifactPreview(activeWorkspaceId);
    }
  }, [activeWorkspaceId, closeArtifactPreview]);

  const handleCommitLayoutUpdates = useCallback(
    (updates: readonly ArtifactCanvasLayoutUpdateItem[]) => {
      if (!activeWorkspaceId || isArchived) return;
      void updateArtifactsCanvasLayout(activeWorkspaceId, updates);
    },
    [activeWorkspaceId, isArchived, updateArtifactsCanvasLayout],
  );

  const handleJumpSession = useCallback(
    (workspaceId: string, sessionId: string) => {
      const ses = sessionsById[sessionId];
      if (ses?.closedAt && !isArchived) {
        void reopenSessionTab(sessionId);
      } else {
        void selectSessionTab(workspaceId, sessionId);
      }
    },
    [isArchived, reopenSessionTab, selectSessionTab, sessionsById],
  );

  const baseContent = (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <RightDrawerExpandButton
        variant="floating"
        className={currentSheet ? 'pointer-events-none opacity-0' : undefined}
      />
      {!activeWorkspaceId || list.length === 0 ? (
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
        backLabel="返回画布"
        isActive={isPreviewActive}
        onSelectArtifact={openArtifactInDrawer}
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
