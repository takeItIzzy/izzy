import { useEffect, useRef } from 'react';
import type { ArtifactMeta, TextQuoteAnchor } from '@izzy/shared';
import { openExternalUrl } from '@/api/desktopBridge';
import { MarkdownProse, type MarkdownMediaAdapter } from '@/components/patterns/MarkdownProse';
import { notifyToast } from '@/components/patterns/notifyToast';
import { SandboxedHtmlFrame } from '@/components/patterns/SandboxedHtmlFrame';
import { highlightRegistry } from '@/features/chat/annotations/highlightRegistry';
import { copyTextToClipboard } from '@/lib/clipboard';
import type { AnchorRectSnapshot } from '@/store/storeTypes';
import { MobileSelectionOverlay } from '../selection/MobileSelectionOverlay';
import { useMobileSelectionEngine } from '../selection/useMobileSelectionEngine';

export interface MobileArtifactSlideProps {
  readonly workspaceId: string;
  readonly artifact: ArtifactMeta;
  readonly rawUrl: string;
  readonly previewUrl?: string;
  readonly isActive: boolean;
  readonly theme: 'light' | 'dark';
  readonly content: string | undefined;
  readonly mediaAdapter: MarkdownMediaAdapter;
  readonly onJumpSession: (workspaceId: string, sessionId: string) => void;
  readonly onPreviewImage: (item: { readonly title: string; readonly url: string }) => void;
  readonly onCreateAnnotation: (
    sessionId: string,
    anchor: TextQuoteAnchor,
    rect: AnchorRectSnapshot,
  ) => void;
}

export function MobileArtifactSlide({
  workspaceId,
  artifact,
  rawUrl,
  previewUrl,
  isActive,
  theme,
  content,
  mediaAdapter,
  onJumpSession,
  onPreviewImage,
  onCreateAnnotation,
}: MobileArtifactSlideProps) {
  const mdHostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const selectionEngine = useMobileSelectionEngine({
    hostRef: mdHostRef,
    enabled: isActive && artifact.kind === 'markdown',
  });

  useEffect(() => {
    if (!isActive) {
      highlightRegistry.setMobileSelectionRange(null);
      videoRef.current?.pause();
    }
  }, [isActive]);

  const resolvedArtifact = { ...artifact, rawUrl };

  if (artifact.kind === 'html') {
    return (
      <SandboxedHtmlFrame
        artifact={resolvedArtifact}
        previewUrl={previewUrl}
        content={content}
        fillHeight
        onOpenInBrowser={openExternalUrl}
      />
    );
  }

  if (artifact.kind === 'markdown') {
    return (
      <div
        ref={mdHostRef}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card [&_[data-annotatable=true]]:select-none [&_[data-annotatable=true]]:[-webkit-touch-callout:none]"
      >
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain p-4">
          <div
            data-annotatable="true"
            data-turn-id={artifact.turnId ?? ''}
            data-item-id={`art:${artifact.id}`}
            className="min-w-0"
          >
            <MarkdownProse
              content={content ?? ''}
              theme={theme}
              mediaAdapter={mediaAdapter}
              onOpenUrl={openExternalUrl}
              onOpenExternalUrl={openExternalUrl}
            />
          </div>
        </div>
        <MobileSelectionOverlay
          selection={isActive ? selectionEngine.selection : null}
          onStartHandleDrag={selectionEngine.startHandleDrag}
          onAnnotate={() => {
            const captured = selectionEngine.captureAnchor();
            selectionEngine.clearSelection();
            if (captured && artifact.turnId) {
              onCreateAnnotation(artifact.sessionId, captured.anchor, captured.rect);
              notifyToast('success', '已添加批注');
            }
          }}
          onSideChat={() => {
            selectionEngine.clearSelection();
            onJumpSession(workspaceId, artifact.sessionId);
          }}
          onCopy={(quote) => {
            const copyPromise = copyTextToClipboard(quote);
            selectionEngine.clearSelection();
            void copyPromise.then((ok) => {
              notifyToast(ok ? 'success' : 'error', ok ? '已复制' : '复制失败');
            });
          }}
        />
      </div>
    );
  }

  if (artifact.kind === 'image') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card p-2 shadow-card">
        <img
          src={rawUrl}
          alt={artifact.title}
          onClick={() =>
            onPreviewImage({
              title: artifact.title,
              url: rawUrl,
            })
          }
          className="max-h-full max-w-full cursor-zoom-in rounded-xl object-contain"
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-border bg-media-scrim p-2 shadow-card">
      <video
        ref={videoRef}
        src={rawUrl}
        playsInline
        controls
        preload="metadata"
        className="max-h-full max-w-full rounded-xl"
      />
    </div>
  );
}
