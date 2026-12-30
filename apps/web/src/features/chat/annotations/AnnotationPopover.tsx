import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Annotation } from '@izzy/shared';
import { MessageSquare, Trash2 } from 'lucide-react';
import { AnchoredPopover } from '@/components/patterns/AnchoredPopover';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { AnchorRectSnapshot } from '@/store/storeTypes';

export type AnnotationPopoverCloseReason = 'save' | 'escape' | 'outside';

interface AnnotationPopoverProps {
  readonly annotation: Annotation | null;
  readonly rect: AnchorRectSnapshot | null;
  readonly isArchived: boolean;
  readonly onSaveComment: (annotationId: string, comment: string) => Promise<boolean>;
  readonly onDelete: (annotationId: string) => Promise<boolean>;
  readonly onSendToSideChat: (annotation: Annotation) => void;
  readonly onClose: (reason?: AnnotationPopoverCloseReason) => void;
}

export function AnnotationPopover({
  annotation,
  rect,
  isArchived,
  onSaveComment,
  onDelete,
  onSendToSideChat,
  onClose,
}: AnnotationPopoverProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [trackedKey, setTrackedKey] = useState<string | null>(null);
  const [draftComment, setDraftComment] = useState('');
  const [saving, setSaving] = useState(false);

  const currentKey = annotation ? `${annotation.id}:${annotation.updatedAt}` : null;
  if (currentKey !== trackedKey) {
    setTrackedKey(currentKey);
    setDraftComment(annotation?.comment ?? '');
  }

  const isEditable = Boolean(annotation && annotation.status === 'pending' && !isArchived);

  const draftRef = useRef(draftComment);
  useEffect(() => {
    draftRef.current = draftComment;
  }, [draftComment]);

  const commitIfDirtyAndClose = useCallback(
    (reason: AnnotationPopoverCloseReason) => {
      if (annotation && isEditable && draftRef.current !== annotation.comment) {
        void onSaveComment(annotation.id, draftRef.current);
      }
      onClose(reason);
    },
    [annotation, isEditable, onClose, onSaveComment],
  );

  const focusTextareaAtEnd = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  // Re-focus when switching directly to another annotation while popover stays open.
  useEffect(() => {
    if (!currentKey || !isEditable) return;
    const raf = window.requestAnimationFrame(() => {
      focusTextareaAtEnd();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [currentKey, focusTextareaAtEnd, isEditable]);

  const anchorRect = useMemo(
    () => (rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : null),
    [rect],
  );

  const handleSaveClick = async () => {
    if (!annotation || saving) return;
    setSaving(true);
    try {
      const ok = await onSaveComment(annotation.id, draftComment);
      if (ok) onClose('save');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClick = async () => {
    if (!annotation || saving) return;
    setSaving(true);
    try {
      await onDelete(annotation.id);
    } finally {
      setSaving(false);
    }
  };

  const hasReadOnlyComment = Boolean(annotation?.comment.trim());

  return (
    <AnchoredPopover
      open={Boolean(annotation && rect)}
      anchorRect={anchorRect}
      role="dialog"
      ariaLabel="批注详情"
      className="z-[55] w-[320px] gap-2.5"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        focusTextareaAtEnd();
      }}
      onCloseAutoFocus={(e) => e.preventDefault()}
      onPointerDownOutside={(e) => {
        e.preventDefault();
        commitIfDirtyAndClose('outside');
      }}
      onEscapeKeyDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        commitIfDirtyAndClose('escape');
      }}
    >
      {annotation ? (
        isEditable ? (
          <>
            <Textarea
              ref={textareaRef}
              value={draftComment}
              onChange={(e) => setDraftComment(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.altKey &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  e.preventDefault();
                  if (e.repeat) return;
                  void handleSaveClick();
                }
              }}
              placeholder="添加批注说明..."
              className="max-h-[160px] min-h-[68px] resize-none rounded-md border border-border-strong bg-background px-2.5 py-2 text-[13px] leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:border-primary/60 md:text-[13px] dark:bg-background"
            />

            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  if (draftComment !== annotation.comment) {
                    void onSaveComment(annotation.id, draftComment);
                  }
                  onSendToSideChat({ ...annotation, comment: draftComment });
                }}
                className="h-7 gap-1.5 rounded-md px-2 text-[12px] font-normal text-primary-text hover:bg-primary-soft/60"
              >
                <MessageSquare className="size-3.5" />
                <span>转到侧边聊</span>
              </Button>

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={saving}
                  onClick={() => void handleDeleteClick()}
                  className="h-7 gap-1 rounded-md px-2 text-[12px] text-secondary-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  <span>删除</span>
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  disabled={saving}
                  onClick={() => void handleSaveClick()}
                  className="h-7 rounded-md px-3 text-[12px]"
                >
                  保存
                </Button>
              </div>
            </div>
          </>
        ) : (
          <>
            {hasReadOnlyComment ? (
              <p className="max-h-[160px] overflow-y-auto text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground">
                {annotation.comment}
              </p>
            ) : null}

            {!isArchived ? (
              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  variant="soft"
                  size="xs"
                  onClick={() => onSendToSideChat(annotation)}
                  className="h-7 gap-1.5 rounded-md px-2.5 text-[12px]"
                >
                  <MessageSquare className="size-3.5" />
                  <span>转到侧边聊</span>
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
    </AnchoredPopover>
  );
}
