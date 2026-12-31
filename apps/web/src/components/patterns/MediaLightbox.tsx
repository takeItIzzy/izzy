import { useState } from 'react';
import { ImageOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { OriginalImageButton } from './OriginalImageButton';
import { useOnDemandOriginalImage, type OriginalImageStatus } from './useOnDemandOriginalImage';

export interface LightboxItem {
  title: string;
  url: string;
  previewUrl?: string;
  sizeBytes?: number;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface MediaLightboxProps {
  item: LightboxItem | null;
  onClose: () => void;
  originalState?: OriginalImageStatus;
  onRequestOriginal?: () => void;
}

/**
 * Always-mounted media lightbox dialog controlled solely by `open`.
 */
export function MediaLightbox({
  item,
  onClose,
  originalState,
  onRequestOriginal,
}: MediaLightboxProps) {
  const [prevItem, setPrevItem] = useState<LightboxItem | null>(item);
  const [renderedItem, setRenderedItem] = useState<LightboxItem | null>(item);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (item !== prevItem) {
    setPrevItem(item);
    if (item) {
      setRenderedItem(item);
    }
  }

  const originalUrl = renderedItem?.url ?? '';
  const { displayUrl, isLoadingOriginal, showOriginalButton, requestOriginal } =
    useOnDemandOriginalImage({
      previewUrl: renderedItem?.previewUrl,
      originalUrl,
      allowLoadOriginal: Boolean(
        renderedItem?.previewUrl && renderedItem.previewUrl !== originalUrl,
      ),
      controlledState: originalState,
      onRequestOriginal,
    });
  const hasError = Boolean(renderedItem && displayUrl && failedUrl === displayUrl);

  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        overlayClassName="animate-none data-open:animate-none data-closed:animate-none"
        className="flex max-h-[90vh] animate-none flex-col gap-0 overflow-hidden p-0 data-open:animate-none data-closed:animate-none sm:max-w-5xl"
      >
        <DialogHeader className="min-h-11 shrink-0 flex-row items-center justify-between gap-2 border-b border-border bg-card px-4 py-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium">
            {renderedItem?.title ?? '图片预览'}
          </DialogTitle>
          <div className="flex shrink-0 items-center gap-1.5">
            {showOriginalButton ? (
              <OriginalImageButton
                sizeBytes={renderedItem?.sizeBytes}
                loading={isLoadingOriginal}
                onClick={requestOriginal}
              />
            ) : null}
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="-mr-1.5 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
                <span className="sr-only">Close</span>
              </Button>
            </DialogClose>
          </div>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-4">
          {renderedItem ? (
            hasError ? (
              <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                <ImageOff className="size-4 shrink-0" />
                <span className="truncate">{renderedItem.title}</span>
              </div>
            ) : (
              <img
                data-lightbox-media="true"
                src={displayUrl}
                alt={renderedItem.title}
                width={renderedItem.naturalWidth}
                height={renderedItem.naturalHeight}
                decoding="async"
                onError={() => setFailedUrl(displayUrl)}
                className="max-h-[78vh] w-auto max-w-full rounded-lg object-contain"
              />
            )
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
