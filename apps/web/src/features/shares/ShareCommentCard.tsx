import type { ShareComment, ShareCommentStatus } from '@izzy/shared';
import {
  ArrowUpRight,
  CheckCircle2,
  CheckSquare2,
  EyeOff,
  History,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export type ShareCommentMatchState =
  | 'on_screen'
  | 'different_route'
  | 'hidden_state'
  | 'stale_version';

export interface ShareCommentCardProps {
  readonly comment: ShareComment;
  readonly matchState: ShareCommentMatchState;
  readonly selected: boolean;
  readonly highlighted?: boolean;
  readonly isLeaving?: boolean;
  readonly className?: string;
  readonly onToggleSelect: (commentId: string) => void;
  readonly onFocus: (comment: ShareComment, sourceEl?: HTMLElement | null) => void;
  readonly onNavigateRoute?: (routePath: string) => void;
  readonly onChangeStatus: (commentId: string, status: ShareCommentStatus) => void;
  readonly onDelete: (commentId: string) => void;
  readonly onPreviewImage?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}

const STATUS_LABEL: Record<ShareCommentStatus, string> = {
  open: '未处理',
  discussed: '已讨论',
  resolved: '已解决',
};

const MATCH_STATE_META: Record<
  'stale_version' | 'hidden_state',
  { label: string; className: string }
> = {
  stale_version: {
    label: '页面已更新，原标注元素在当前版本未找到',
    className: 'bg-muted text-muted-foreground',
  },
  hidden_state: {
    label: '元素未在当前视图显示，可能处于弹窗或折叠等交互态中',
    className: 'bg-warning-soft text-warning-text',
  },
};

function formatTimeShort(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return new Date(ts).toLocaleDateString();
}

export function ShareCommentCard({
  comment,
  matchState,
  selected,
  highlighted = false,
  isLeaving = false,
  className,
  onToggleSelect,
  onFocus,
  onNavigateRoute,
  onChangeStatus,
  onDelete,
  onPreviewImage,
}: ShareCommentCardProps) {
  const snapshotResolvedUrl = comment.snapshotUrl
    ? daemonClient.resolveAssetUrl(comment.snapshotUrl)
    : undefined;

  return (
    <div
      data-share-comment-id={comment.id}
      data-status={comment.status}
      className={cn(
        'flex flex-col gap-2 rounded-xl border bg-card p-2.5 shadow-card transition-[opacity,background-color,border-color,box-shadow] duration-200',
        highlighted ? 'border-primary ring-2 ring-primary/20' : 'border-border',
        selected && 'border-primary/60 bg-primary-soft/20',
        comment.status === 'resolved' &&
          !isLeaving &&
          !selected &&
          !highlighted &&
          'bg-card/75 opacity-80 hover:opacity-100',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={selected ? '取消勾选' : '勾选'}
          onClick={() => onToggleSelect(comment.id)}
          className="mt-0.5 size-5 shrink-0 rounded text-muted-foreground hover:text-foreground"
        >
          {selected ? (
            <CheckSquare2 className="size-3.5 text-primary" />
          ) : (
            <Square className="size-3.5" />
          )}
        </Button>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {comment.unread ? (
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
              ) : null}
              <span
                aria-hidden="true"
                style={comment.authorColor ? { backgroundColor: comment.authorColor } : undefined}
                className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-[9.5px] leading-none font-bold text-primary-foreground"
              >
                {comment.authorName.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate text-[12px] font-semibold text-foreground">
                {comment.authorName}
              </span>
              <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {formatTimeShort(comment.createdAt)}
              </span>
            </div>

            <Badge
              variant="outline"
              className={cn(
                'h-4 shrink-0 px-1.5 text-[10px] font-normal transition-colors duration-200',
                comment.status === 'resolved'
                  ? 'border-success/30 bg-success-soft/70 text-success-text'
                  : comment.status === 'discussed'
                    ? 'border-primary/30 text-primary-text'
                    : 'border-border text-muted-foreground',
              )}
            >
              {STATUS_LABEL[comment.status]}
            </Badge>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={(ev) => onFocus(comment, ev.currentTarget)}
            className="h-auto w-full justify-start rounded px-0 py-0 text-left text-[12.5px] leading-snug font-normal whitespace-pre-wrap break-words text-foreground hover:bg-transparent active:translate-y-0"
          >
            {comment.text}
          </Button>
        </div>
      </div>

      {snapshotResolvedUrl ? (
        <Button
          type="button"
          variant="ghost"
          onClick={(ev) =>
            onPreviewImage?.(
              {
                title: `${comment.authorName} · ${comment.routePath || '/'}`,
                url: snapshotResolvedUrl,
                naturalWidth: comment.snapshotWidth,
                naturalHeight: comment.snapshotHeight,
              },
              ev.currentTarget,
            )
          }
          className="h-auto w-full min-w-0 overflow-hidden rounded-lg border border-border/80 bg-muted/30 p-1.5 hover:border-border-strong"
        >
          <img
            src={snapshotResolvedUrl}
            alt={comment.anchor.tagName}
            loading="lazy"
            decoding="async"
            style={
              comment.snapshotWidth
                ? { maxWidth: `min(100%, ${comment.snapshotWidth}px)` }
                : undefined
            }
            className={cn(
              'mx-auto h-auto w-auto max-w-full object-contain',
              matchState === 'hidden_state' || matchState === 'stale_version'
                ? 'max-h-32'
                : 'max-h-20',
            )}
          />
        </Button>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          {matchState === 'different_route' ? (
            onNavigateRoute ? (
              <Button
                type="button"
                variant="soft"
                size="xs"
                onClick={() => onNavigateRoute(comment.routePath)}
                className="h-5 gap-1 rounded-full px-2 text-[10.5px]"
              >
                <span className="max-w-[110px] truncate font-mono">{comment.routePath}</span>
                <ArrowUpRight className="size-3 shrink-0" />
              </Button>
            ) : (
              <span className="max-w-[120px] truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px]">
                {comment.routePath}
              </span>
            )
          ) : matchState === 'stale_version' || matchState === 'hidden_state' ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  tabIndex={0}
                  data-match-state={matchState}
                  aria-label={MATCH_STATE_META[matchState].label}
                  className={cn(
                    'inline-flex size-5 cursor-default items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                    MATCH_STATE_META[matchState].className,
                  )}
                >
                  {matchState === 'stale_version' ? (
                    <History className="size-3.5" aria-hidden="true" />
                  ) : (
                    <EyeOff className="size-3.5" aria-hidden="true" />
                  )}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" align="start">
                {MATCH_STATE_META[matchState].label}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>

        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={isLeaving}
            title={comment.status === 'resolved' ? '重新打开' : '标记已解决'}
            aria-label={comment.status === 'resolved' ? '重新打开' : '标记已解决'}
            onClick={() =>
              onChangeStatus(comment.id, comment.status === 'resolved' ? 'open' : 'resolved')
            }
            className={cn(
              'size-6 rounded-md transition-colors duration-150',
              comment.status === 'resolved'
                ? 'text-success hover:text-foreground'
                : 'text-muted-foreground hover:text-success',
            )}
          >
            {comment.status === 'resolved' ? (
              <RotateCcw className="size-3.5" />
            ) : (
              <CheckCircle2 className="size-3.5" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title="删除"
            aria-label="删除"
            onClick={() => onDelete(comment.id)}
            className="size-6 rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
