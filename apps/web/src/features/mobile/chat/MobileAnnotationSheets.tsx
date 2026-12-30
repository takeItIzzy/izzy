import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  formatWebAnnotationSourceDisplay,
  formatWebAnnotationSourceLabel,
  formatWebAnnotationTargetSummary,
} from '@/features/web-annotations/coordinateUtils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';

export function MobileAnnotationSheets({
  sessionId,
  trayOpen,
  onCloseTray,
  webTrayOpen = false,
  onCloseWebTray,
  webAnnotationGroups = [],
  onDeleteWebComment,
  onClearWebAnnotations,
  onPreviewImage,
}: {
  readonly sessionId: string | null;
  readonly trayOpen: boolean;
  readonly onCloseTray: () => void;
  readonly webTrayOpen?: boolean;
  readonly onCloseWebTray?: () => void;
  readonly webAnnotationGroups?: readonly DraftWebAnnotationGroup[];
  readonly onDeleteWebComment?: (groupId: string, commentId: string) => void;
  readonly onClearWebAnnotations?: () => void;
  readonly onPreviewImage?: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
}) {
  const annotationsById = useWorkbenchStore((s) => s.annotationsById);
  const annotationIdsBySession = useWorkbenchStore((s) => s.annotationIdsBySession);
  const activePopover = useWorkbenchStore((s) => s.activeAnnotationPopover);
  const closeAnnotationPopover = useWorkbenchStore((s) => s.closeAnnotationPopover);
  const updateAnnotationComment = useWorkbenchStore((s) => s.updateAnnotationComment);
  const deleteAnnotation = useWorkbenchStore((s) => s.deleteAnnotation);
  const clearPendingAnnotations = useWorkbenchStore((s) => s.clearPendingAnnotations);
  const requestJumpToAnchor = useWorkbenchStore((s) => s.requestJumpToAnchor);

  const activeAnn = activePopover ? annotationsById[activePopover.annotationId] : undefined;
  const [commentDraft, setCommentDraft] = useState('');
  const [lastAnnId, setLastAnnId] = useState<string | null>(null);
  if ((activeAnn?.id ?? null) !== lastAnnId) {
    setLastAnnId(activeAnn?.id ?? null);
    setCommentDraft(activeAnn?.comment ?? '');
  }

  const pendingAnns = sessionId
    ? (annotationIdsBySession[sessionId] ?? [])
        .map((id) => annotationsById[id])
        .filter((a): a is NonNullable<typeof a> => Boolean(a && a.status === 'pending'))
    : [];
  const totalWebComments = webAnnotationGroups.reduce((sum, g) => sum + g.comments.length, 0);

  return (
    <>
      <MobileBottomSheet open={Boolean(activeAnn)} title="标注" onClose={closeAnnotationPopover}>
        {activeAnn ? (
          <div className="flex flex-col gap-3">
            <blockquote className="rounded-xl border border-warning/40 bg-warning-soft/50 px-3 py-2 text-[12.5px] leading-snug text-foreground">
              {activeAnn.anchor.quote}
            </blockquote>
            <Textarea
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              rows={3}
              placeholder="输入批注说明..."
              className="rounded-xl bg-card text-[16px]"
            />
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="destructive-soft"
                size="sm"
                onClick={() => {
                  void deleteAnnotation(activeAnn.id);
                  closeAnnotationPopover();
                }}
                className="h-10 gap-1.5 rounded-xl px-3"
              >
                <Trash2 className="size-4" />
                <span>删除</span>
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  void updateAnnotationComment(activeAnn.id, commentDraft.trim());
                  closeAnnotationPopover();
                }}
                className="h-10 flex-1 rounded-xl text-[13.5px] font-semibold"
              >
                保存
              </Button>
            </div>
          </div>
        ) : null}
      </MobileBottomSheet>

      <MobileBottomSheet
        open={trayOpen}
        title={`待发批注 · ${pendingAnns.length} 条`}
        onClose={onCloseTray}
      >
        <div className="flex flex-col gap-2.5">
          {pendingAnns.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-muted-foreground">暂无待发批注</div>
          ) : (
            <>
              {pendingAnns.map((ann) => (
                <div
                  key={ann.id}
                  className="flex flex-col gap-2 rounded-2xl border border-border/75 bg-card p-3"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      requestJumpToAnchor({
                        turnId: ann.anchor.turnId,
                        itemId: ann.anchor.itemId,
                        annotationId: ann.id,
                        quote: ann.anchor.quote,
                        openPopover: true,
                      });
                      onCloseTray();
                    }}
                    className="h-auto w-full justify-start p-0 text-left text-[12.5px] font-normal text-foreground"
                  >
                    <span className="line-clamp-2">{ann.anchor.quote}</span>
                  </Button>
                  {ann.comment ? (
                    <div className="text-[12px] text-secondary-foreground">{ann.comment}</div>
                  ) : null}
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => void deleteAnnotation(ann.id)}
                      className="h-7 gap-1 text-destructive"
                    >
                      <Trash2 className="size-3" />
                      <span>删除</span>
                    </Button>
                  </div>
                </div>
              ))}
              {sessionId ? (
                <Button
                  type="button"
                  variant="destructive-soft"
                  onClick={() => {
                    void clearPendingAnnotations(sessionId);
                    onCloseTray();
                  }}
                  className="h-10 rounded-xl text-[13px]"
                >
                  清空全部
                </Button>
              ) : null}
            </>
          )}
        </div>
      </MobileBottomSheet>

      <MobileBottomSheet
        open={webTrayOpen}
        title={`网页标注 · ${totalWebComments} 条`}
        onClose={() => onCloseWebTray?.()}
      >
        <div className="flex flex-col gap-2.5">
          {webAnnotationGroups.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-muted-foreground">暂无网页标注</div>
          ) : (
            <>
              {webAnnotationGroups.map((group) => {
                const sourceDisplay = formatWebAnnotationSourceDisplay(group.source);
                const target = formatWebAnnotationTargetSummary(group.anchor);
                return (
                  <div
                    key={group.id}
                    className="flex flex-col gap-2 rounded-2xl border border-border/75 bg-card p-3"
                  >
                    <div className="flex items-start gap-2.5">
                      {group.screenshot ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={group.anchor.tagName}
                          onClick={(ev) =>
                            onPreviewImage?.(
                              {
                                title: formatWebAnnotationSourceLabel(group.source),
                                url: group.screenshot!.objectUrl,
                                naturalWidth: group.screenshot!.width,
                                naturalHeight: group.screenshot!.height,
                              },
                              ev.currentTarget,
                            )
                          }
                          className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-border bg-muted/40 p-0 shadow-none"
                        >
                          <img
                            src={group.screenshot.objectUrl}
                            alt={group.anchor.tagName}
                            className="h-full w-full object-cover"
                          />
                        </Button>
                      ) : null}
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="truncate text-[11.5px] font-medium text-secondary-foreground">
                          {sourceDisplay.primary}
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {target.label}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      {group.comments.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-start justify-between gap-2 text-[12.5px] leading-snug text-foreground"
                        >
                          <p className="min-w-0 flex-1 break-words">{c.text}</p>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label="删除"
                            onClick={() => onDeleteWebComment?.(group.id, c.id)}
                            className="size-7 shrink-0 rounded-lg text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="destructive-soft"
                onClick={() => {
                  onClearWebAnnotations?.();
                  onCloseWebTray?.();
                }}
                className="h-10 rounded-xl text-[13px]"
              >
                清空
              </Button>
            </>
          )}
        </div>
      </MobileBottomSheet>
    </>
  );
}
