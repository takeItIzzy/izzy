import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Globe, MessageCircle, X } from 'lucide-react';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';
import {
  formatWebAnnotationSourceDisplay,
  formatWebAnnotationSourceLabel,
  formatWebAnnotationTargetSummary,
} from './coordinateUtils';

export interface WebAnnotationComposerTrayProps {
  readonly groups: readonly DraftWebAnnotationGroup[];
  readonly onDeleteComment: (groupId: string, commentId: string) => void;
  readonly onClearAll: () => void;
  readonly onPreviewImage?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}

export function WebAnnotationComposerTray({
  groups,
  onDeleteComment,
  onClearAll,
  onPreviewImage,
}: WebAnnotationComposerTrayProps) {
  const [open, setOpen] = useState(true);

  const { bySource, totalComments } = useMemo(() => {
    const map = new Map<string, DraftWebAnnotationGroup[]>();
    let count = 0;
    for (const g of groups) {
      count += g.comments.length;
      const bucket = map.get(g.source.sourceKey) ?? [];
      bucket.push(g);
      map.set(g.source.sourceKey, bucket);
    }
    return { bySource: [...map.values()], totalComments: count };
  }, [groups]);

  if (groups.length === 0) return null;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="mb-2 overflow-hidden rounded-xl border border-border bg-card shadow-card"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-auto gap-1.5 rounded-md border-0 px-1 py-0.5 text-[12px] font-medium text-foreground hover:bg-transparent active:translate-y-0"
          >
            <MessageCircle className="size-3.5 shrink-0 text-primary" />
            <span>网页标注 · {totalComments} 条</span>
            {open ? (
              <ChevronDown className="size-3.5 text-muted-foreground" />
            ) : (
              <ChevronRight className="size-3.5 text-muted-foreground" />
            )}
          </Button>
        </CollapsibleTrigger>

        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onClearAll}
          className="h-6 rounded-md px-2 text-[11.5px] font-normal text-muted-foreground hover:text-destructive"
        >
          清空
        </Button>
      </div>

      <CollapsibleContent>
        <div className="flex max-h-[240px] flex-col divide-y divide-border overflow-y-auto border-t border-border">
          {bySource.map((bucket) => {
            const source = bucket[0]!.source;
            const SourceIcon = source.kind === 'browser' ? Globe : FileCode2;
            const sourceDisplay = formatWebAnnotationSourceDisplay(source);
            const sourceTitle = source.kind === 'browser' ? source.url : source.title;
            return (
              <div key={source.sourceKey} className="flex flex-col">
                <div
                  title={sourceTitle}
                  className="flex items-center gap-1.5 bg-background/45 px-3 py-1.5 text-[11px]"
                >
                  <SourceIcon className="size-3 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-secondary-foreground">
                    {sourceDisplay.primary}
                  </span>
                  {sourceDisplay.secondary ? (
                    <span className="shrink-0 truncate font-mono text-[10.5px] text-muted-foreground/80">
                      {sourceDisplay.secondary}
                    </span>
                  ) : null}
                </div>

                <div className="divide-y divide-border/60">
                  {bucket.map((group) => {
                    const target = formatWebAnnotationTargetSummary(group.anchor);
                    const hasMultiple = group.comments.length > 1;
                    return (
                      <div key={group.id} className="flex items-start gap-2.5 px-3 py-2">
                        {group.screenshot ? (
                          <div className="relative shrink-0">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={group.anchor.tagName}
                              onClick={(ev) =>
                                onPreviewImage?.(
                                  {
                                    title: formatWebAnnotationSourceLabel(source),
                                    url: group.screenshot!.objectUrl,
                                    naturalWidth: group.screenshot!.width,
                                    naturalHeight: group.screenshot!.height,
                                  },
                                  ev.currentTarget,
                                )
                              }
                              className="h-10 w-14 overflow-hidden rounded-lg border border-border/80 bg-muted/40 p-0 shadow-none hover:border-border-strong"
                            >
                              <img
                                src={group.screenshot.objectUrl}
                                alt={group.anchor.tagName}
                                className="h-full w-full object-cover"
                              />
                            </Button>
                            {hasMultiple ? (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-[8px_8px_8px_3px] bg-primary px-1 font-mono text-[10px] leading-none font-bold text-primary-foreground shadow-card tabular-nums"
                              >
                                {group.comments.length}
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        <div
                          className={cn(
                            'flex min-w-0 flex-1 flex-col gap-0.5',
                            !group.screenshot && 'border-l-2 border-primary/50 pl-2',
                          )}
                        >
                          <p
                            title={`<${group.anchor.tagName}> ${group.anchor.selector}`}
                            className={cn(
                              'truncate text-[11px] leading-4 text-muted-foreground',
                              target.isCode && 'font-mono',
                            )}
                          >
                            {target.label}
                          </p>

                          <div className="flex flex-col gap-0.5">
                            {group.comments.map((comment) => (
                              <div
                                key={comment.id}
                                className="group/comment flex items-start justify-between gap-2 text-[12.5px] leading-snug"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-1.5 text-foreground">
                                  {hasMultiple ? (
                                    <span
                                      aria-hidden="true"
                                      className="mt-1.5 size-1 shrink-0 rounded-full bg-primary/60"
                                    />
                                  ) : null}
                                  {comment.authorName ? (
                                    <span className="shrink-0 rounded bg-primary-soft px-1 py-0.5 text-[10.5px] font-medium text-primary-text">
                                      {comment.authorName}
                                    </span>
                                  ) : null}
                                  <p className="min-w-0 break-words">{comment.text}</p>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-xs"
                                  title="删除"
                                  aria-label="删除"
                                  onClick={() => onDeleteComment(group.id, comment.id)}
                                  className="size-5 shrink-0 rounded-full text-muted-foreground opacity-0 transition-opacity group-hover/comment:opacity-100 hover:bg-destructive-soft hover:text-destructive focus-visible:opacity-100"
                                >
                                  <X className="size-3" />
                                </Button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
