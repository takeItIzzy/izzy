import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import type { Annotation } from '@izzy/shared';
import { MarkdownProse, type MarkdownMediaAdapter } from '@/components/patterns/MarkdownProse';
import type { AnchorRectSnapshot, ThemeMode } from '@/store/storeTypes';
import { highlightRegistry } from './highlightRegistry';
import { invalidateTextNodeIndex, resolveAnchorToDomRange } from './textAnchor';

interface AnnotatedMarkdownBlockProps {
  readonly turnId: string;
  readonly turnSeq: number;
  readonly itemId: string;
  readonly text: string;
  readonly theme: ThemeMode;
  readonly annotations: readonly Annotation[];
  readonly annotatable: boolean;
  readonly mediaAdapter?: MarkdownMediaAdapter;
  readonly onOpenUrl?: (url: string) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
  readonly onClickAnnotation: (annotationId: string, rect: AnchorRectSnapshot) => void;
}

export const AnnotatedMarkdownBlock = memo(function AnnotatedMarkdownBlock({
  turnId,
  turnSeq,
  itemId,
  text,
  theme,
  annotations,
  annotatable,
  mediaAdapter,
  onOpenUrl,
  onOpenExternalUrl,
  onClickAnnotation,
}: AnnotatedMarkdownBlockProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const itemKey = `${turnId}:${itemId}`;
  const itemAnnotations = annotations.filter((a) => a.anchor.itemId === itemId);
  const hasAnnotations = itemAnnotations.length > 0;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!annotatable || !root || itemAnnotations.length === 0) {
      highlightRegistry.removeItem(itemKey);
      return;
    }

    const syncHighlights = () => {
      const entries: Array<{
        readonly annotationId: string;
        readonly status: Annotation['status'];
        readonly range: Range;
        readonly quoteLen: number;
      }> = [];
      for (const ann of itemAnnotations) {
        const range = resolveAnchorToDomRange(root, ann.anchor);
        if (range) {
          entries.push({
            annotationId: ann.id,
            status: ann.status,
            range,
            quoteLen: ann.anchor.quote.length,
          });
        }
      }
      highlightRegistry.setItemEntries(itemKey, entries);
    };

    syncHighlights();

    // Re-sync asynchronously rendered blocks (Shiki / Mermaid / KaTeX)
    const observer = new MutationObserver(() => {
      invalidateTextNodeIndex(root);
      syncHighlights();
    });
    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      highlightRegistry.removeItem(itemKey);
    };
  }, [annotatable, itemAnnotations, itemKey, text, theme]);

  useEffect(() => {
    if (!hasAnnotations && rootRef.current) {
      rootRef.current.classList.remove('cursor-pointer');
    }
  }, [hasAnnotations]);

  return (
    <div
      ref={rootRef}
      data-annotatable={annotatable ? 'true' : undefined}
      data-turn-id={turnId}
      data-turn-seq={turnSeq}
      data-item-id={itemId}
      onMouseMove={
        hasAnnotations
          ? (e) => {
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed) return;
              const hit = highlightRegistry.hitTestItem(itemKey, e.clientX, e.clientY);
              rootRef.current?.classList.toggle('cursor-pointer', Boolean(hit));
            }
          : undefined
      }
      onMouseLeave={
        hasAnnotations
          ? () => {
              rootRef.current?.classList.remove('cursor-pointer');
            }
          : undefined
      }
      onClick={
        hasAnnotations
          ? (e) => {
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed) return;
              const hit = highlightRegistry.hitTestItem(itemKey, e.clientX, e.clientY);
              if (hit) {
                e.stopPropagation();
                onClickAnnotation(hit.annotationId, hit.rect);
              }
            }
          : undefined
      }
    >
      <MarkdownProse
        content={text}
        theme={theme}
        mediaAdapter={mediaAdapter}
        onOpenUrl={onOpenUrl}
        onOpenExternalUrl={onOpenExternalUrl}
      />
    </div>
  );
});
