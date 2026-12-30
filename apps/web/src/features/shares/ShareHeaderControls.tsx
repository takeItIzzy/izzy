import { MessagesSquare, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ShareHeaderControlsProps {
  readonly isShared: boolean;
  readonly commentCount: number;
  readonly unreadCount: number;
  readonly commentsOpen: boolean;
  readonly shareDisabled?: boolean;
  readonly onOpenShare: () => void;
  readonly onToggleComments: () => void;
}

export function ShareHeaderControls({
  isShared,
  commentCount,
  unreadCount,
  commentsOpen,
  shareDisabled = false,
  onOpenShare,
  onToggleComments,
}: ShareHeaderControlsProps) {
  const showComments = isShared || commentCount > 0;
  const shareLabel = isShared ? '分享设置' : '分享';

  if (!showComments) {
    return (
      <div className="desktop-no-drag flex shrink-0 items-center">
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          disabled={shareDisabled}
          title={shareLabel}
          aria-label={shareLabel}
          onClick={onOpenShare}
          className="size-7 rounded-full border-border bg-card text-secondary-foreground shadow-card hover:bg-accent hover:text-foreground dark:bg-card dark:hover:bg-accent"
        >
          <Share2 className="size-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label="分享与评论"
      className="desktop-no-drag inline-flex h-7 shrink-0 items-center rounded-full border border-border bg-card p-0.5 shadow-card"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={shareDisabled}
        title={shareLabel}
        aria-label={shareLabel}
        onClick={onOpenShare}
        className="relative size-6 rounded-full border-0 text-secondary-foreground shadow-none hover:bg-accent hover:text-foreground active:translate-y-0"
      >
        <Share2 className="size-3.5" />
        {isShared ? (
          <span
            aria-hidden="true"
            className="absolute right-0.5 bottom-0.5 size-1.5 rounded-full bg-success ring-1 ring-card"
          />
        ) : null}
      </Button>

      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border" />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title="评论"
        aria-label={`评论 ${commentCount}`}
        aria-pressed={commentsOpen}
        onClick={onToggleComments}
        className={cn(
          'relative h-6 gap-1 rounded-full border-0 px-2 text-[11.5px] font-medium shadow-none active:translate-y-0',
          commentsOpen
            ? 'bg-primary-soft text-primary-text hover:bg-primary-soft'
            : 'text-secondary-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <MessagesSquare className="size-3.5 shrink-0" />
        <span className="font-mono leading-none tabular-nums">{commentCount}</span>
        {unreadCount > 0 ? (
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-primary" />
        ) : null}
      </Button>
    </div>
  );
}
