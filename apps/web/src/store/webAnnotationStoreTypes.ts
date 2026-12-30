import type { WebAnnotationComment, WebAnnotationSource, WebElementAnchor } from '@izzy/shared';

/** In-memory screenshot snapshot revoked immediately on delete, clear, consume, or workspace archive. */
export interface DraftWebScreenshot {
  readonly blob: Blob;
  readonly objectUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface DraftWebAnnotationGroup {
  readonly id: string;
  readonly workspaceKey: string;
  readonly source: WebAnnotationSource;
  readonly anchor: WebElementAnchor;
  readonly comments: readonly WebAnnotationComment[];
  readonly screenshot?: DraftWebScreenshot;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface AddWebAnnotationCommentInput {
  readonly workspaceKey: string;
  readonly source: WebAnnotationSource;
  readonly anchor: WebElementAnchor;
  readonly commentText: string;
  readonly screenshot?: DraftWebScreenshot;
  readonly now?: number;
}

export interface WebAnnotationStoreSlice {
  webAnnotationsByWorkspace: Readonly<Record<string, readonly DraftWebAnnotationGroup[]>>;
  addWebAnnotationComment: (input: AddWebAnnotationCommentInput) => DraftWebAnnotationGroup;
  deleteWebAnnotationComment: (workspaceKey: string, groupId: string, commentId: string) => void;
  clearSourceWebAnnotations: (workspaceKey: string, sourceKey: string) => void;
  consumeSubmittedWebAnnotations: (workspaceKey: string, groupIds: readonly string[]) => void;
  clearWorkspaceWebAnnotations: (workspaceKey: string) => void;
}
