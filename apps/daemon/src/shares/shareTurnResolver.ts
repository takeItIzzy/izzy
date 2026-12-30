import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FileAttachment, WebAnnotationGroupRef } from '@izzy/shared';
import { copyFileCow } from '../artifacts/snapshotStore';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { AttachmentRepo } from '../db/repos/attachmentRepo';
import { newShortId } from '../db/repos/id';
import {
  toShareComment,
  type ShareCommentRepo,
  type StoredShareCommentRow,
} from '../db/repos/shareCommentRepo';
import type { ShareRepo } from '../db/repos/shareRepo';
import type { EventBus } from '../http/wsHub';
import type { ShareService } from './shareService';

export interface ShareTurnResolution {
  readonly webAnnotations: WebAnnotationGroupRef[];
  readonly attachments: FileAttachment[];
  readonly resolvedCommentIds: string[];
  markDiscussed(turnId: string): void;
}

export interface ShareTurnResolverDeps {
  readonly shareRepo: ShareRepo;
  readonly shareCommentRepo: ShareCommentRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly attachmentRepo: AttachmentRepo;
  readonly shareService: ShareService;
  readonly eventBus: EventBus;
  readonly attachmentsDir: string;
}

function buildSourceForShare(
  comment: StoredShareCommentRow,
  shareRepo: ShareRepo,
  artifactRepo: ArtifactRepo,
): WebAnnotationGroupRef['source'] {
  const share = shareRepo.findById(comment.shareId);
  if (share?.targetKind === 'artifact_html' && share.artifactId) {
    const artifact = artifactRepo.findById(share.artifactId);
    return {
      kind: 'artifact_html',
      sourceKey: `share:${comment.shareId}`,
      artifactId: share.artifactId,
      ...(comment.artifactVersionId ? { versionId: comment.artifactVersionId } : {}),
      title: artifact?.title ?? share.title,
      ...(artifact?.sourcePath ? { sourcePath: artifact.sourcePath } : {}),
    };
  }
  const port = share?.localPort ?? 0;
  const route = comment.routePath || '/';
  return {
    kind: 'browser',
    sourceKey: `share:${comment.shareId}`,
    url: port > 0 ? `http://127.0.0.1:${port}${route}` : route,
    title: comment.pageTitle || share?.title || '',
  };
}

export async function resolveShareCommentsForTurn(
  deps: ShareTurnResolverDeps,
  workspaceId: string,
  shareCommentIds: readonly string[],
): Promise<ShareTurnResolution> {
  if (shareCommentIds.length === 0) {
    return {
      webAnnotations: [],
      attachments: [],
      resolvedCommentIds: [],
      markDiscussed: () => {},
    };
  }

  const rows = deps.shareCommentRepo.findManyByIds(workspaceId, shareCommentIds);
  if (rows.length === 0) {
    return {
      webAnnotations: [],
      attachments: [],
      resolvedCommentIds: [],
      markDiscussed: () => {},
    };
  }

  const attachments: FileAttachment[] = [];
  const webAnnotations: WebAnnotationGroupRef[] = [];
  const resolvedCommentIds: string[] = [];
  const now = Date.now();

  for (const row of rows) {
    resolvedCommentIds.push(row.id);
    let screenshotAttachmentId: string | undefined;
    if (row.snapshotPath) {
      const stat = await fsp.stat(row.snapshotPath).catch(() => null);
      if (stat?.isFile()) {
        const attId = newShortId('att');
        const dstPath = path.join(deps.attachmentsDir, workspaceId, `${attId}.jpg`);
        await copyFileCow(row.snapshotPath, dstPath);
        const att: FileAttachment = {
          id: attId,
          workspaceId,
          kind: 'image',
          name: `review-${row.id}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: stat.size,
          localPath: dstPath,
          assetUrl: `/api/attachments/${attId}/raw`,
        };
        deps.attachmentRepo.insert(att, now);
        attachments.push(att);
        screenshotAttachmentId = att.id;
      }
    }

    webAnnotations.push({
      id: `shr_grp_${row.id}`,
      source: buildSourceForShare(row, deps.shareRepo, deps.artifactRepo),
      anchor: row.anchor,
      comments: [
        {
          id: row.id,
          text: row.text,
          createdAt: row.createdAt,
          authorName: row.authorName,
          shareCommentId: row.id,
        },
      ],
      ...(screenshotAttachmentId ? { screenshotAttachmentId } : {}),
      reviewContext: {
        shareId: row.shareId,
        routePath: row.routePath,
        ...(row.actionTrail.length > 0 ? { actionTrail: row.actionTrail } : {}),
      },
    });
  }

  return {
    webAnnotations,
    attachments,
    resolvedCommentIds,
    markDiscussed: (turnId: string) => {
      const updatedRows = deps.shareCommentRepo.markDiscussed(
        workspaceId,
        resolvedCommentIds,
        turnId,
        Date.now(),
      );
      const affectedShares = new Set<string>();
      for (const updated of updatedRows) {
        affectedShares.add(updated.shareId);
        const shareMeta = deps.shareService.getShareMeta(updated.shareId);
        if (shareMeta) {
          deps.eventBus.publish({
            type: 'share_comment_upserted',
            share: shareMeta,
            comment: toShareComment(updated),
          });
        }
      }
    },
  };
}
