import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShareComment, ShareCommentStatus, ShareMeta } from '@izzy/shared';
import { MessageSquare, Send, X } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { notifyToast } from '@/components/patterns/notifyToast';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ShareCommentCard } from './ShareCommentCard';
import {
  filterVisibleShareComments,
  resolveShareCommentMatchState,
  waitForElementLeaveAnimations,
  willStatusLeaveFilter,
  type ShareCommentFilter,
} from './shareCommentFilters';
import styles from './ShareCommentsDrawer.module.css';

export {
  filterVisibleShareComments,
  resolveShareCommentMatchState,
  willStatusLeaveFilter,
  type ShareCommentFilter,
};

interface LeavingEntry {
  kind: 'resolve' | 'reopen' | 'delete';
  optimisticStatus?: ShareCommentStatus;
}

export interface ShareCommentsDrawerProps {
  readonly open: boolean;
  readonly shares: readonly ShareMeta[];
  readonly activeShareId: string | null;
  readonly onSelectShare: (shareId: string) => void;
  readonly onClose: () => void;
  readonly currentRoutePath: string;
  readonly currentArtifactVersionId?: string;
  readonly matchedElementKeys: ReadonlySet<string>;
  readonly onFocusComment: (comment: ShareComment) => void;
  readonly onNavigateRoute?: (share: ShareMeta, routePath: string) => void;
  readonly onPreviewImage?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}

const EMPTY_COMMENTS: readonly ShareComment[] = [];

export function ShareCommentsDrawer({
  open,
  shares,
  activeShareId,
  onSelectShare,
  onClose,
  currentRoutePath,
  currentArtifactVersionId,
  matchedElementKeys,
  onFocusComment,
  onNavigateRoute,
  onPreviewImage,
}: ShareCommentsDrawerProps) {
  const [filter, setFilter] = useState<ShareCommentFilter>('unresolved');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastSelectedCount, setLastSelectedCount] = useState(1);
  const [leavingById, setLeavingById] = useState<Record<string, LeavingEntry>>({});
  const [statusFeedbackById, setStatusFeedbackById] = useState<Record<string, 'resolved' | 'open'>>(
    {},
  );

  const effectiveShare =
    shares.find((s) => s.id === activeShareId) ?? (shares.length > 0 ? shares[0]! : null);
  const [cachedShare, setCachedShare] = useState<ShareMeta | null>(effectiveShare);
  if (
    effectiveShare &&
    (!cachedShare ||
      cachedShare.id !== effectiveShare.id ||
      cachedShare.updatedAt !== effectiveShare.updatedAt ||
      cachedShare.unreadCommentCount !== effectiveShare.unreadCommentCount ||
      cachedShare.title !== effectiveShare.title ||
      cachedShare.status !== effectiveShare.status)
  ) {
    setCachedShare(effectiveShare);
  }
  const displayShare = effectiveShare ?? cachedShare;
  const shareId = effectiveShare?.id ?? null;
  const displayShareId = displayShare?.id ?? null;
  const isOpen = open && Boolean(effectiveShare);
  const scopeKey = `${displayShareId ?? ''}:${filter}`;
  const [trackedScopeKey, setTrackedScopeKey] = useState(scopeKey);
  if (trackedScopeKey !== scopeKey) {
    setTrackedScopeKey(scopeKey);
    if (Object.keys(leavingById).length > 0) setLeavingById({});
    if (Object.keys(statusFeedbackById).length > 0) setStatusFeedbackById({});
  }

  const slotRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const epochRef = useRef(0);
  const feedbackTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const comments =
    useWorkbenchStore((s) => (displayShareId ? s.commentsByShareId[displayShareId] : undefined)) ??
    EMPTY_COMMENTS;
  const loading = useWorkbenchStore((s) =>
    displayShareId ? Boolean(s.commentsLoadingByShareId[displayShareId]) : false,
  );
  const highlightedCommentId = useWorkbenchStore((s) => s.highlightedShareCommentId);
  const loadShareComments = useWorkbenchStore((s) => s.loadShareComments);
  const markShareCommentsRead = useWorkbenchStore((s) => s.markShareCommentsRead);
  const updateShareCommentStatus = useWorkbenchStore((s) => s.updateShareCommentStatus);
  const deleteShareComment = useWorkbenchStore((s) => s.deleteShareComment);
  const stageShareCommentsForComposer = useWorkbenchStore((s) => s.stageShareCommentsForComposer);

  useEffect(() => {
    if (!open || !shareId) return;
    void loadShareComments(shareId, true);
  }, [loadShareComments, open, shareId]);

  useEffect(() => {
    if (!open || !shareId || !effectiveShare || effectiveShare.unreadCommentCount === 0) return;
    void markShareCommentsRead(shareId);
  }, [effectiveShare, markShareCommentsRead, open, shareId]);

  const clearFeedbackTimers = useCallback(() => {
    for (const timer of feedbackTimersRef.current.values()) {
      clearTimeout(timer);
    }
    feedbackTimersRef.current.clear();
  }, []);

  useEffect(() => {
    epochRef.current += 1;
    clearFeedbackTimers();
  }, [clearFeedbackTimers, scopeKey]);

  useEffect(() => clearFeedbackTimers, [clearFeedbackTimers]);

  const leavingIds = useMemo(() => new Set(Object.keys(leavingById)), [leavingById]);
  const visibleComments = useMemo(
    () => filterVisibleShareComments(comments, filter, leavingIds),
    [comments, filter, leavingIds],
  );

  const waitForSlotLeaveTransition = useCallback(
    (commentId: string, fallbackMs = 340) =>
      waitForElementLeaveAnimations(slotRefs.current.get(commentId), fallbackMs),
    [],
  );

  const clearLeavingEntry = useCallback((commentId: string, epoch: number) => {
    if (epochRef.current !== epoch) return;
    setLeavingById((prev) => {
      if (!(commentId in prev)) return prev;
      const next = { ...prev };
      delete next[commentId];
      return next;
    });
  }, []);

  const removeSelectedId = useCallback((targetId: string) => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => id !== targetId);
      if (next.length > 0) setLastSelectedCount(next.length);
      return next;
    });
  }, []);

  const handleChangeStatus = useCallback(
    async (commentId: string, nextStatus: ShareCommentStatus) => {
      if (leavingById[commentId]) return;

      if (willStatusLeaveFilter(filter, nextStatus)) {
        const epoch = epochRef.current;
        removeSelectedId(commentId);
        setLeavingById((prev) => ({
          ...prev,
          [commentId]: {
            kind: nextStatus === 'resolved' ? 'resolve' : 'reopen',
            optimisticStatus: nextStatus,
          },
        }));
        await Promise.all([
          waitForSlotLeaveTransition(commentId),
          updateShareCommentStatus(commentId, nextStatus),
        ]);
        clearLeavingEntry(commentId, epoch);
        return;
      }

      void updateShareCommentStatus(commentId, nextStatus);
      const feedback: 'resolved' | 'open' = nextStatus === 'resolved' ? 'resolved' : 'open';
      const existingTimer = feedbackTimersRef.current.get(commentId);
      if (existingTimer) clearTimeout(existingTimer);
      setStatusFeedbackById((prev) => ({ ...prev, [commentId]: feedback }));
      const timer = setTimeout(() => {
        feedbackTimersRef.current.delete(commentId);
        setStatusFeedbackById((prev) => {
          if (!(commentId in prev)) return prev;
          const next = { ...prev };
          delete next[commentId];
          return next;
        });
      }, 320);
      feedbackTimersRef.current.set(commentId, timer);
    },
    [
      clearLeavingEntry,
      filter,
      leavingById,
      removeSelectedId,
      updateShareCommentStatus,
      waitForSlotLeaveTransition,
    ],
  );

  const handleDelete = useCallback(
    async (commentId: string) => {
      if (leavingById[commentId]) return;
      const epoch = epochRef.current;
      removeSelectedId(commentId);
      setLeavingById((prev) => ({ ...prev, [commentId]: { kind: 'delete' } }));
      await waitForSlotLeaveTransition(commentId);
      await deleteShareComment(commentId);
      clearLeavingEntry(commentId, epoch);
    },
    [
      clearLeavingEntry,
      deleteShareComment,
      leavingById,
      removeSelectedId,
      waitForSlotLeaveTransition,
    ],
  );

  if (!displayShare) return null;

  const resolveMatchState = (comment: ShareComment) =>
    resolveShareCommentMatchState({
      shareTargetKind: displayShare.target.kind,
      comment,
      currentRoutePath,
      matchedElementKeys,
      currentArtifactVersionId,
    });

  const handleFocusComment = (comment: ShareComment, sourceEl?: HTMLElement | null) => {
    const matchState = resolveMatchState(comment);
    if (matchState === 'on_screen') {
      onFocusComment(comment);
      return;
    }
    if (matchState === 'different_route' && onNavigateRoute) {
      onNavigateRoute(displayShare, comment.routePath);
      return;
    }
    if (comment.snapshotUrl && onPreviewImage) {
      onPreviewImage(
        {
          title: `${comment.authorName} · ${comment.routePath || '/'}`,
          url: daemonClient.resolveAssetUrl(comment.snapshotUrl),
          naturalWidth: comment.snapshotWidth,
          naturalHeight: comment.snapshotHeight,
        },
        sourceEl,
      );
      return;
    }
    notifyToast(
      'info',
      matchState === 'stale_version'
        ? '页面已更新，原标注元素在当前版本未找到'
        : '当前页面未找到该元素',
    );
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length > 0) setLastSelectedCount(next.length);
      return next;
    });
  };

  const handleSelectAllOpen = () => {
    const openIds = comments
      .filter((c) => c.status !== 'resolved' && !leavingById[c.id])
      .map((c) => c.id);
    if (openIds.length > 0) setLastSelectedCount(openIds.length);
    setSelectedIds(openIds);
  };

  const handleStage = () => {
    if (selectedIds.length === 0) return;
    stageShareCommentsForComposer(displayShare.workspaceId, selectedIds);
    setSelectedIds([]);
  };

  const hasSelection = selectedIds.length > 0;
  const shownSelectionCount = hasSelection ? selectedIds.length : lastSelectedCount;

  return (
    <div
      data-share-comments-drawer=""
      data-state={isOpen ? 'open' : 'closed'}
      aria-hidden={!isOpen || undefined}
      inert={!isOpen || undefined}
      className={cn(
        styles.drawer,
        'absolute inset-y-0 right-0 z-30 flex w-[312px] max-w-full flex-col border-l border-border bg-background/95 shadow-popover backdrop-blur-xl',
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
          <MessageSquare className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">评审评论</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="收起评论"
          onClick={onClose}
          className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </Button>
      </div>

      {shares.length > 1 ? (
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-2.5 py-1.5">
          {shares.map((s) => (
            <Button
              key={s.id}
              type="button"
              variant={s.id === displayShare.id ? 'soft' : 'ghost'}
              size="xs"
              onClick={() => {
                setSelectedIds([]);
                onSelectShare(s.id);
              }}
              className="h-6 shrink-0 gap-1 rounded-full px-2 text-[11px]"
            >
              <span className="max-w-[110px] truncate">{s.title}</span>
              {s.unreadCommentCount > 0 ? (
                <span className="size-1.5 rounded-full bg-primary" />
              ) : null}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
        <SegmentedTabsGroup size="sm" aria-label="评论筛选" className="rounded-full">
          <SegmentedTabButton
            size="sm"
            active={filter === 'unresolved'}
            onClick={() => setFilter('unresolved')}
            className="rounded-full px-2 text-[11px]"
          >
            未处理
          </SegmentedTabButton>
          <SegmentedTabButton
            size="sm"
            active={filter === 'all'}
            onClick={() => setFilter('all')}
            className="rounded-full px-2 text-[11px]"
          >
            全部
          </SegmentedTabButton>
          <SegmentedTabButton
            size="sm"
            active={filter === 'resolved'}
            onClick={() => setFilter('resolved')}
            className="rounded-full px-2 text-[11px]"
          >
            已解决
          </SegmentedTabButton>
        </SegmentedTabsGroup>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={handleSelectAllOpen}
          className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
        >
          全选
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2.5 pt-2.5 pb-0.5">
        {loading && comments.length === 0 ? (
          <div
            className={cn(styles.emptyState, 'py-10 text-center text-[12px] text-muted-foreground')}
          >
            加载中...
          </div>
        ) : visibleComments.length === 0 ? (
          <div
            className={cn(styles.emptyState, 'py-10 text-center text-[12px] text-muted-foreground')}
          >
            暂无评论
          </div>
        ) : (
          visibleComments.map((comment) => {
            const leaving = leavingById[comment.id];
            const renderedComment = leaving?.optimisticStatus
              ? { ...comment, status: leaving.optimisticStatus }
              : comment;
            const feedback = statusFeedbackById[comment.id];

            return (
              <div
                key={comment.id}
                ref={(el) => {
                  if (el) {
                    slotRefs.current.set(comment.id, el);
                  } else {
                    slotRefs.current.delete(comment.id);
                  }
                }}
                data-leaving={leaving?.kind}
                className={styles.commentSlot}
              >
                <div className={styles.commentSlotInner}>
                  <div className={styles.commentCardMotion}>
                    <ShareCommentCard
                      comment={renderedComment}
                      matchState={resolveMatchState(comment)}
                      selected={selectedIds.includes(comment.id)}
                      highlighted={highlightedCommentId === comment.id}
                      isLeaving={Boolean(leaving)}
                      className={
                        feedback === 'resolved'
                          ? styles.statusPulseResolve
                          : feedback === 'open'
                            ? styles.statusPulseReopen
                            : undefined
                      }
                      onToggleSelect={toggleId}
                      onFocus={handleFocusComment}
                      onNavigateRoute={
                        onNavigateRoute
                          ? (route) => onNavigateRoute(displayShare, route)
                          : undefined
                      }
                      onChangeStatus={(id, status) => void handleChangeStatus(id, status)}
                      onDelete={(id) => void handleDelete(id)}
                      onPreviewImage={onPreviewImage}
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div
        data-open={hasSelection ? 'true' : 'false'}
        aria-hidden={!hasSelection || undefined}
        inert={!hasSelection || undefined}
        className={styles.selectionBar}
      >
        <div className={styles.selectionBarInner}>
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-3 py-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setSelectedIds([])}
              className="h-7 px-2 text-[11.5px] text-muted-foreground"
            >
              取消 ({shownSelectionCount})
            </Button>
            <Button
              type="button"
              variant="default"
              size="xs"
              onClick={handleStage}
              className="h-7 gap-1.5 rounded-lg px-3 text-[12px]"
            >
              <Send className="size-3" />
              <span>带入对话 ({shownSelectionCount})</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
