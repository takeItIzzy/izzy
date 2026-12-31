import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { ArtifactMeta, MediaCapabilities } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { canRevealInFinder } from '@/api/desktopBridge';
import {
  extractMarkdownLinkTargets,
  inferMediaKindFromTarget,
  normalizeLocalTargetPath,
  type MarkdownMediaAdapter,
} from '@/components/patterns/markdown/markdownMediaTypes';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
} from '@/lib/mediaDelivery';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  openLocalTarget,
  resolveArtifactDisplayPath,
  resolveTargetDisplayPath,
  revealArtifactInFinder,
  revealLocalTargetInFinder,
} from './localFileActions';
import {
  EMPTY_WORKSPACE_MEDIA_SNAPSHOT,
  isTargetUnresolved,
  isTurnTargetChecked,
  workspaceMediaResolver,
} from './workspaceMediaResolver';

const EMPTY_ARTIFACTS: readonly ArtifactMeta[] = [];
const NOOP_SUBSCRIBE = () => () => {};
const GET_EMPTY_SNAPSHOT = () => EMPTY_WORKSPACE_MEDIA_SNAPSHOT;

function basenameOf(filePath: string): string {
  const clean = filePath.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

function cleanDisplayTitle(label: string | undefined, fallback: string): string {
  const trimmed = label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function resolveAdapterMediaFields(
  rawApiPath: string,
  kind: 'image' | 'video',
  mimeType: string | undefined,
  mediaCapabilities: MediaCapabilities | null,
) {
  const isRemote = isRemoteMediaMode();
  const resolveAsset = (path: string, opts?: Parameters<typeof daemonClient.resolveAssetUrl>[1]) =>
    daemonClient.resolveAssetUrl(path, opts);
  if (kind === 'image') {
    const lightboxDetail = resolveRemoteDetailImageUrl(rawApiPath, resolveAsset, {
      isRemote,
      width: getCurrentDetailImageWidth(),
      mimeType,
    });
    return {
      previewUrl: resolveAsset(rawApiPath, { thumbWidth: 720, format: 'webp' }),
      ...(lightboxDetail.previewUrl ? { lightboxPreviewUrl: lightboxDetail.previewUrl } : {}),
    };
  }
  const videoDelivery = resolveVideoDelivery(rawApiPath, resolveAsset, {
    isRemote,
    mediaCapabilities,
    getMediaMeta: (urlPath, signal) => daemonClient.getArtifactMediaMeta(urlPath, signal),
  });
  return {
    isRemote: videoDelivery.isRemote,
    ...(videoDelivery.posterUrl ? { posterUrl: videoDelivery.posterUrl } : {}),
    ...(videoDelivery.previewStreamUrl ? { previewStreamUrl: videoDelivery.previewStreamUrl } : {}),
    ...(videoDelivery.fetchMediaMeta ? { fetchMediaMeta: videoDelivery.fetchMediaMeta } : {}),
  };
}

/**
 * Builds an O(1) lookup table from normalized workspace/absolute/rawUrl/alias keys to ArtifactMeta.
 */
export function buildWorkspaceArtifactIndex(
  artifacts: readonly ArtifactMeta[],
  workspaceExecRoot?: string,
  targetAliases?: ReadonlyMap<string, string>,
): Map<string, ArtifactMeta> {
  const index = new Map<string, ArtifactMeta>();
  const byId = new Map<string, ArtifactMeta>();
  const cleanExecRoot = workspaceExecRoot ? workspaceExecRoot.replace(/\/+$/, '') : undefined;
  const execRootNoPrivate =
    cleanExecRoot && cleanExecRoot.startsWith('/private/')
      ? cleanExecRoot.slice('/private'.length)
      : undefined;

  for (const art of artifacts) {
    byId.set(art.id, art);
    index.set(art.rawUrl, art);
    index.set(`/api/artifacts/${art.id}/raw`, art);

    if (art.sourcePath) {
      index.set(art.sourcePath, art);
      if (art.sourcePath.startsWith('/private/tmp/')) {
        index.set(art.sourcePath.slice('/private'.length), art);
      }
      if (!art.sourcePath.startsWith('/') && cleanExecRoot) {
        index.set(`${cleanExecRoot}/${art.sourcePath}`, art);
        if (execRootNoPrivate) {
          index.set(`${execRootNoPrivate}/${art.sourcePath}`, art);
        }
      }
    }
  }

  if (targetAliases) {
    for (const [rawTarget, artifactId] of targetAliases) {
      const art = byId.get(artifactId);
      if (!art) continue;
      index.set(rawTarget, art);
      const norm = normalizeLocalTargetPath(rawTarget);
      if (norm) {
        index.set(norm, art);
      }
    }
  }

  return index;
}

/**
 * Collects artifact IDs already rendered inline in Markdown `assistant_text` blocks
 * so `MessageTurn` skips redundant standalone `artifact_ref` cards for the same turn.
 */
export function collectInlineMediaArtifactIds(
  texts: readonly string[],
  adapter: Pick<MarkdownMediaAdapter, 'resolveMedia'>,
): Set<string> {
  const ids = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const target of extractMarkdownLinkTargets(text)) {
      const resolved = adapter.resolveMedia(target);
      if (resolved?.artifactId && resolved.status === 'ready') {
        ids.add(resolved.artifactId);
      }
    }
  }
  return ids;
}

function lookupArtifact(
  index: ReadonlyMap<string, ArtifactMeta>,
  rawTarget: string,
): { readonly artifact?: ArtifactMeta; readonly normalizedPath: string | null } {
  const direct = index.get(rawTarget);
  const normalizedPath = normalizeLocalTargetPath(rawTarget);
  if (direct) {
    return { artifact: direct, normalizedPath };
  }
  if (normalizedPath) {
    const byNorm =
      index.get(normalizedPath) ??
      (normalizedPath.startsWith('/tmp/') ? index.get(`/private${normalizedPath}`) : undefined);
    if (byNorm) {
      return { artifact: byNorm, normalizedPath };
    }
  }
  return { artifact: undefined, normalizedPath };
}

export function useWorkspaceMediaAdapter(opts: {
  readonly workspaceId: string | undefined;
  readonly readOnly?: boolean;
  readonly turnId?: string;
  readonly turnIsRunning?: boolean;
  readonly onOpenArtifact?: (artifactId: string) => void;
}): MarkdownMediaAdapter {
  const { workspaceId, readOnly, turnId, turnIsRunning, onOpenArtifact } = opts;
  const nav = useWorkbenchNavigation();
  const workspace = useWorkbenchStore((s) =>
    workspaceId ? s.workspacesById[workspaceId] : undefined,
  );
  const workspaceArtifacts = useWorkbenchStore(
    useShallow((s) => {
      if (!workspaceId) return EMPTY_ARTIFACTS;
      const ids = s.artifactIdsByWorkspace[workspaceId];
      if (!ids || ids.length === 0) return EMPTY_ARTIFACTS;
      return ids
        .map((id) => s.artifactsById[id])
        .filter((art): art is ArtifactMeta => Boolean(art));
    }),
  );
  const turnBindings = useWorkbenchStore((s) =>
    turnId ? s.turnArtifactVersionsByTurn[turnId] : undefined,
  );
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);

  const subscribeResolver = useCallback(
    (listener: () => void) =>
      workspaceId ? workspaceMediaResolver.subscribe(workspaceId, listener) : NOOP_SUBSCRIBE(),
    [workspaceId],
  );
  const getResolverSnapshot = useCallback(
    () =>
      workspaceId
        ? workspaceMediaResolver.getSnapshot(workspaceId)
        : EMPTY_WORKSPACE_MEDIA_SNAPSHOT,
    [workspaceId],
  );
  const resolverSnapshot = useSyncExternalStore(
    subscribeResolver,
    getResolverSnapshot,
    GET_EMPTY_SNAPSHOT,
  );

  const workspaceExecRoot = workspace?.worktreePath ?? workspace?.sourcePath;
  const resolverAliases = resolverSnapshot.aliases;

  const artifactIndex = useMemo(
    () => buildWorkspaceArtifactIndex(workspaceArtifacts, workspaceExecRoot, resolverAliases),
    [resolverAliases, workspaceArtifacts, workspaceExecRoot],
  );

  const isReadOnly = Boolean(readOnly);
  const revealEnabled = Boolean(workspaceId) && canRevealInFinder();

  const onRevealArtifact = useCallback(
    (artifactId: string) => {
      if (!workspaceId) return;
      const versionId = turnBindings?.[artifactId]?.id;
      void revealArtifactInFinder(workspaceId, artifactId, versionId);
    },
    [turnBindings, workspaceId],
  );

  const onRevealLocalTarget = useCallback(
    (rawTarget: string) => {
      if (!workspaceId) return;
      void revealLocalTargetInFinder(workspaceId, rawTarget);
    },
    [workspaceId],
  );

  const handleOpenArtifact = useCallback(
    (artifactId: string) => {
      if (onOpenArtifact) {
        onOpenArtifact(artifactId);
      } else {
        nav.openArtifact(artifactId, workspaceId ? { workspaceId } : undefined);
      }
    },
    [nav, onOpenArtifact, workspaceId],
  );

  const onOpenLocalTarget = useCallback(
    (rawTarget: string) => {
      if (!workspaceId) return;
      void openLocalTarget(workspaceId, rawTarget, nav.openLocalFilePreview);
    },
    [nav.openLocalFilePreview, workspaceId],
  );

  return useMemo<MarkdownMediaAdapter>(
    () => ({
      resolveMedia(rawTarget, label) {
        const trimmed = rawTarget.trim();
        if (!trimmed) return null;

        const mediaKind = inferMediaKindFromTarget(trimmed);
        if (/^https?:\/\//i.test(trimmed)) {
          if (!mediaKind) return null;
          return {
            kind: mediaKind,
            title: cleanDisplayTitle(label, basenameOf(trimmed)),
            url: trimmed,
            ...(mediaKind === 'video' ? { isRemote: isRemoteMediaMode() } : {}),
            status: 'ready',
          };
        }

        const { artifact, normalizedPath } = lookupArtifact(artifactIndex, trimmed);
        if (artifact && (artifact.kind === 'image' || artifact.kind === 'video')) {
          const pathInfo = resolveArtifactDisplayPath(artifact, workspace);
          const pinned = turnBindings?.[artifact.id];
          if (pinned) {
            return {
              kind: artifact.kind,
              title: cleanDisplayTitle(label, artifact.title),
              url: daemonClient.resolveAssetUrl(pinned.rawUrl),
              ...resolveAdapterMediaFields(
                pinned.rawUrl,
                artifact.kind,
                artifact.mimeType,
                mediaCapabilities,
              ),
              sizeBytes: pinned.sizeBytes,
              artifactId: artifact.id,
              displayPath: pathInfo.displayPath,
              archivedHint: pathInfo.archivedHint,
              status: 'ready',
            };
          }
          if (
            turnId &&
            turnIsRunning &&
            !isReadOnly &&
            !isTurnTargetChecked(resolverSnapshot, turnId, trimmed)
          ) {
            return {
              kind: artifact.kind,
              title: cleanDisplayTitle(label, artifact.title),
              displayPath: pathInfo.displayPath,
              archivedHint: pathInfo.archivedHint,
              status: 'resolving',
            };
          }
          return {
            kind: artifact.kind,
            title: cleanDisplayTitle(label, artifact.title),
            url: daemonClient.resolveAssetUrl(artifact.rawUrl),
            ...resolveAdapterMediaFields(
              artifact.rawUrl,
              artifact.kind,
              artifact.mimeType,
              mediaCapabilities,
            ),
            sizeBytes: artifact.sizeBytes,
            artifactId: artifact.id,
            displayPath: pathInfo.displayPath,
            archivedHint: pathInfo.archivedHint,
            status: 'ready',
          };
        }

        if (!normalizedPath || !mediaKind) return null;
        const pathInfo = resolveTargetDisplayPath(trimmed, workspace);
        const unresolved =
          !workspaceId || isTargetUnresolved(resolverSnapshot, trimmed, isReadOnly);
        return {
          kind: mediaKind,
          title: cleanDisplayTitle(label, basenameOf(normalizedPath)),
          displayPath: pathInfo.displayPath,
          archivedHint: pathInfo.archivedHint,
          status: unresolved ? 'unresolved' : 'resolving',
        };
      },

      resolveArtifactLink(rawTarget) {
        const { artifact } = lookupArtifact(artifactIndex, rawTarget.trim());
        if (!artifact || (artifact.kind !== 'markdown' && artifact.kind !== 'html')) {
          return null;
        }
        const pathInfo = resolveArtifactDisplayPath(artifact, workspace);
        return {
          kind: artifact.kind,
          artifactId: artifact.id,
          title: artifact.title,
          displayPath: pathInfo.displayPath,
          archivedHint: pathInfo.archivedHint,
        };
      },

      resolveLocalFileLink(rawTarget) {
        const trimmed = rawTarget.trim();
        const pathInfo = resolveTargetDisplayPath(trimmed, workspace);
        if (!pathInfo.displayPath) return null;
        return {
          rawTarget: trimmed,
          displayPath: pathInfo.displayPath,
          archivedHint: pathInfo.archivedHint,
        };
      },

      ensureResolved: (rawTarget, label) => {
        if (!workspaceId) return;
        workspaceMediaResolver.enqueue(workspaceId, rawTarget, label, isReadOnly, turnId);
      },

      openActionVariant: nav.host === 'mobile' ? 'preview' : 'drawer',
      onPreviewImage: setLightboxArtifact,
      onOpenArtifact: handleOpenArtifact,
      ...(workspaceId ? { onOpenLocalTarget } : {}),
      ...(revealEnabled ? { onRevealArtifact, onRevealLocalTarget } : {}),
    }),
    [
      artifactIndex,
      handleOpenArtifact,
      isReadOnly,
      mediaCapabilities,
      nav.host,
      onOpenLocalTarget,
      onRevealArtifact,
      onRevealLocalTarget,
      resolverSnapshot,
      revealEnabled,
      setLightboxArtifact,
      turnBindings,
      turnId,
      turnIsRunning,
      workspace,
      workspaceId,
    ],
  );
}
