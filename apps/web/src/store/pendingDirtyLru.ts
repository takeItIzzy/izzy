import type { DirtyLruConflictDetails, WebAnnotationGroupRef } from '@izzy/shared';

export type PendingDirtyLruPrompt =
  | {
      readonly action: {
        readonly kind: 'send';
        readonly sessionId: string;
        readonly text: string;
        readonly attachmentIds: readonly string[];
        readonly annotationIds?: readonly string[];
        readonly webAnnotations?: readonly WebAnnotationGroupRef[];
      };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: {
        readonly kind: 'create-primary';
        readonly workspaceId: string;
        readonly text: string;
        readonly attachmentIds: readonly string[];
        readonly webAnnotations?: readonly WebAnnotationGroupRef[];
      };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: {
        readonly kind: 'side-send';
        readonly workspaceId: string;
        readonly parentSessionId: string;
        readonly text: string;
      };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: { readonly kind: 'unarchive'; readonly workspaceId: string };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: { readonly kind: 'activate'; readonly workspaceId: string };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: {
        readonly kind: 'direct-send-queued';
        readonly sessionId: string;
        readonly messageId: string;
      };
      readonly details: DirtyLruConflictDetails;
    }
  | {
      readonly action: {
        readonly kind: 'create-workspace-setup';
        readonly clientJobId: string;
        readonly workspaceId: string;
        readonly sessionId: string;
        readonly text: string;
        readonly attachmentIds: readonly string[];
      };
      readonly details: DirtyLruConflictDetails;
    };
