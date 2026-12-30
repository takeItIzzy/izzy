import type { FileAttachment } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import type { LightboxItem } from '@/components/patterns/MediaLightbox';
import type { PendingAttachment } from '@/lib/attachments';
import { ChatAttachmentCard } from './ChatAttachmentCard';

interface ComposerAttachmentStripProps {
  readonly restoredAttachments: readonly FileAttachment[];
  readonly pendingAttachments: readonly PendingAttachment[];
  readonly submitting: boolean;
  readonly onPreviewImage: (item: LightboxItem, sourceEl?: HTMLElement | null) => void;
  readonly onRemoveRestored: (id: string) => void;
  readonly onRemovePending: (id: string) => void;
}

function previewAttachmentWithSize(
  title: string,
  url: string,
  sourceEl: HTMLElement | null | undefined,
  onPreviewImage: (item: LightboxItem, sourceEl?: HTMLElement | null) => void,
): void {
  const img = sourceEl instanceof HTMLImageElement ? sourceEl : null;
  onPreviewImage(
    {
      title,
      url,
      naturalWidth: img?.naturalWidth || undefined,
      naturalHeight: img?.naturalHeight || undefined,
    },
    sourceEl,
  );
}

export function ComposerAttachmentStrip({
  restoredAttachments,
  pendingAttachments,
  submitting,
  onPreviewImage,
  onRemoveRestored,
  onRemovePending,
}: ComposerAttachmentStripProps) {
  if (restoredAttachments.length === 0 && pendingAttachments.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5 px-3 pt-3 pb-0.5">
      {restoredAttachments.map((att) => {
        const resolvedUrl = att.assetUrl ? daemonClient.resolveAssetUrl(att.assetUrl) : undefined;
        return (
          <ChatAttachmentCard
            key={att.id}
            kind={att.kind}
            name={att.name}
            sizeBytes={att.sizeBytes}
            previewUrl={att.kind === 'image' ? resolvedUrl : undefined}
            uploading={submitting}
            onPreview={
              att.kind === 'image' && resolvedUrl
                ? (sourceEl) =>
                    previewAttachmentWithSize(att.name, resolvedUrl, sourceEl, onPreviewImage)
                : undefined
            }
            onRemove={() => onRemoveRestored(att.id)}
          />
        );
      })}
      {pendingAttachments.map((att) => (
        <ChatAttachmentCard
          key={att.id}
          kind={att.kind}
          name={att.name}
          sizeBytes={att.sizeBytes}
          previewUrl={att.previewUrl}
          uploading={submitting}
          onPreview={
            att.kind === 'image' && att.previewUrl
              ? (sourceEl) =>
                  previewAttachmentWithSize(att.name, att.previewUrl!, sourceEl, onPreviewImage)
              : undefined
          }
          onRemove={() => onRemovePending(att.id)}
        />
      ))}
    </div>
  );
}
