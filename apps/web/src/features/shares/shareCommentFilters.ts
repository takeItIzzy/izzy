import type { ShareComment, ShareCommentStatus, ShareMeta } from '@izzy/shared';
import type { ShareCommentMatchState } from './ShareCommentCard';

export type ShareCommentFilter = 'unresolved' | 'all' | 'resolved';

export function normalizeShareRoute(raw: string): string {
  return (raw || '/').split('#')[0] || '/';
}

export function willStatusLeaveFilter(
  filter: ShareCommentFilter,
  nextStatus: ShareCommentStatus,
): boolean {
  if (filter === 'all') return false;
  if (filter === 'resolved') return nextStatus !== 'resolved';
  return nextStatus === 'resolved';
}

export function filterVisibleShareComments(
  comments: readonly ShareComment[],
  filter: ShareCommentFilter,
  leavingIds: ReadonlySet<string>,
): readonly ShareComment[] {
  if (filter === 'all') return comments;
  if (filter === 'resolved') {
    return comments.filter((c) => c.status === 'resolved' || leavingIds.has(c.id));
  }
  return comments.filter((c) => c.status !== 'resolved' || leavingIds.has(c.id));
}

export function resolveShareCommentMatchState(opts: {
  readonly shareTargetKind: ShareMeta['target']['kind'];
  readonly comment: Pick<ShareComment, 'routePath' | 'artifactVersionId' | 'anchor'>;
  readonly currentRoutePath: string;
  readonly matchedElementKeys: ReadonlySet<string>;
  readonly currentArtifactVersionId?: string;
}): ShareCommentMatchState {
  const commentRoute = normalizeShareRoute(opts.comment.routePath);
  const currentNorm = normalizeShareRoute(opts.currentRoutePath);
  if (opts.shareTargetKind === 'local_server' && commentRoute !== currentNorm) {
    return 'different_route';
  }
  if (opts.matchedElementKeys.has(opts.comment.anchor.elementKey)) {
    return 'on_screen';
  }
  if (
    opts.shareTargetKind === 'artifact_html' &&
    opts.currentArtifactVersionId &&
    opts.comment.artifactVersionId &&
    opts.comment.artifactVersionId !== opts.currentArtifactVersionId
  ) {
    return 'stale_version';
  }
  return 'hidden_state';
}

export async function waitForElementLeaveAnimations(
  el: HTMLElement | undefined,
  fallbackMs = 340,
): Promise<void> {
  if (
    typeof window === 'undefined' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }

  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });

  const animations = el?.getAnimations?.({ subtree: true }) ?? [];
  if (animations.length === 0) return;

  await Promise.race([
    Promise.allSettled(animations.map((a) => a.finished)),
    new Promise<void>((resolve) => setTimeout(resolve, fallbackMs)),
  ]);
}
