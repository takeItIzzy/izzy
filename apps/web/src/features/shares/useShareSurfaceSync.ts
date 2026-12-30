import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PagePinDescriptor, ShareComment, ShareMeta } from '@izzy/shared';
import type { WebAnnotatorTransport } from '@/features/web-annotations/annotatorTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_COMMENTS: readonly ShareComment[] = [];

export function useShareSurfaceSync(opts: {
  readonly transport: WebAnnotatorTransport;
  readonly activeShare: ShareMeta | null;
  readonly currentRoutePath: string;
  readonly isActive: boolean;
}) {
  const { transport, activeShare, currentRoutePath, isActive } = opts;
  const shareId = activeShare?.id ?? null;
  const comments =
    useWorkbenchStore((s) => (shareId ? s.commentsByShareId[shareId] : undefined)) ??
    EMPTY_COMMENTS;
  const loadShareComments = useWorkbenchStore((s) => s.loadShareComments);
  const [matchedElementKeys, setMatchedElementKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isActive || !shareId || !activeShare || activeShare.totalCommentCount === 0) return;
    void loadShareComments(shareId);
  }, [activeShare, isActive, loadShareComments, shareId]);

  useEffect(() => {
    if (!transport.supported) return;
    return transport.subscribe((ev) => {
      if (ev.type === 'pins_match_state') {
        setMatchedElementKeys(new Set(ev.matchedElementKeys));
      }
    });
  }, [transport]);

  const externalPins = useMemo<PagePinDescriptor[]>(() => {
    if (!activeShare || comments.length === 0) return [];
    const normCurrent = (currentRoutePath || '/').split('#')[0] || '/';
    const visible =
      activeShare.target.kind === 'local_server'
        ? comments.filter((c) => ((c.routePath || '/').split('#')[0] || '/') === normCurrent)
        : comments;
    const byKey = new Map<string, ShareComment[]>();
    for (const c of visible) {
      if (c.status === 'resolved') continue;
      const bucket = byKey.get(c.anchor.elementKey) ?? [];
      bucket.push(c);
      byKey.set(c.anchor.elementKey, bucket);
    }
    return [...byKey.entries()].map(([elementKey, list]) => {
      const first = list[0]!;
      return {
        elementKey,
        selector: first.anchor.selector,
        count: list.length,
        pinAnchorRatio: first.anchor.pinAnchorRatio,
        variant: 'external',
        label: list.length > 1 ? String(list.length) : first.authorName.slice(0, 1).toUpperCase(),
        color: first.authorColor,
        expectedTagName: first.anchor.tagName,
        expectedTextExcerpt: first.anchor.textExcerpt,
      };
    });
  }, [activeShare, comments, currentRoutePath]);

  const focusComment = useCallback(
    (comment: ShareComment) => {
      if (!transport.supported) return;
      transport.sendCommand({
        type: 'focus_pin',
        elementKey: comment.anchor.elementKey,
        selector: comment.anchor.selector,
        expectedTagName: comment.anchor.tagName,
        expectedTextExcerpt: comment.anchor.textExcerpt,
      });
    },
    [transport],
  );

  return {
    externalPins,
    matchedElementKeys,
    focusComment,
  };
}
