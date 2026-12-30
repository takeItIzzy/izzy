import type {
  CreateShareRequest,
  CreateShareResponse,
  ListShareCommentsResponse,
  ListSharesResponse,
  MarkShareCommentsReadRequest,
  MarkShareCommentsReadResponse,
  PatchShareCommentRequest,
  PatchShareCommentResponse,
  PatchShareRequest,
  PatchShareResponse,
  PreflightShareRequest,
  PreflightShareResponse,
  PutShareDomainConfigRequest,
  ShareCommentStatus,
  ShareDomainConfig,
  ShareDomainConfigResponse,
  VerifyShareDomainResponse,
} from '@izzy/shared';
import { daemonClient } from './daemonClient';

export const shareApi = {
  getShareDomainConfig(): Promise<ShareDomainConfigResponse> {
    return daemonClient.requestJson('/api/mobile/remote/share-domain');
  },

  putShareDomainConfig(input: PutShareDomainConfigRequest): Promise<void> {
    return daemonClient.requestVoid('/api/mobile/remote/share-domain', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  verifyDomain(config: ShareDomainConfig): Promise<VerifyShareDomainResponse> {
    return daemonClient.requestJson('/api/mobile/remote/share-domain/verify', {
      method: 'POST',
      body: JSON.stringify({ config }),
    });
  },

  preflight(workspaceId: string, input: PreflightShareRequest): Promise<PreflightShareResponse> {
    return daemonClient.requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/shares/preflight`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  listWorkspaceShares(workspaceId: string, includeRevoked = true): Promise<ListSharesResponse> {
    const query = includeRevoked ? '?includeRevoked=1' : '';
    return daemonClient.requestJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/shares${query}`,
    );
  },

  createShare(workspaceId: string, input: CreateShareRequest): Promise<CreateShareResponse> {
    return daemonClient.requestJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/shares`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateShare(shareId: string, input: PatchShareRequest): Promise<PatchShareResponse> {
    return daemonClient.requestJson(`/api/shares/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteShare(shareId: string): Promise<void> {
    return daemonClient.requestVoid(`/api/shares/${encodeURIComponent(shareId)}`, {
      method: 'DELETE',
    });
  },

  listComments(
    shareId: string,
    status: ShareCommentStatus | 'all' = 'all',
  ): Promise<ListShareCommentsResponse> {
    return daemonClient.requestJson(
      `/api/shares/${encodeURIComponent(shareId)}/comments?status=${encodeURIComponent(status)}`,
    );
  },

  markCommentsRead(
    shareId: string,
    input: MarkShareCommentsReadRequest = {},
  ): Promise<MarkShareCommentsReadResponse> {
    return daemonClient.requestJson(
      `/api/shares/${encodeURIComponent(shareId)}/comments/mark-read`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  updateCommentStatus(
    commentId: string,
    input: PatchShareCommentRequest,
  ): Promise<PatchShareCommentResponse> {
    return daemonClient.requestJson(`/api/share-comments/${encodeURIComponent(commentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  deleteComment(commentId: string): Promise<void> {
    return daemonClient.requestVoid(`/api/share-comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
  },
};
