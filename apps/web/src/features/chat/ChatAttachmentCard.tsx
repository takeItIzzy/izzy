import { useRef } from 'react';
import type { AttachmentKind } from '@izzy/shared';
import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Loader2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';

export interface ChatAttachmentCardProps {
  readonly kind: AttachmentKind;
  readonly name: string;
  readonly sizeBytes: number;
  readonly previewUrl?: string;
  readonly title?: string;
  readonly uploading?: boolean;
  readonly onPreview?: (sourceEl?: HTMLElement | null) => void;
  readonly onRemove?: () => void;
}

export function formatAttachmentMeta(name: string, sizeBytes: number): string {
  const basename = name.split(/[/\\]/).pop() ?? name;
  const dotIdx = basename.lastIndexOf('.');
  const rawExt = dotIdx > 0 && dotIdx < basename.length - 1 ? basename.slice(dotIdx + 1) : '';
  const ext = rawExt.length >= 1 && rawExt.length <= 6 ? rawExt.toUpperCase() : 'FILE';
  return `${ext} · ${formatFileSize(sizeBytes)}`;
}

function getExtensionLower(name: string): string {
  const basename = name.split(/[/\\]/).pop() ?? name;
  const dotIdx = basename.lastIndexOf('.');
  return dotIdx > 0 && dotIdx < basename.length - 1 ? basename.slice(dotIdx + 1).toLowerCase() : '';
}

function renderDocIcon(name: string) {
  const ext = getExtensionLower(name);
  if (ext === 'pdf') {
    return <FileText className="size-5 text-destructive" />;
  }
  if (
    [
      'ts',
      'tsx',
      'js',
      'jsx',
      'mjs',
      'cjs',
      'py',
      'go',
      'rs',
      'java',
      'kt',
      'swift',
      'md',
      'mdx',
      'json',
      'yaml',
      'yml',
      'toml',
      'html',
      'css',
      'sql',
      'sh',
      'zsh',
    ].includes(ext)
  ) {
    return <FileCode2 className="size-5 text-primary-text" />;
  }
  if (['csv', 'xls', 'xlsx'].includes(ext)) {
    return <FileSpreadsheet className="size-5 text-success" />;
  }
  if (['zip', 'tar', 'gz', 'bz2', '7z', 'rar'].includes(ext)) {
    return <FileArchive className="size-5 text-warning" />;
  }
  if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'].includes(ext)) {
    return <FileAudio className="size-5 text-info" />;
  }
  if (['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext)) {
    return <FileVideo className="size-5 text-info" />;
  }
  return <FileText className="size-5 text-muted-foreground" />;
}

/**
 * Shared attachment card matching the concentric media/doc card system and optical-aligned delete badge.
 */
export function ChatAttachmentCard({
  kind,
  name,
  sizeBytes,
  previewUrl,
  title,
  uploading = false,
  onPreview,
  onRemove,
}: ChatAttachmentCardProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const removeBadge = onRemove ? (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={`移除 ${name}`}
      title="移除附件"
      onClick={onRemove}
      className="absolute -top-[5.5px] -right-[5.5px] z-10 flex size-[18px] items-center justify-center rounded-full border-0 bg-foreground p-0 text-background ring-[1.5px] ring-card shadow-card hover:bg-foreground/85 hover:text-background active:translate-y-0"
    >
      <X className="size-2.5" strokeWidth={2.4} />
    </Button>
  ) : null;

  if (kind === 'image' && previewUrl) {
    const imageContent = (
      <>
        <img
          ref={imgRef}
          src={previewUrl}
          alt={name}
          loading="lazy"
          decoding="async"
          className="size-full object-cover transition-opacity group-hover:opacity-90"
        />
        {uploading ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-media-scrim">
            <Loader2 className="size-4 animate-spin text-primary-foreground" />
          </div>
        ) : null}
      </>
    );

    return (
      <div className="relative size-[58px] shrink-0">
        {onPreview ? (
          <Button
            type="button"
            variant="ghost"
            aria-label={`预览 ${name}`}
            onClick={() => onPreview(imgRef.current)}
            className="group relative block size-full overflow-hidden rounded-[12px] border border-border-strong bg-muted p-0 hover:bg-muted active:translate-y-0"
          >
            {imageContent}
          </Button>
        ) : (
          <div className="relative size-full overflow-hidden rounded-[12px] border border-border-strong bg-muted">
            {imageContent}
          </div>
        )}
        {removeBadge}
      </div>
    );
  }

  return (
    <div className="relative h-[58px] w-[192px] shrink-0">
      <div
        title={title ?? name}
        className="relative flex size-full items-center gap-2.5 overflow-hidden rounded-[12px] border border-border bg-muted/60 p-[6px] pr-3"
      >
        <div className="relative flex size-[44px] shrink-0 items-center justify-center overflow-hidden rounded-[7px] bg-card shadow-card">
          {renderDocIcon(name)}
          {uploading ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-media-scrim">
              <Loader2 className="size-4 animate-spin text-primary-foreground" />
            </div>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-medium text-foreground">{name}</div>
          <div className="truncate font-mono text-[10px] text-muted-foreground">
            {formatAttachmentMeta(name, sizeBytes)}
          </div>
        </div>
      </div>
      {removeBadge}
    </div>
  );
}
