import { useMemo } from 'react';
import type { FileAttachment, WebAnnotationGroupRef } from '@izzy/shared';
import { FileCode2, Globe } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { Button } from '@/components/ui/button';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  resolveRemoteDetailImageUrl,
} from '@/lib/mediaDelivery';
import { cn } from '@/lib/utils';
import {
  formatWebAnnotationSourceDisplay,
  formatWebAnnotationSourceLabel,
  formatWebAnnotationTargetSummary,
} from './coordinateUtils';

export interface WebAnnotationBubbleListProps {
  readonly groups: readonly WebAnnotationGroupRef[];
  readonly attachments: readonly FileAttachment[];
  readonly onPreviewAttachment: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}

export function WebAnnotationBubbleList({
  groups,
  attachments,
  onPreviewAttachment,
}: WebAnnotationBubbleListProps) {
  const attachmentById = useMemo(() => new Map(attachments.map((a) => [a.id, a])), [attachments]);
  const bySource = useMemo(() => {
    const map = new Map<string, WebAnnotationGroupRef[]>();
    for (const g of groups) {
      const bucket = map.get(g.source.sourceKey) ?? [];
      bucket.push(g);
      map.set(g.source.sourceKey, bucket);
    }
    return [...map.values()];
  }, [groups]);

  if (groups.length === 0) return null;
  const remoteMedia = isRemoteMediaMode();
  const detailImageWidth = getCurrentDetailImageWidth();

  return (
    <div className="flex flex-col gap-1.5">
      {bySource.map((bucket) => {
        const source = bucket[0]!.source;
        const SourceIcon = source.kind === 'browser' ? Globe : FileCode2;
        const sourceDisplay = formatWebAnnotationSourceDisplay(source);
        const sourceLabel = formatWebAnnotationSourceLabel(source);
        const sourceTitle = source.kind === 'browser' ? source.url : source.title;
        return (
          <div
            key={source.sourceKey}
            className="overflow-hidden rounded-xl border border-border bg-background/70"
          >
            <div
              title={sourceTitle}
              className="flex items-center gap-1.5 bg-background/55 px-2.5 py-1.5 text-[11px]"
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
                const att = group.screenshotAttachmentId
                  ? attachmentById.get(group.screenshotAttachmentId)
                  : undefined;
                const rawUrl = att?.assetUrl
                  ? daemonClient.resolveAssetUrl(att.assetUrl)
                  : undefined;
                const thumbUrl = att?.assetUrl
                  ? daemonClient.resolveAssetUrl(att.assetUrl, { thumbWidth: 240, format: 'webp' })
                  : undefined;
                const detailImage = att?.assetUrl
                  ? resolveRemoteDetailImageUrl(
                      att.assetUrl,
                      (path, opts) => daemonClient.resolveAssetUrl(path, opts),
                      {
                        isRemote: remoteMedia,
                        width: detailImageWidth,
                        mimeType: att.mimeType,
                      },
                    )
                  : undefined;
                const target = formatWebAnnotationTargetSummary(group.anchor);
                const hasMultiple = group.comments.length > 1;
                return (
                  <div key={group.id} className="flex items-start gap-2.5 px-2.5 py-2">
                    {att && rawUrl && thumbUrl ? (
                      <div className="relative shrink-0">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={att.name}
                          onClick={(ev) =>
                            onPreviewAttachment(
                              {
                                title: sourceLabel,
                                url: rawUrl,
                                ...(detailImage?.previewUrl
                                  ? { previewUrl: detailImage.previewUrl }
                                  : {}),
                                ...(att.sizeBytes !== undefined
                                  ? { sizeBytes: att.sizeBytes }
                                  : {}),
                              },
                              ev.currentTarget,
                            )
                          }
                          className="h-10 w-14 overflow-hidden rounded-lg border border-border/80 bg-muted/40 p-0 shadow-none hover:border-border-strong"
                        >
                          <img
                            src={thumbUrl}
                            alt={att.name}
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
                        !(att && rawUrl && thumbUrl) && 'border-l-2 border-primary/50 pl-2',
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
                      <div className="flex flex-col gap-0.5 text-[12.5px] leading-snug">
                        {group.comments.map((c) => (
                          <div
                            key={c.id}
                            className="flex min-w-0 items-start gap-1.5 text-foreground"
                          >
                            {hasMultiple ? (
                              <span
                                aria-hidden="true"
                                className="mt-1.5 size-1 shrink-0 rounded-full bg-primary/60"
                              />
                            ) : null}
                            {c.authorName ? (
                              <span className="mt-0.5 shrink-0 rounded bg-primary-soft px-1.5 py-0.5 text-[10px] leading-none font-medium text-primary-text">
                                {c.authorName}
                              </span>
                            ) : null}
                            <p className="min-w-0 break-words whitespace-pre-wrap">{c.text}</p>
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
  );
}
