import type {
  CreateShareRequest,
  PatchShareRequest,
  ServerWsEvent,
  ShareComment,
  ShareCommentStatus,
  ShareDomainConfig,
  ShareMeta,
  ShareTarget,
} from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { shareApi } from '@/api/shareApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import type { WorkbenchState } from './storeTypes';

export interface ShareDialogTarget {
  readonly workspaceId: string;
  readonly target: ShareTarget;
  readonly existingShareId?: string;
}

export interface ShareStoreSlice {
  shareDomainConfig: ShareDomainConfig | null;
  sharesById: Readonly<Record<string, ShareMeta>>;
  shareIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  commentsByShareId: Readonly<Record<string, readonly ShareComment[]>>;
  commentsLoadingByShareId: Readonly<Record<string, boolean>>;
  stagedShareCommentIdsByWorkspace: Readonly<Record<string, readonly string[]>>;
  shareDialogTarget: ShareDialogTarget | null;
  openCommentsShareIdBySurface: Readonly<Record<string, string | null>>;
  highlightedShareCommentId: string | null;

  loadShareComments: (shareId: string, force?: boolean) => Promise<void>;
  createShare: (workspaceId: string, input: CreateShareRequest) => Promise<ShareMeta | null>;
  updateShare: (shareId: string, input: PatchShareRequest) => Promise<ShareMeta | null>;
  deleteShare: (shareId: string) => Promise<boolean>;
  markShareCommentsRead: (shareId: string, commentIds?: readonly string[]) => Promise<void>;
  updateShareCommentStatus: (commentId: string, status: ShareCommentStatus) => Promise<void>;
  deleteShareComment: (commentId: string) => Promise<void>;
  stageShareCommentsForComposer: (workspaceId: string, commentIds: readonly string[]) => void;
  unstageShareComment: (workspaceId: string, commentId: string) => void;
  clearStagedShareComments: (workspaceId: string) => void;
  openShareDialog: (target: ShareDialogTarget) => void;
  closeShareDialog: () => void;
  setOpenCommentsShareForSurface: (surfaceKey: string, shareId: string | null) => void;
  setHighlightedShareCommentId: (commentId: string | null) => void;
  saveShareDomainConfig: (config: ShareDomainConfig | null) => Promise<boolean>;
}

export const INITIAL_SHARE_SLICE_STATE = {
  shareDomainConfig: null as ShareDomainConfig | null,
  sharesById: {} as Record<string, ShareMeta>,
  shareIdsByWorkspace: {} as Record<string, string[]>,
  commentsByShareId: {} as Record<string, ShareComment[]>,
  commentsLoadingByShareId: {} as Record<string, boolean>,
  stagedShareCommentIdsByWorkspace: {} as Record<string, string[]>,
  shareDialogTarget: null as ShareDialogTarget | null,
  openCommentsShareIdBySurface: {} as Record<string, string | null>,
  highlightedShareCommentId: null as string | null,
};

export function hydrateSharesState(
  shares: readonly ShareMeta[] | undefined,
  shareDomainConfig: ShareDomainConfig | null | undefined,
) {
  const sharesById: Record<string, ShareMeta> = {};
  const shareIdsByWorkspace: Record<string, string[]> = {};
  for (const share of shares ?? []) {
    sharesById[share.id] = share;
    const list = shareIdsByWorkspace[share.workspaceId] ?? [];
    list.push(share.id);
    shareIdsByWorkspace[share.workspaceId] = list;
  }
  return {
    sharesById,
    shareIdsByWorkspace,
    shareDomainConfig: shareDomainConfig ?? null,
  };
}

function upsertShareInMaps(
  state: Pick<ShareStoreSlice, 'sharesById' | 'shareIdsByWorkspace'>,
  share: ShareMeta,
) {
  const prevIds = state.shareIdsByWorkspace[share.workspaceId] ?? [];
  const nextIds = prevIds.includes(share.id) ? prevIds : [share.id, ...prevIds];
  return {
    sharesById: { ...state.sharesById, [share.id]: share },
    shareIdsByWorkspace: { ...state.shareIdsByWorkspace, [share.workspaceId]: nextIds },
  };
}

export function applyShareWsEvent(
  state: ShareStoreSlice,
  event: Extract<
    ServerWsEvent,
    {
      type:
        | 'share_upserted'
        | 'share_deleted'
        | 'share_comment_upserted'
        | 'share_comments_deleted';
    }
  >,
): Partial<ShareStoreSlice> {
  if (event.type === 'share_upserted') {
    return upsertShareInMaps(state, event.share);
  }
  if (event.type === 'share_deleted') {
    const nextById = { ...state.sharesById };
    delete nextById[event.shareId];
    const prevIds = state.shareIdsByWorkspace[event.workspaceId] ?? [];
    const nextComments = { ...state.commentsByShareId };
    delete nextComments[event.shareId];
    const nextSurfaces = { ...state.openCommentsShareIdBySurface };
    for (const [k, v] of Object.entries(nextSurfaces)) {
      if (v === event.shareId) nextSurfaces[k] = null;
    }
    return {
      sharesById: nextById,
      shareIdsByWorkspace: {
        ...state.shareIdsByWorkspace,
        [event.workspaceId]: prevIds.filter((id) => id !== event.shareId),
      },
      commentsByShareId: nextComments,
      openCommentsShareIdBySurface: nextSurfaces,
    };
  }
  if (event.type === 'share_comment_upserted') {
    const maps = upsertShareInMaps(state, event.share);
    const prevList = state.commentsByShareId[event.share.id];
    if (!prevList) {
      return maps;
    }
    const idx = prevList.findIndex((c) => c.id === event.comment.id);
    const nextList =
      idx >= 0
        ? prevList.map((c, i) => (i === idx ? event.comment : c))
        : [...prevList, event.comment];
    return {
      ...maps,
      commentsByShareId: { ...state.commentsByShareId, [event.share.id]: nextList },
    };
  }
  const maps = upsertShareInMaps(state, event.share);
  const removed = new Set(event.commentIds);
  const prevList = state.commentsByShareId[event.share.id];
  const prevStaged = state.stagedShareCommentIdsByWorkspace[event.share.workspaceId] ?? [];
  return {
    ...maps,
    ...(prevList
      ? {
          commentsByShareId: {
            ...state.commentsByShareId,
            [event.share.id]: prevList.filter((c) => !removed.has(c.id)),
          },
        }
      : {}),
    ...(prevStaged.some((id) => removed.has(id))
      ? {
          stagedShareCommentIdsByWorkspace: {
            ...state.stagedShareCommentIdsByWorkspace,
            [event.share.workspaceId]: prevStaged.filter((id) => !removed.has(id)),
          },
        }
      : {}),
  };
}

export function selectWorkspaceUnreadShareComments(
  state: Pick<ShareStoreSlice, 'sharesById' | 'shareIdsByWorkspace'>,
  workspaceId: string,
): number {
  const ids = state.shareIdsByWorkspace[workspaceId];
  if (!ids) return 0;
  let total = 0;
  for (const id of ids) {
    total += state.sharesById[id]?.unreadCommentCount ?? 0;
  }
  return total;
}

export function selectWorkspaceUnreadByTargetKind(
  state: Pick<ShareStoreSlice, 'sharesById' | 'shareIdsByWorkspace'>,
  workspaceId: string,
  targetKind: ShareTarget['kind'],
): number {
  const ids = state.shareIdsByWorkspace[workspaceId];
  if (!ids) return 0;
  let total = 0;
  for (const id of ids) {
    const s = state.sharesById[id];
    if (s && s.target.kind === targetKind) total += s.unreadCommentCount;
  }
  return total;
}

export function selectArtifactUnreadShareComments(
  state: Pick<ShareStoreSlice, 'sharesById' | 'shareIdsByWorkspace'>,
  workspaceId: string,
  artifactId: string,
): number {
  const ids = state.shareIdsByWorkspace[workspaceId];
  if (!ids) return 0;
  let total = 0;
  for (const id of ids) {
    const s = state.sharesById[id];
    if (s && s.target.kind === 'artifact_html' && s.target.artifactId === artifactId) {
      total += s.unreadCommentCount;
    }
  }
  return total;
}

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createShareStoreSlice(set: StoreSet, get: StoreGet): ShareStoreSlice {
  return {
    ...INITIAL_SHARE_SLICE_STATE,

    loadShareComments: async (shareId, force = false) => {
      if (!force && get().commentsByShareId[shareId] !== undefined) return;
      if (get().commentsLoadingByShareId[shareId]) return;
      set((s) => ({
        commentsLoadingByShareId: { ...s.commentsLoadingByShareId, [shareId]: true },
      }));
      try {
        const res = await shareApi.listComments(shareId, 'all');
        set((s) => ({
          commentsByShareId: { ...s.commentsByShareId, [shareId]: res.comments },
        }));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '加载评审评论失败');
      } finally {
        set((s) => ({
          commentsLoadingByShareId: { ...s.commentsLoadingByShareId, [shareId]: false },
        }));
      }
    },

    createShare: async (workspaceId, input) => {
      const res = await shareApi.createShare(workspaceId, input);
      set((s) => upsertShareInMaps(s, res.share));
      return res.share;
    },

    updateShare: async (shareId, input) => {
      try {
        const res = await shareApi.updateShare(shareId, input);
        set((s) => upsertShareInMaps(s, res.share));
        return res.share;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '更新分享失败');
        return null;
      }
    },

    deleteShare: async (shareId) => {
      const existing = get().sharesById[shareId];
      if (!existing) return false;
      try {
        await shareApi.deleteShare(shareId);
        set((s) =>
          applyShareWsEvent(s, {
            eventSeq: 0,
            type: 'share_deleted',
            shareId,
            workspaceId: existing.workspaceId,
          }),
        );
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '删除分享失败');
        return false;
      }
    },

    markShareCommentsRead: async (shareId, commentIds) => {
      try {
        const res = await shareApi.markCommentsRead(
          shareId,
          commentIds ? { commentIds: [...commentIds] } : {},
        );
        set((s) => {
          const maps = upsertShareInMaps(s, res.share);
          const list = s.commentsByShareId[shareId];
          if (!list) return maps;
          const idSet = commentIds ? new Set(commentIds) : null;
          return {
            ...maps,
            commentsByShareId: {
              ...s.commentsByShareId,
              [shareId]: list.map((c) => (!idSet || idSet.has(c.id) ? { ...c, unread: false } : c)),
            },
          };
        });
      } catch {
        // silent read receipt failure
      }
    },

    updateShareCommentStatus: async (commentId, status) => {
      try {
        const res = await shareApi.updateCommentStatus(commentId, { status });
        set((s) =>
          applyShareWsEvent(s, {
            eventSeq: 0,
            type: 'share_comment_upserted',
            share: res.share,
            comment: res.comment,
          }),
        );
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '更新评论状态失败');
      }
    },

    deleteShareComment: async (commentId) => {
      try {
        await shareApi.deleteComment(commentId);
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '删除评论失败');
      }
    },

    stageShareCommentsForComposer: (workspaceId, commentIds) => {
      if (commentIds.length === 0) return;
      set((s) => {
        const existing = s.stagedShareCommentIdsByWorkspace[workspaceId] ?? [];
        const merged = [...new Set([...existing, ...commentIds])];
        return {
          stagedShareCommentIdsByWorkspace: {
            ...s.stagedShareCommentIdsByWorkspace,
            [workspaceId]: merged,
          },
        };
      });
    },

    unstageShareComment: (workspaceId, commentId) => {
      set((s) => {
        const existing = s.stagedShareCommentIdsByWorkspace[workspaceId] ?? [];
        const next = existing.filter((id) => id !== commentId);
        return {
          stagedShareCommentIdsByWorkspace: {
            ...s.stagedShareCommentIdsByWorkspace,
            [workspaceId]: next,
          },
        };
      });
    },

    clearStagedShareComments: (workspaceId) => {
      set((s) => {
        if (!(workspaceId in s.stagedShareCommentIdsByWorkspace)) return s;
        const next = { ...s.stagedShareCommentIdsByWorkspace };
        delete next[workspaceId];
        return { stagedShareCommentIdsByWorkspace: next };
      });
    },

    openShareDialog: (target) => set({ shareDialogTarget: target }),
    closeShareDialog: () => set({ shareDialogTarget: null }),
    setOpenCommentsShareForSurface: (surfaceKey, shareId) =>
      set((s) => ({
        openCommentsShareIdBySurface: {
          ...s.openCommentsShareIdBySurface,
          [surfaceKey]: shareId,
        },
      })),
    setHighlightedShareCommentId: (commentId) => set({ highlightedShareCommentId: commentId }),

    saveShareDomainConfig: async (config) => {
      try {
        await shareApi.putShareDomainConfig({ config });
        set({ shareDomainConfig: config });
        notifyToast('success', '分享域名已保存');
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '保存分享域名失败');
        return false;
      }
    },
  };
}
