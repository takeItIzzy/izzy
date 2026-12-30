import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface LightboxItem {
  title: string;
  url: string;
  naturalWidth?: number;
  naturalHeight?: number;
}

export interface MediaLightboxProps {
  item: LightboxItem | null;
  onClose: () => void;
}

/**
 * Always-mounted media lightbox dialog controlled solely by `open`.
 */
export function MediaLightbox({ item, onClose }: MediaLightboxProps) {
  const [prevItem, setPrevItem] = useState<LightboxItem | null>(item);
  const [renderedItem, setRenderedItem] = useState<LightboxItem | null>(item);

  if (item !== prevItem) {
    setPrevItem(item);
    if (item) {
      setRenderedItem(item);
    }
  }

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
        </DialogHeader>
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background p-4">
          {renderedItem ? (
            <img
              data-lightbox-media="true"
              src={renderedItem.url}
              alt={renderedItem.title}
              width={renderedItem.naturalWidth}
              height={renderedItem.naturalHeight}
              className="max-h-[78vh] w-auto max-w-full rounded-lg object-contain"
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
