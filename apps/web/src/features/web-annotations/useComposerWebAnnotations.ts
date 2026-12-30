import { useCallback, useMemo } from 'react';
import type { ShareComment, ShareMeta, WebAnnotationGroupRef } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { resolveWebAnnotationWorkspaceKey } from '@/store/webAnnotationStoreSlice';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';

const EMPTY_WEB_ANNOTATIONS: readonly DraftWebAnnotationGroup[] = [];
const EMPTY_IDS: readonly string[] = [];
const EMPTY_COMMENTS_BY_SHARE: Readonly<Record<string, readonly ShareComment[]>> = {};
const EMPTY_SHARES_BY_ID: Readonly<Record<string, ShareMeta>> = {};

export function useComposerWebAnnotations(workspaceId: string | undefined) {
  const webAnnotationWorkspaceKey = resolveWebAnnotationWorkspaceKey(workspaceId);
  const webAnnotationGroups =
    useWorkbenchStore((s) => s.webAnnotationsByWorkspace[webAnnotationWorkspaceKey]) ??
    EMPTY_WEB_ANNOTATIONS;
  const stagedIds =
    useWorkbenchStore((s) =>
      workspaceId ? s.stagedShareCommentIdsByWorkspace[workspaceId] : undefined,
    ) ?? EMPTY_IDS;
  const commentsByShareId = useWorkbenchStore((s) =>
    stagedIds.length > 0 ? s.commentsByShareId : EMPTY_COMMENTS_BY_SHARE,
  );
  const sharesById = useWorkbenchStore((s) =>
    stagedIds.length > 0 ? s.sharesById : EMPTY_SHARES_BY_ID,
  );
  const deleteWebAnnotationComment = useWorkbenchStore((s) => s.deleteWebAnnotationComment);
  const clearWorkspaceWebAnnotations = useWorkbenchStore((s) => s.clearWorkspaceWebAnnotations);
  const consumeSubmittedWebAnnotations = useWorkbenchStore((s) => s.consumeSubmittedWebAnnotations);
  const unstageShareComment = useWorkbenchStore((s) => s.unstageShareComment);
  const clearStagedShareComments = useWorkbenchStore((s) => s.clearStagedShareComments);

  const stagedShareGroups = useMemo<DraftWebAnnotationGroup[]>(() => {
    if (!workspaceId || stagedIds.length === 0) return [];
    const wanted = new Set(stagedIds);
    const out: DraftWebAnnotationGroup[] = [];
    for (const [shareId, list] of Object.entries(commentsByShareId)) {
      const share = sharesById[shareId];
      for (const c of list) {
        if (!wanted.has(c.id)) continue;
        const source: WebAnnotationGroupRef['source'] =
          share?.target.kind === 'artifact_html'
            ? {
                kind: 'artifact_html',
                sourceKey: `share:${shareId}`,
                artifactId: share.target.artifactId,
                title: share.title,
              }
            : {
                kind: 'browser',
                sourceKey: `share:${shareId}`,
                url: c.routePath || '/',
                title: c.pageTitle || share?.title || '开发服务器',
              };
        out.push({
          id: `staged:${c.id}`,
          workspaceKey: workspaceId,
          source,
          anchor: c.anchor,
          comments: [
            {
              id: c.id,
              text: c.text,
              createdAt: c.createdAt,
              authorName: c.authorName,
              shareCommentId: c.id,
            },
          ],
          ...(c.snapshotUrl
            ? {
                screenshot: {
                  blob: new Blob(),
                  objectUrl: daemonClient.resolveAssetUrl(c.snapshotUrl),
                  width: c.snapshotWidth ?? 640,
                  height: c.snapshotHeight ?? 360,
                },
              }
            : {}),
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        });
      }
    }
    return out;
  }, [commentsByShareId, sharesById, stagedIds, workspaceId]);

  const combinedGroups = useMemo(
    () =>
      stagedShareGroups.length === 0
        ? webAnnotationGroups
        : [...webAnnotationGroups, ...stagedShareGroups],
    [stagedShareGroups, webAnnotationGroups],
  );

  const prepareForSend = useCallback(
    async (
      targetWorkspaceId: string,
      groupsSnapshot: readonly DraftWebAnnotationGroup[],
    ): Promise<{
      readonly webAnnotations: WebAnnotationGroupRef[];
      readonly screenshotAttachmentIds: string[];
      readonly submittedGroupIds: string[];
    } | null> => {
      const localGroups = groupsSnapshot.filter((g) => !g.id.startsWith('staged:'));
      if (localGroups.length === 0) {
        return { webAnnotations: [], screenshotAttachmentIds: [], submittedGroupIds: [] };
      }

      const files: File[] = [];
      const groupIndices: number[] = [];
      localGroups.forEach((group, idx) => {
        if (group.screenshot) {
          files.push(
            new File([group.screenshot.blob], `web-annotation-${idx + 1}.jpg`, {
              type: group.screenshot.blob.type || 'image/jpeg',
            }),
          );
          groupIndices.push(idx);
        }
      });

      const shotIdByGroupIdx = new Map<number, string>();
      const screenshotAttachmentIds: string[] = [];
      if (files.length > 0) {
        try {
          const uploaded = await daemonClient.uploadAttachments(targetWorkspaceId, files);
          uploaded.attachments.forEach((att, i) => {
            screenshotAttachmentIds.push(att.id);
            const gIdx = groupIndices[i];
            if (gIdx !== undefined) shotIdByGroupIdx.set(gIdx, att.id);
          });
        } catch (err) {
          notifyToast('error', err instanceof Error ? err.message : '标注截图上传失败');
          return null;
        }
      }

      const webAnnotations: WebAnnotationGroupRef[] = localGroups.map((g, idx) => {
        const shotId = shotIdByGroupIdx.get(idx);
        return {
          id: g.id,
          source: g.source,
          anchor: g.anchor,
          comments: [...g.comments],
          ...(shotId ? { screenshotAttachmentId: shotId } : {}),
        };
      });

      return {
        webAnnotations,
        screenshotAttachmentIds,
        submittedGroupIds: localGroups.map((g) => g.id),
      };
    },
    [],
  );

  const consumeSubmitted = useCallback(
    (groupIds: readonly string[]) => {
      consumeSubmittedWebAnnotations(webAnnotationWorkspaceKey, groupIds);
    },
    [consumeSubmittedWebAnnotations, webAnnotationWorkspaceKey],
  );

  const deleteComment = useCallback(
    (groupId: string, commentId: string) => {
      if (groupId.startsWith('staged:')) {
        if (workspaceId) unstageShareComment(workspaceId, commentId);
        return;
      }
      deleteWebAnnotationComment(webAnnotationWorkspaceKey, groupId, commentId);
    },
    [deleteWebAnnotationComment, unstageShareComment, webAnnotationWorkspaceKey, workspaceId],
  );

  const clearAll = useCallback(() => {
    clearWorkspaceWebAnnotations(webAnnotationWorkspaceKey);
    if (workspaceId) clearStagedShareComments(workspaceId);
  }, [
    clearStagedShareComments,
    clearWorkspaceWebAnnotations,
    webAnnotationWorkspaceKey,
    workspaceId,
  ]);

  return {
    webAnnotationWorkspaceKey,
    webAnnotationGroups: combinedGroups,
    prepareForSend,
    consumeSubmitted,
    deleteComment,
    clearAll,
  };
}
