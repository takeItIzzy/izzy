import { describe, expect, it } from 'vitest';
import type { ShareComment, ShareMeta } from '@izzy/shared';
import {
  applyShareWsEvent,
  hydrateSharesState,
  INITIAL_SHARE_SLICE_STATE,
  selectArtifactUnreadShareComments,
  selectWorkspaceUnreadByTargetKind,
  selectWorkspaceUnreadShareComments,
  type ShareStoreSlice,
} from '../shareStoreSlice';

const SAMPLE_SHARE: ShareMeta = {
  id: 'shr_1',
  workspaceId: 'ws_1',
  title: 'Demo HTML',
  token: 'abcdefgh12',
  shareUrl: 'https://s-abcdefgh12.example.com/',
  target: { kind: 'artifact_html', artifactId: 'art_1', versionMode: 'follow_latest' },
  status: 'active',
  allowComments: true,
  hasPasscode: false,
  expiresAt: null,
  openCommentCount: 1,
  unreadCommentCount: 1,
  totalCommentCount: 1,
  lastCommentAt: 100,
  createdAt: 100,
  updatedAt: 100,
};

const SAMPLE_COMMENT: ShareComment = {
  id: 'shc_1',
  shareId: 'shr_1',
  workspaceId: 'ws_1',
  authorName: '张三',
  text: '间距紧了点',
  status: 'open',
  unread: true,
  routePath: '/',
  pageTitle: 'Demo',
  anchor: {
    elementKey: 'el_1',
    selector: 'div',
    tagName: 'div',
    textExcerpt: 'Hi',
    htmlSnippet: '<div>Hi</div>',
    rect: { x: 0, y: 0, width: 100, height: 40 },
    viewport: { width: 1280, height: 720 },
    pinAnchorRatio: { rx: 0.5, ry: 0.5 },
  },
  actionTrail: [],
  createdAt: 100,
  updatedAt: 100,
};

function makeState(overrides: Partial<ShareStoreSlice> = {}): ShareStoreSlice {
  return {
    ...INITIAL_SHARE_SLICE_STATE,
    loadShareComments: async () => {},
    createShare: async () => null,
    updateShare: async () => null,
    deleteShare: async () => false,
    markShareCommentsRead: async () => {},
    updateShareCommentStatus: async () => {},
    deleteShareComment: async () => {},
    stageShareCommentsForComposer: () => {},
    unstageShareComment: () => {},
    clearStagedShareComments: () => {},
    openShareDialog: () => {},
    closeShareDialog: () => {},
    setOpenCommentsShareForSurface: () => {},
    setHighlightedShareCommentId: () => {},
    saveShareDomainConfig: async () => true,
    ...overrides,
  };
}

describe('shareStoreSlice reducers & selectors', () => {
  it('hydrates shares and calculates granular unread counts', () => {
    const devShare: ShareMeta = {
      ...SAMPLE_SHARE,
      id: 'shr_2',
      target: { kind: 'local_server', port: 5173, initialPath: '/', forwardHmrWs: false },
      unreadCommentCount: 2,
    };
    const hydrated = hydrateSharesState([SAMPLE_SHARE, devShare], {
      baseDomain: 'example.com',
      hostPrefix: 's-',
    });
    expect(selectWorkspaceUnreadShareComments(hydrated, 'ws_1')).toBe(3);
    expect(selectWorkspaceUnreadByTargetKind(hydrated, 'ws_1', 'artifact_html')).toBe(1);
    expect(selectWorkspaceUnreadByTargetKind(hydrated, 'ws_1', 'local_server')).toBe(2);
    expect(selectArtifactUnreadShareComments(hydrated, 'ws_1', 'art_1')).toBe(1);
  });

  it('applies comment upsert and delete WS events cleanly', () => {
    let state = makeState({
      ...hydrateSharesState([SAMPLE_SHARE], null),
      commentsByShareId: { shr_1: [] },
      stagedShareCommentIdsByWorkspace: { ws_1: ['shc_1'] },
    });
    state = {
      ...state,
      ...applyShareWsEvent(state, {
        eventSeq: 1,
        type: 'share_comment_upserted',
        share: { ...SAMPLE_SHARE, unreadCommentCount: 2 },
        comment: SAMPLE_COMMENT,
      }),
    };
    expect(state.commentsByShareId.shr_1).toHaveLength(1);
    expect(state.sharesById.shr_1?.unreadCommentCount).toBe(2);

    state = {
      ...state,
      ...applyShareWsEvent(state, {
        eventSeq: 2,
        type: 'share_comments_deleted',
        share: { ...SAMPLE_SHARE, unreadCommentCount: 0, totalCommentCount: 0 },
        commentIds: ['shc_1'],
      }),
    };
    expect(state.commentsByShareId.shr_1).toHaveLength(0);
    expect(state.stagedShareCommentIdsByWorkspace.ws_1).toEqual([]);
  });
});
